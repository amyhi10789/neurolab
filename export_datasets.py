"""Export the datasets as small files so the browser can train on them.

Run this once, from the same folder as datasets.py:
    python export_datasets.py              # everything
    python export_datasets.py mnist        # or just the ones you name
Numeric datasets become browser-data/<dataset>.json. Image datasets (mnist, catsdogs) become a
.json file plus two picture sheets (many small pictures in one image file). It uses exactly the same
splits and standardizing as the server, so results in the browser match results from the server.
Commit the browser-data folder next to index.html. Run it again if a dataset file changes.
"""
import json
import os
import sys

import math

import numpy as np
import torch
from PIL import Image

import datasets

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'browser-data')
NUMERIC = ['iris', 'penguins', 'titanic', 'housing', 'students', 'pizza']
IMAGES = ['mnist', 'catsdogs']


def numbers(array, decimals=5):
    return [round(float(v), decimals) for v in np.asarray(array).reshape(-1)]


def export(name):
    xt, yt, xv, yv, info, features, outputs = datasets.load(name)
    classes = datasets.CLASS_NAMES.get(name)
    classification = classes is not None
    picks = torch.linspace(0, len(xv) - 1, min(8, len(xv))).long().tolist()   # same rows the server shows
    data = {
        'id': name, 'features': [str(f) for f in features], 'classes': classes, 'outputs': int(outputs),
        'mean': numbers(info['mean'], 6), 'std': numbers(info['std'], 6),
        'x_train': numbers(xt.numpy()), 'x_test': numbers(xv.numpy()),
        'y_train': [int(v) for v in yt] if classification else numbers(yt.numpy()),
        'y_test': [int(v) for v in yv] if classification else numbers(yv.numpy()),
        'examples': picks,
    }
    if not classification:
        data['y_mean'], data['y_std'] = float(info['y_mean']), float(info['y_std'])
    path = os.path.join(OUT, name + '.json')
    with open(path, 'w') as f:
        json.dump(data, f, separators=(',', ':'))
    print(f'{name}: {len(xt)} train + {len(xv)} test rows -> {path} ({os.path.getsize(path) // 1024} KB)')


def sheet(images, size, channels, columns, path):
    """Put many size x size pictures into one big picture (a grid). Gray ones are PNG, color ones JPEG."""
    count = len(images)
    rows = math.ceil(count / columns)
    pixels = (images.permute(0, 2, 3, 1).numpy() * 255).round().astype(np.uint8)   # picture, height, width, channels
    canvas = np.zeros((rows * size, columns * size, channels), dtype=np.uint8)
    for i in range(count):
        r, c = divmod(i, columns)
        canvas[r * size:(r + 1) * size, c * size:(c + 1) * size] = pixels[i]
    if channels == 1:
        Image.fromarray(canvas[:, :, 0], 'L').save(path + '.png', optimize=True)
        return os.path.basename(path) + '.png'
    Image.fromarray(canvas).save(path + '.jpg', quality=92, subsampling=0)
    return os.path.basename(path) + '.jpg'


def export_image(name):
    xt, yt, xv, yv, info, features, outputs = datasets.load(name)
    channels, size = xt.shape[1], xt.shape[2]
    columns = 100 if size <= 32 else 50
    picks = torch.randperm(len(xv), generator=torch.Generator().manual_seed(0))[:min(100, len(xv))].tolist()
    base = os.path.join(OUT, name)
    data = {
        'id': name, 'image': True, 'size': size, 'channels': channels, 'outputs': int(outputs),
        'classes': datasets.CLASS_NAMES.get(name), 'n_train': len(xt), 'n_test': len(xv), 'columns': columns,
        'train_sheet': sheet(xt, size, channels, columns, base + '-train'),
        'test_sheet': sheet(xv, size, channels, columns, base + '-test'),
        'y_train': [int(v) for v in yt], 'y_test': [int(v) for v in yv], 'examples': picks,
    }
    with open(base + '.json', 'w') as f:
        json.dump(data, f, separators=(',', ':'))
    total = sum(os.path.getsize(os.path.join(OUT, n)) for n in os.listdir(OUT) if n.startswith(name))
    print(f'{name}: {len(xt)} train + {len(xv)} test pictures -> {OUT} ({total // 1024} KB in all)')


if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    failed = []
    for name in sys.argv[1:] or NUMERIC + IMAGES:
        try:
            export_image(name) if name in IMAGES else export(name)
        except Exception as error:      # keep going: one missing file shouldn't block the rest
            failed.append(name)
            print(f'{name}: skipped ({type(error).__name__}: {error})')
    if failed:
        print('\nNot exported:', ', '.join(failed), '- those datasets will keep training on the server.')