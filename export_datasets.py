"""Export tabular JSON and compact image batches for training on a student's device.

Run this once, from the same folder as datasets.py:
    python export_datasets.py
It writes browser-data/<dataset>.json and image .bin files using the server's
splits and preprocessing. Numeric values are rounded for the JSON export.
Commit the browser-data folder next to index.html. Run it again if a dataset file changes.
"""
import json
import os
import sys

import numpy as np
import torch

import datasets

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'browser-data')
NUMERIC = ['iris', 'penguins', 'titanic', 'housing', 'students']
IMAGES = ['mnist', 'catsdogs']


def numbers(array, decimals=5):
    return [round(float(v), decimals) for v in np.asarray(array).reshape(-1)]


def export(name):
    xt, yt, xv, yv, info, features, outputs = datasets.load(name)
    classes = datasets.CLASS_NAMES.get(name)
    if name in IMAGES:
        # Keep PyTorch's channel-first order. Store bytes instead of JSON floats.
        with open(os.path.join(OUT, name + '.bin'), 'wb') as f:
            for x, y in ((xt, yt), (xv, yv)):
                y.numpy().astype('uint8').tofile(f)
                for chunk in x.split(128):
                    np.rint(chunk.numpy() * 255).astype('uint8').tofile(f)
        with open(os.path.join(OUT, name + '.json'), 'w') as f:
            json.dump(dict(id=name, shape=list(xt.shape[1:]), classes=classes, outputs=outputs,
                           train=len(xt), test=len(xv),
                           examples=torch.randperm(len(xv), generator=torch.Generator().manual_seed(0))[:100].tolist()), f)
        return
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


if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    failed = []
    for name in sys.argv[1:] or NUMERIC + IMAGES:
        try:
            export(name)
        except Exception as error:      # keep going: one missing file shouldn't block the rest
            failed.append(name)
            print(f'{name}: skipped ({type(error).__name__}: {error})')
    if failed:
        print('\nNot exported:', ', '.join(failed), '- those datasets will keep training on the server.')
