"""Training loop. Yields one dict per epoch so the API can stream progress."""
import os
import time
import torch
from torch import nn

from builder import build_model, check_shapes, check_size, split_final_softmax
import datasets

if os.environ.get('RENDER'):
    torch.set_num_threads(1)

OPTIMIZERS = {
    'Adam': torch.optim.Adam, 'AdamW': torch.optim.AdamW,
    'SGD': torch.optim.SGD, 'RMSprop': torch.optim.RMSprop,
}

DEFAULT_BATCH_SIZE = 32   # server.py uses this too
MAX_EPOCHS = 500
MAX_BATCH = 256           # keep in sync with the Batch size box in training.js
IMAGE_EXAMPLES = 100      # how many test images the Test panel can step through


def validate_training(cfg, task=None):
    epochs = int(cfg.get('epochs', 20))
    lr = float(cfg.get('learning_rate', 0.001))
    name = cfg.get('optimizer', 'Adam')
    batch = DEFAULT_BATCH_SIZE
    if task == 'image':        # only image models have a Batch size setting
        batch = cfg.get('batch_size', DEFAULT_BATCH_SIZE)
        if type(batch) is not int or not 1 <= batch <= MAX_BATCH:
            raise ValueError(f'Batch size must be a whole number between 1 and {MAX_BATCH}.')
    if not 1 <= epochs <= MAX_EPOCHS:
        raise ValueError(f'Rounds must be between 1 and {MAX_EPOCHS}.')
    if not 0 < lr <= 1:
        raise ValueError('Step size must be greater than 0 and at most 1.')
    if name not in OPTIMIZERS:
        raise ValueError(f'Unknown optimizer "{name}".')
    return epochs, lr, name, batch


def r2_score(pred, target):
    ss_res = ((target - pred) ** 2).sum()
    ss_tot = ((target - target.mean()) ** 2).sum()
    return float(1 - ss_res / ss_tot.clamp_min(1e-12))


def evaluate(model, x, y, classification, loss_fn, progress=None, stop=None):
    model.eval()
    # Avoid holding all the image dataset's convolution activations at once.
    predictions = []
    for batch in x.split(128):
        if stop is not None and stop.is_set():
            return None
        # A yield can resume on another worker, so never hold no_grad across it.
        with torch.no_grad():
            predictions.append(model(batch))
        if progress:
            yield from progress(len(batch), 'Scoring')
    out = torch.cat(predictions)
    loss = float(loss_fn(out, y))
    metric = float((out.argmax(1) == y).float().mean()) if classification else r2_score(out, y)
    return loss, metric


