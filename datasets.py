"""Load each dataset as tensors: (x_train, y_train, x_test, y_test, info, feature_names)."""
import os
import numpy as np
import torch

DATA_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'data')
SEED = 0

# Image datasets are sampled with the SAME number of examples from every class.
# 500 + 100 per class -> 5,000 train / 1,000 test images for MNIST and CIFAR-10.
# Raise these if you want more accuracy and don't mind slower epochs
# (full MNIST is 6,000 per class train, ~1,000 per class test).
IMAGES_PER_CLASS_TRAIN = 500
IMAGES_PER_CLASS_TEST = 100


def _split(x, y, classification, test_fraction=0.2):
    """80/20 split. Classification splits are stratified so every class keeps its share."""
    rng = np.random.default_rng(SEED)
    if classification:
        train, test = [], []
        for c in np.unique(y):
            idx = rng.permutation(np.flatnonzero(y == c))
            cut = int(round(len(idx) * (1 - test_fraction)))
            train.append(idx[:cut])
            test.append(idx[cut:])
        train = rng.permutation(np.concatenate(train))  # shuffle so classes aren't in blocks
        test = rng.permutation(np.concatenate(test))
    else:
        order = rng.permutation(len(x))
        cut = int(len(x) * (1 - test_fraction))
        train, test = order[:cut], order[cut:]
    return x[train], y[train], x[test], y[test]


def _tabular(x, y, classification, clip_cols=None):
    """Split, optionally clip outliers, then standardize. Every statistic comes from the
    training rows only, so nothing about the test set leaks into training.

    clip_cols: feature indices to winsorize at the training 1st/99th percentile.
    """
    x = np.asarray(x, dtype=np.float32)
    y = np.asarray(y, dtype=np.float32 if not classification else np.int64)
    xt, yt, xv, yv = _split(x, y, classification)
    info = {}
    if clip_cols:
        cols = np.asarray(clip_cols)
        lo = np.percentile(xt[:, cols], 1, axis=0)
        hi = np.percentile(xt[:, cols], 99, axis=0)
        xt[:, cols] = np.clip(xt[:, cols], lo, hi)
        xv[:, cols] = np.clip(xv[:, cols], lo, hi)
        info['clip'] = (cols, lo, hi)
    mean, std = xt.mean(0), xt.std(0) + 1e-8
    info.update(mean=mean, std=std)
    if not classification:
        info['y_mean'], info['y_std'] = float(yt.mean()), float(yt.std() + 1e-8)
        yt = (yt - info['y_mean']) / info['y_std']
        yv = (yv - info['y_mean']) / info['y_std']
        yt, yv = yt[:, None], yv[:, None]
    return (torch.tensor((xt - mean) / std), torch.tensor(yt),
            torch.tensor((xv - mean) / std), torch.tensor(yv), info)


def standardize(values, info):
    """Turn one row of raw feature values into model input (same steps as training)."""
    x = np.array(values, dtype=np.float32)
    if 'clip' in info:
        cols, lo, hi = info['clip']
        x[cols] = np.clip(x[cols], lo, hi)
    return torch.tensor((x - info['mean']) / info['std'])


def _find(*names):
    """Case-insensitive lookup in data/"""
    if os.path.isdir(DATA_DIR):
        have = {f.lower(): f for f in os.listdir(DATA_DIR)}
        for name in names:
            if name.lower() in have:
                return os.path.join(DATA_DIR, have[name.lower()])
    return None


def _csv(names, url=None):
    import pandas as pd
    names = [names] if isinstance(names, str) else list(names)
    path = _find(*names)
    if path:
        return pd.read_csv(path)
    if url is None:
        raise FileNotFoundError(f'Put {names[0]} in {DATA_DIR} to use this dataset.')
    os.makedirs(DATA_DIR, exist_ok=True)
    frame = pd.read_csv(url)
    frame.to_csv(os.path.join(DATA_DIR, names[0]), index=False)  # cache: download only once
    return frame


# ---------------------------------------------------------------- classification

def load_iris():
    """150 flowers, 4 measurements, 3 species. Stratified split -> exactly 40/10 per class."""
    from sklearn.datasets import load_iris as sk_iris
    data = sk_iris()
    names = [n.replace(' (cm)', '') for n in data.feature_names]
    return _tabular(data.data, data.target, True) + (names,)


def load_cancer():
    from sklearn.datasets import load_breast_cancer
    data = load_breast_cancer()
    return _tabular(data.data, data.target, True) + (data.feature_names.tolist(),)


PENGUIN_SPECIES = ['Adelie', 'Chinstrap', 'Gentoo']  # fixed order -> class 0, 1, 2


