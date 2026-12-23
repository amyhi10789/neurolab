"""Training loop. Yields one dict per epoch so the API can stream progress."""
import time
import torch
from torch import nn

from builder import build_model, check_shapes, check_size, split_final_softmax
import datasets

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
        batch = int(cfg.get('batch_size', DEFAULT_BATCH_SIZE))
        if not 1 <= batch <= MAX_BATCH:
            raise ValueError(f'Batch size must be between 1 and {MAX_BATCH}.')
    if not 1 <= epochs <= MAX_EPOCHS:
        raise ValueError(f'Rounds must be between 1 and {MAX_EPOCHS}.')
    if not 0 < lr <= 1:
        raise ValueError('Step size must be greater than 0 and at most 1.')
    if name not in OPTIMIZERS:
        raise ValueError(f'Unknown optimizer "{name}".')
    optimizer_options(name, cfg)   # checks the Advanced optimizer settings too
    return epochs, lr, name, batch


def optimizer_options(name, cfg):
    """Advanced optimizer settings (weight decay, momentum, Nesterov). Anything left out keeps PyTorch's default."""
    options = {}
    decay = cfg.get('weight_decay')
    if decay is not None:
        if not 0 <= float(decay) <= 1:
            raise ValueError('Weight decay must be between 0 and 1.')
        options['weight_decay'] = float(decay)
    if name in ('SGD', 'RMSprop'):
        momentum = cfg.get('momentum')
        if momentum is not None:
            if not 0 <= float(momentum) <= 0.99:
                raise ValueError('Momentum must be between 0 and 0.99.')
            options['momentum'] = float(momentum)
            if name == 'SGD' and cfg.get('nesterov') and float(momentum) > 0:
                options['nesterov'] = True
    return options


def r2_score(pred, target):
    ss_res = ((target - pred) ** 2).sum()
    ss_tot = ((target - target.mean()) ** 2).sum()
    return float(1 - ss_res / ss_tot.clamp_min(1e-12))


@torch.no_grad()
def evaluate(model, x, y, classification, loss_fn):
    model.eval()
    # Avoid holding all the image dataset's convolution activations at once.
    out = torch.cat([model(batch) for batch in x.split(128)])
    loss = float(loss_fn(out, y))
    metric = float((out.argmax(1) == y).float().mean()) if classification else r2_score(out, y)
    return loss, metric


def train(spec, seed=0, stop=None):
    """spec is the JSON from modelJSON() in app.js. Yields progress dicts, then a final one.
    `stop` is an optional threading.Event: when set, training ends early and keeps what it learned."""
    torch.manual_seed(seed)
    epochs, lr, opt_name, batch_size = validate_training(spec.get('training', {}), spec['task'])
    classification = spec['task'] in ('classification', 'image')

    xt, yt, xv, yv, info, feature_names, outputs = datasets.load(spec['dataset'])
    model, had_softmax = split_final_softmax(build_model(spec['model']))
    check_shapes(model, xt.shape[1:], outputs)
    check_size(model, spec.get('mode', 'advanced'))

    loss_fn = nn.CrossEntropyLoss() if classification else nn.MSELoss()
    optimizer = OPTIMIZERS[opt_name](model.parameters(), lr=lr, **optimizer_options(opt_name, spec.get('training', {})))
    loader = torch.utils.data.DataLoader(
        torch.utils.data.TensorDataset(xt, yt), batch_size=batch_size, shuffle=True)

    started = last_update = time.perf_counter()
    batches = len(loader)
    stopped, epochs_done = False, 0
    for epoch in range(1, epochs + 1):
        model.train()
        for index, (xb, yb) in enumerate(loader, start=1):
            if stop is not None and stop.is_set():      # checked every batch, so Stop is quick
                stopped = True
                break
            optimizer.zero_grad()
            loss = loss_fn(model(xb), yb)
            if not torch.isfinite(loss):
                raise ValueError('Training diverged (loss became NaN). Try a smaller step size.')
            loss.backward()
            optimizer.step()
            now = time.perf_counter()
            if now - last_update >= 0.2 and index < batches:   # a few updates per second, not one per batch
                last_update = now
                yield {'type': 'progress', 'epoch': epoch, 'epochs': epochs, 'batch': index, 'batches': batches}
        if stopped:
            break
        train_loss, train_metric = evaluate(model, xt, yt, classification, loss_fn)
        test_loss, test_metric = evaluate(model, xv, yv, classification, loss_fn)
        yield {'type': 'epoch', 'epoch': epoch, 'epochs': epochs,
               'loss': train_loss, 'metric': train_metric,
               'val_loss': test_loss, 'val_metric': test_metric}
        epochs_done = epoch
    if stopped:                                         # score the partly trained model on the test set
        test_loss, test_metric = evaluate(model, xv, yv, classification, loss_fn)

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