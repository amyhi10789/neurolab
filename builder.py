"""Turn the frontend's model JSON into a torch.nn.Sequential."""
import torch
from torch import nn


def _opt_int(value):
    """Blank, 0 or missing means "use the PyTorch default" (for a pool, stride = kernel size)."""
    return None if value in (None, '', 0) else int(value)


def _tuple(text):
    """Accept the editor's separate size fields and older comma-separated sizes."""
    if isinstance(text, (list, tuple)):
        return tuple(int(part) for part in text)
    if isinstance(text, (int, float)):
        return (int(text),)
    return tuple(int(part) for part in str(text).replace('(', '').replace(')', '').split(',') if part.strip())


# JSON type name -> function(params) -> nn.Module. Keys match blockCatalog in app.js.
LAYERS = {
    'Linear': lambda p: nn.Linear(int(p['in_features']), int(p['out_features']), bias=bool(p.get('bias', True))),
    'Identity': lambda p: nn.Identity(),
    'Flatten': lambda p: nn.Flatten(),
    'Unflatten': lambda p: nn.Unflatten(int(p['dim']), _tuple(p['unflattened_size'])),
    'Conv2d': lambda p: nn.Conv2d(int(p['in_channels']), int(p['out_channels']), int(p['kernel_size']),
                                  stride=int(p.get('stride', 1)), padding=int(p.get('padding', 0)),
                                  bias=bool(p.get('bias', True))),
    'ConvTranspose2d': lambda p: nn.ConvTranspose2d(int(p['in_channels']), int(p['out_channels']), int(p['kernel_size']),
                                                    stride=int(p.get('stride', 1)), padding=int(p.get('padding', 0)),
                                                    bias=bool(p.get('bias', True))),
    'ReLU': lambda p: nn.ReLU(),
    'LeakyReLU': lambda p: nn.LeakyReLU(float(p.get('negative_slope', 0.01))),
    'Sigmoid': lambda p: nn.Sigmoid(),
    'Tanh': lambda p: nn.Tanh(),
    'Softmax': lambda p: nn.Softmax(dim=int(p['dim'])),
    'GELU': lambda p: nn.GELU(approximate=p.get('approximate', 'none')),
    'ELU': lambda p: nn.ELU(alpha=float(p.get('alpha', 1))),
    'MaxPool2d': lambda p: nn.MaxPool2d(int(p['kernel_size']), stride=_opt_int(p.get('stride')), padding=int(p.get('padding') or 0)),
    'AvgPool2d': lambda p: nn.AvgPool2d(int(p['kernel_size']), stride=_opt_int(p.get('stride')), padding=int(p.get('padding') or 0)),
    'AdaptiveAvgPool2d': lambda p: nn.AdaptiveAvgPool2d(_tuple(p['output_size'])),
    'BatchNorm1d': lambda p: nn.BatchNorm1d(int(p['num_features'])),
    'BatchNorm2d': lambda p: nn.BatchNorm2d(int(p['num_features'])),
    'LayerNorm': lambda p: nn.LayerNorm(int(p['normalized_shape'])),
    'Dropout': lambda p: nn.Dropout(float(p['p'])),
    'Dropout2d': lambda p: nn.Dropout2d(float(p['p'])),
}


class ModelError(ValueError):
    """A problem a student can fix, phrased so it can be shown directly."""


def build_model(layers):
    modules = []
    for i, spec in enumerate(layers, start=1):
        kind = spec.get('type')
        if kind not in LAYERS:
            raise ModelError(f'Layer {i}: unknown layer type "{kind}".')
        try:
            modules.append(LAYERS[kind](spec.get('params', {})))
        except (KeyError, TypeError, ValueError) as error:
            raise ModelError(f'Layer {i} ({kind}) has invalid settings: {error}') from error
    if not modules:
        raise ModelError('Add at least one layer to train.')
    return nn.Sequential(*modules)


SIMPLE_LIMIT = 10_000   # trainable parameters allowed in Simple mode (keep in sync with training.js)


def count_parameters(model):
    return sum(p.numel() for p in model.parameters() if p.requires_grad)


def check_size(model, mode):
    """Simple mode caps the number of trainable parameters. Advanced mode has no cap."""
    if mode != 'simple':
        return
    total = count_parameters(model)
    if total <= SIMPLE_LIMIT:
        return
    sizes = [(sum(p.numel() for p in layer.parameters()), i, layer) for i, layer in enumerate(model, start=1)]
    size, index, layer = max(sizes, key=lambda item: item[0])
    raise ModelError(
        f'Simple mode allows up to {SIMPLE_LIMIT:,} parameters, but this model has {total:,}. '
        f'Layer {index} ({layer.__class__.__name__}) alone has {size:,}. '
        'Make the layers smaller (for example fewer outputs, or pool the image first), or switch to Advanced.')


def split_final_softmax(model):
    """CrossEntropyLoss applies softmax itself, so train on the logits.

    Returns (model_for_training, has_softmax). The Softmax is re-applied for
    predictions so students still see probabilities.
    """
    if isinstance(model[-1], nn.Softmax):
        return nn.Sequential(*list(model.children())[:-1]), True
    return model, False


def check_shapes(model, sample_shape, outputs):
    """Run one dummy batch so shape mistakes become readable errors."""
    model.eval()
    # Batch of 2 so BatchNorm doesn't complain about a single sample.
    x = torch.zeros(2, *sample_shape)
    for i, layer in enumerate(model, start=1):
        name = layer.__class__.__name__
        if isinstance(layer, nn.Linear) and x.shape[-1] != layer.in_features:
            raise ModelError(
                f'Layer {i} (Linear) expects {layer.in_features} inputs but receives '
                f'{x.shape[-1]}. Set its in_features to {x.shape[-1]}.')
        if isinstance(layer, (nn.Conv2d, nn.BatchNorm2d)) and x.dim() == 4:
            want = layer.in_channels if isinstance(layer, nn.Conv2d) else layer.num_features
            if x.shape[1] != want:
                raise ModelError(
                    f'Layer {i} ({name}) expects {want} channel(s) but receives {x.shape[1]}.')
        try:
            x = layer(x)
        except Exception as error:
            raise ModelError(
                f'Layer {i} ({layer.__class__.__name__}) can\'t accept data of shape '
                f'{tuple(x.shape[1:])}: {str(error).splitlines()[0]}') from error
    if x.dim() != 2 or x.shape[1] != outputs:
        raise ModelError(
            f'The last layer outputs {tuple(x.shape[1:])} but this dataset needs {outputs} '
            f'value{"s" if outputs != 1 else ""} per example.')
