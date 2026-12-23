"""Load each dataset as tensors: (x_train, y_train, x_test, y_test, info)."""
import os
import numpy as np
import torch

DATA_DIR = os.path.join(os.path.dirname(__file__), 'data')
SEED = 0
MAX_IMAGE_TRAIN = 10_000  # keeps CPU training of image models to seconds, not minutes


def _split(x, y, classification, test_fraction=0.2):
    rng = np.random.default_rng(SEED)
    if classification:
        train, test = [], []
        for c in np.unique(y):
            idx = rng.permutation(np.flatnonzero(y == c))
            cut = int(round(len(idx) * (1 - test_fraction)))
            train.append(idx[:cut])
            test.append(idx[cut:])
        train = rng.permutation(np.concatenate(train))
        test = rng.permutation(np.concatenate(test))
    else:
        order = rng.permutation(len(x))
        cut = int(len(x) * (1 - test_fraction))
        train, test = order[:cut], order[cut:]
    return x[train], y[train], x[test], y[test]


def _tabular(x, y, classification):
    """Standardize features using training statistics only."""
    x = np.asarray(x, dtype=np.float32)
    y = np.asarray(y, dtype=np.float32 if not classification else np.int64)
    xt, yt, xv, yv = _split(x, y, classification)
    mean, std = xt.mean(0), xt.std(0) + 1e-8
    info = {'mean': mean, 'std': std}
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
    return torch.tensor((x - info['mean']) / info['std'])

def _csv(name, url=None):
    import pandas as pd
    path = os.path.join(DATA_DIR, name)
    if os.path.exists(path):
        return pd.read_csv(path)
    if url is None:
        raise FileNotFoundError(f'Put {name} in {DATA_DIR} to use this dataset.')
    frame = pd.read_csv(url)
    frame.to_csv(path, index=False)  # cache so we only download once
    return frame


# ---------------------------------------------------------------- classification

def load_iris():
    """150 flowers, 4 measurements, 3 species. Stratified split -> exactly 40/10 per class."""
    # Read the same packaged data without importing SciPy and pandas on a small server.
    from importlib.metadata import distribution
    path = distribution('scikit-learn').locate_file('sklearn/datasets/data/iris.csv')
    data = np.loadtxt(path, delimiter=',', skiprows=1)
    names = ['sepal length', 'sepal width', 'petal length', 'petal width']
    return _tabular(data[:, :4], data[:, 4], True) + (names,)

def load_penguins():
    df = _csv('penguins_clean.csv', 'https://raw.githubusercontent.com/mwaskom/seaborn-data/master/penguins.csv').dropna()
    cols = ['bill_length_mm', 'bill_depth_mm', 'flipper_length_mm', 'body_mass_g']
    y = df['species'].astype('category').cat.codes
    return _tabular(df[cols].values, y.values, True) + (cols,)


def load_titanic():
    df = _csv('titanic_clean.csv')
    cols = ['PassengerId', 'Pclass', 'Sex', 'Age', 'SibSp', 'Parch', 'Fare']
    return _tabular(df[cols].values, df['Survived'].values, True) + (cols,)

def load_housing():
    from sklearn.datasets import fetch_california_housing
    data = fetch_california_housing()
    # California housing targets are in units of $100,000. Display dollars in the UI.
    return _tabular(data.data, data.target * 100_000, False) + (data.feature_names,)


def load_students():
    # Kaggle's "Student Performance" CSV can't be downloaded without an account.
    df = _csv('Student_Performance_clean.csv')
    target = 'Performance Index'
    x = df.drop(columns=[target]).replace({'Yes': 1, 'No': 0})
    return _tabular(x.values.astype(np.float32), df[target].values, False) + (list(x.columns),)


RUPIAH_PER_DOLLAR = 16000   # approximate exchange rate used to show the prices in dollars


def load_pizza():
    """Pizza prices (converted from rupiah to US dollars) from five Indonesian pizza companies. Kaggle: "Pizza Price Prediction" by knightbearr.
    Text columns become numbers: extras are 1 (yes) or 0 (no), and each company gets its own 1/0 column."""
    df = _csv('pizza_v1.csv').dropna()
    rupiah = df['price_rupiah'].astype(str).str.replace(r'[^0-9]', '', regex=True).astype(float)   # "Rp235,000" -> 235000
    price = (rupiah / RUPIAH_PER_DOLLAR).round(2)                                                  # -> dollars
    companies = sorted(df['company'].unique())
    yes = lambda column: (df[column].astype(str).str.lower() == 'yes').astype(float)
    cols = ['diameter_cm', 'extra_sauce', 'extra_cheese'] + [f'company_{c}' for c in companies]
    x = np.column_stack([df['diameter'].astype(float), yes('extra_sauce'), yes('extra_cheese')]
                        + [(df['company'] == c).astype(float) for c in companies])
    return _tabular(x, price.values, False) + (cols,)