def train(spec, seed=0, stop=None):
    """spec is the JSON from modelJSON() in app.js. Yields progress dicts, then a final one.
    `stop` is an optional threading.Event: when set, training ends early and keeps what it learned."""
    torch.manual_seed(seed)
    epochs, lr, opt_name, batch_size = validate_training(spec.get('training', {}), spec['task'])
    classification = spec['task'] in ('classification', 'image')

    yield {'type': 'phase', 'message': 'Checking your layers'}
    if spec['dataset'] not in datasets.SHAPES:
        raise ValueError('Unknown dataset.')
    model, had_softmax = split_final_softmax(build_model(spec['model']))
    check_shapes(model, datasets.SHAPES[spec['dataset']], datasets.CLASSES.get(spec['dataset'], 1))
    check_size(model, spec.get('mode', 'advanced'))

    yield {'type': 'phase', 'message': 'Loading examples'}
    xt, yt, xv, yv, info, feature_names, outputs = datasets.load(spec['dataset'])
    yield {'type': 'phase', 'message': 'Preparing the optimizer'}
    loss_fn = nn.CrossEntropyLoss() if classification else nn.MSELoss()
    optimizer = OPTIMIZERS[opt_name](model.parameters(), lr=lr)
    started = last_update = time.perf_counter()
    # Count a training pass and both scoring passes, including partial batches.
    total = 2 * len(xt) + len(xv)

    def progress(count, phase):
        nonlocal completed, last_update, last_phase
        completed += count
        now = time.perf_counter()
        if now - last_update >= 0.12 or last_phase != phase:
            last_update, last_phase = now, phase
            yield {'type': 'progress', 'epoch': epoch, 'epochs': epochs,
                   'batch': completed, 'batches': total,  # older clients use the ratio
                   'fraction': completed / total, 'phase': phase}

    stopped, epochs_done = False, 0
    for epoch in range(1, epochs + 1):
        model.train()
        completed, last_phase = 0, None
        # The datasets already live in tensors. Gather a shuffled batch in one operation.
        for indices in torch.randperm(len(xt)).split(batch_size):
            if stop is not None and stop.is_set():      # checked every batch, so Stop is quick
                stopped = True
                break
            xb, yb = xt.index_select(0, indices), yt.index_select(0, indices)
            optimizer.zero_grad()
            loss = loss_fn(model(xb), yb)
            if not torch.isfinite(loss):
                raise ValueError('Training diverged (loss became NaN). Try a smaller step size.')
            loss.backward()
            optimizer.step()
            yield from progress(len(xb), 'Training')
        if stopped:
            break
        train_scores = yield from evaluate(model, xt, yt, classification, loss_fn, progress, stop)
        test_scores = yield from evaluate(model, xv, yv, classification, loss_fn, progress, stop)
        if train_scores is None or test_scores is None:
            stopped = True
            break
        train_loss, train_metric = train_scores
        test_loss, test_metric = test_scores
        yield {'type': 'epoch', 'epoch': epoch, 'epochs': epochs,
               'loss': train_loss, 'metric': train_metric,
               'val_loss': test_loss, 'val_metric': test_metric}
        epochs_done = epoch
    if stopped:                                         # score the partly trained model on the test set
        test_loss, test_metric = yield from evaluate(model, xv, yv, classification, loss_fn)

    trained = {'model': model, 'softmax': had_softmax, 'classification': classification,
               'info': info, 'dataset': spec['dataset'], 'feature_names': feature_names,
               'test_x': xv, 'test_y': yv}
    # A few real held-out examples for the Test panel (raw units, not standardized).
    if xv.dim() == 4:   # images: 100 random test images, so "Next example" keeps showing new ones
        picks = torch.randperm(len(xv), generator=torch.Generator().manual_seed(0))[:min(IMAGE_EXAMPLES, len(xv))]
    else:
        picks = torch.linspace(0, len(xv) - 1, min(8, len(xv))).long()
    if xv.dim() == 2:
        raw = (xv[picks].numpy() * info['std'] + info['mean']).tolist()
        examples = [[round(v, 3) for v in row] for row in raw]
    else:
        examples = picks.tolist()  # image examples are indices into the test set
    images = None
    if xv.dim() == 4:                                    # image datasets only
        import base64, io
        from PIL import Image
        images = []
        for i in picks.tolist():
            pixels = (xv[i].permute(1, 2, 0).numpy() * 255).astype('uint8')
            if pixels.shape[2] == 1:
                pixels = pixels[:, :, 0]                 # MNIST is grayscale
            buffer = io.BytesIO()
            Image.fromarray(pixels).save(buffer, 'PNG')
            images.append('data:image/png;base64,' + base64.b64encode(buffer.getvalue()).decode())
    if classification:
        actual = [int(v) for v in yv[picks]]
    else:
        actual = [float(v) * info.get('y_std', 1) + info.get('y_mean', 0) for v in yv[picks]]
    yield {'type': 'done', 'feature_names': feature_names, 'examples': examples, 'images': images, 'actual': actual,
           'class_names': datasets.CLASS_NAMES.get(spec['dataset']), 'seconds': time.perf_counter() - started,
           'loss': test_loss, 'metric': test_metric, 'stopped': stopped,
           'epochs_done': epochs_done, 'epochs': epochs, '_trained': trained}