def load_penguins():
    df = _csv('penguins_clean.csv')
    cols = ['bill_length_mm', 'bill_depth_mm', 'flipper_length_mm', 'body_mass_g']
    # df = df.dropna(subset=cols + ['species'])  # the raw seaborn copy has 11 incomplete rows
    codes = df['species'].map({s: i for i, s in enumerate(PENGUIN_SPECIES)})
    if codes.isna().any():
        raise ValueError(f'Unexpected penguin species: {sorted(df["species"].unique())}')
    return _tabular(df[cols].values, codes.values, True) + (cols,)


def load_titanic():
    df = _csv('titanic_clean.csv')
    cols = ['PassengerId', 'Pclass', 'Sex', 'Age', 'SibSp', 'Parch', 'Fare']
    return _tabular(df[cols].values, df['Survived'].values, True) + (cols,)


# ---------------------------------------------------------------- regression

HOUSING_COLS = ['MedInc', 'HouseAge', 'AveRooms', 'AveBedrms', 'Population', 'AveOccup', 'Latitude', 'Longitude']


def load_housing():
    path = _find('california_housing.csv')
    if path:
        import pandas as pd
        df = pd.read_csv(path)
        x, y = df[HOUSING_COLS].values, df['MedHouseVal'].values
    else:
        from sklearn.datasets import fetch_california_housing
        data = fetch_california_housing()
        x, y = data.data, data.target
    # AveRooms, AveBedrms, Population and AveOccup have absurd outliers (e.g. 1,243 people per
    # house); clipping them keeps a few rows from squashing everything else after standardizing.
    return _tabular(x, y, False, clip_cols=[2, 3, 4, 5]) + (HOUSING_COLS,)


def load_wine():
    import pandas as pd
    path = _find('winequality-red.csv')
    if not path:
        os.makedirs(DATA_DIR, exist_ok=True)
        path = os.path.join(DATA_DIR, 'winequality-red.csv')
        pd.read_csv('https://archive.ics.uci.edu/ml/machine-learning-databases/wine-quality/winequality-red.csv',
                    sep=';').to_csv(path, index=False)
    df = pd.read_csv(path)
    cols = [c for c in df.columns if c != 'quality']
    return _tabular(df[cols].values, df['quality'].values, False) + (cols,)


def load_students():
    df = _csv(['Student_Performance_clean.csv'])
    target = 'Performance Index'
    x = df.drop(columns=[target])
    x['Extracurricular Activities'] = (x['Extracurricular Activities'].str.strip().str.lower() == 'yes').astype(int)
    return _tabular(x.values.astype(np.float32), df[target].values, False) + (list(x.columns),)


# ---------------------------------------------------------------- images

def balanced_indices(labels, per_class, seed=SEED):
    """Pick `per_class` random examples of every class. If a class has fewer than that,
    every class is cut down to the smallest one so the subset stays perfectly balanced."""
    labels = np.asarray(labels)
    rng = np.random.default_rng(seed)
    classes = np.unique(labels)
    n = min(per_class, min(int((labels == c).sum()) for c in classes))
    picked = np.concatenate([rng.choice(np.flatnonzero(labels == c), n, replace=False) for c in classes])
    return rng.permutation(picked)


def sample_images(data, targets, per_class, channels_last):
    """uint8 images + labels -> balanced float tensors in [0, 1], shaped (N, C, H, W)."""
    idx = balanced_indices(targets, per_class)
    x = torch.as_tensor(np.asarray(data)[idx], dtype=torch.float32) / 255
    x = x.permute(0, 3, 1, 2).contiguous() if channels_last else x.unsqueeze(1)
    y = torch.as_tensor(np.asarray(targets)[idx], dtype=torch.long)
    return x, y


def _images(name):
    from torchvision import datasets
    cls = {'mnist': datasets.MNIST, 'cifar10': datasets.CIFAR10}[name]
    out = []
    for train in (True, False):
        ds = cls(DATA_DIR, train=train, download=True)  # official split: test images never seen in training
        per_class = IMAGES_PER_CLASS_TRAIN if train else IMAGES_PER_CLASS_TEST
        out += list(sample_images(ds.data, ds.targets, per_class, channels_last=(name == 'cifar10')))
    return (*out, {}, None)


LOADERS = {
    'iris': load_iris, 'penguins': load_penguins, 'titanic': load_titanic,
    'housing': load_housing, 'wine': load_wine, 'students': load_students,
    'mnist': lambda: _images('mnist'), 'cifar10': lambda: _images('cifar10'),
}
CLASSES = {'iris': 3, 'penguins': 3, 'cancer': 2, 'titanic': 2, 'mnist': 10, 'cifar10': 10}
_cache = {}


def load(dataset_id):
    if dataset_id not in LOADERS:
        raise ValueError(f'Unknown dataset "{dataset_id}".')
    if dataset_id not in _cache:
        _cache[dataset_id] = LOADERS[dataset_id]()
    xt, yt, xv, yv, info, feature_names = _cache[dataset_id]
    outputs = CLASSES.get(dataset_id, 1)
    return xt, yt, xv, yv, info, feature_names, outputs