def _images(name):
    if name == 'mnist':
        raw = os.path.join(DATA_DIR, 'MNIST', 'raw')
        if os.path.isfile(os.path.join(raw, 'train-images-idx3-ubyte')):
            # Read only the requested rows of the bundled IDX files.
            out = []
            for split, count in [('train', MAX_IMAGE_TRAIN), ('t10k', MAX_IMAGE_TRAIN // 5)]:
                images = np.fromfile(os.path.join(raw, split + '-images-idx3-ubyte'),
                                     dtype=np.uint8, count=count * 784, offset=16)
                labels = np.fromfile(os.path.join(raw, split + '-labels-idx1-ubyte'),
                                     dtype=np.uint8, count=count, offset=8)
                out.extend([torch.from_numpy(images.reshape(-1, 1, 28, 28)).float().div_(255),
                            torch.from_numpy(labels).long()])
            return (*out, {}, None)
    from torchvision import datasets, transforms
    cls = {'mnist': datasets.MNIST, 'cifar10': datasets.CIFAR10}[name]
    to_tensor = transforms.ToTensor()
    out = []
    for train in (True, False):
        ds = cls(DATA_DIR, train=train, download=True, transform=to_tensor)
        limit = MAX_IMAGE_TRAIN if train else MAX_IMAGE_TRAIN // 5
        x = torch.stack([ds[i][0] for i in range(min(limit, len(ds)))])
        y = torch.tensor([ds[i][1] for i in range(min(limit, len(ds)))])
        out += [x, y]
    return (*out, {}, None)

CATSDOGS_SIZE = 64   # every photo is resized to 64x64 so a CNN gets one fixed shape

def _read_folder(folder, size):
    from PIL import Image
    images = []
    for path in sorted(folder.iterdir()):
        if path.suffix.lower() not in ('.jpg', '.jpeg', '.png'):
            continue
        try:
            with Image.open(path) as im:
                images.append(np.asarray(im.convert('RGB').resize((size, size))))
        except Exception:
            continue   # a few files in this dataset are corrupt: skip them
    return images


def load_catsdogs():
    from pathlib import Path
    root = Path(DATA_DIR) / 'catsdogs'
    cache = root / f'cache_{CATSDOGS_SIZE}.npz'   # delete this file if you add or remove images
    if not cache.exists():
        folders = {p.name.lower(): p for p in root.rglob('*') if p.is_dir()}
        if 'cat' not in folders or 'dog' not in folders:
            raise FileNotFoundError('Put the images in data/catsdogs/Cat and data/catsdogs/Dog.')
        cats = _read_folder(folders['cat'], CATSDOGS_SIZE)
        dogs = _read_folder(folders['dog'], CATSDOGS_SIZE)
        n = min(len(cats), len(dogs))               # equal counts keep the classes balanced
        np.savez_compressed(cache, x=np.stack(cats[:n] + dogs[:n]), y=np.array([0] * n + [1] * n))
    saved = np.load(cache)
    x, y = saved['x'], saved['y']
    rng = np.random.default_rng(SEED)
    train, test = [], []
    for c in (0, 1):
        idx = rng.permutation(np.flatnonzero(y == c))
        n_test = min(200, len(idx) // 6)            # test images never appear in training
        test.append(idx[:n_test])
        train.append(idx[n_test:n_test + 1000])
    train, test = rng.permutation(np.concatenate(train)), rng.permutation(np.concatenate(test))

    def tensors(idx):
        images = torch.as_tensor(x[idx], dtype=torch.float32).div_(255)
        return images.permute(0, 3, 1, 2), torch.as_tensor(y[idx], dtype=torch.long)
    return (*tensors(train), *tensors(test), {}, None)

LOADERS = {
    'iris': load_iris, 'penguins': load_penguins, 'titanic': load_titanic,
    'housing': load_housing, 'students': load_students, 'pizza': load_pizza,
    'mnist': lambda: _images('mnist'), 'catsdogs': load_catsdogs
}
CLASSES = {'iris': 3, 'penguins': 3, 'titanic': 2, 'mnist': 10, 'catsdogs': 2}
# Input shape per example, so /validate can check a model without loading (or downloading) data.
SHAPES = {'iris': (4,), 'penguins': (4,), 'titanic': (7,), 'housing': (8,),
          'students': (5,), 'pizza': (8,), 'mnist': (1, 28, 28), 'catsdogs': (3, CATSDOGS_SIZE, CATSDOGS_SIZE)}
CLASS_NAMES = {
    'iris': ['setosa', 'versicolor', 'virginica'], 'penguins': ['Adelie', 'Chinstrap', 'Gentoo'],
    'titanic': ['did not survive', 'survived'],
    'mnist': [str(i) for i in range(10)],
    'catsdogs': ['cat', 'dog']
}
_cache = {}


def load(dataset_id):
    if dataset_id not in LOADERS:
        raise ValueError(f'Unknown dataset "{dataset_id}".')
    if dataset_id not in _cache:
        _cache[dataset_id] = LOADERS[dataset_id]()
    xt, yt, xv, yv, info, feature_names = _cache[dataset_id]
    outputs = CLASSES.get(dataset_id, 1)
    return xt, yt, xv, yv, info, feature_names, outputs