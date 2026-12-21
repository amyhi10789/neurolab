"""NeuroLab backend:  uvicorn server:app --reload --port 8000"""
import json
import uuid
from collections import OrderedDict
from pathlib import Path
from typing import Optional

import torch
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

import datasets
import trainer
from builder import ModelError, build_model, check_shapes, split_final_softmax

app = FastAPI(title='NeuroLab')
app.add_middleware(CORSMiddleware, allow_origin_regex=r'http://(localhost|127\.0\.0\.1)(:\d+)?',
                   allow_methods=['POST'], allow_headers=['Content-Type'])

RUNS = OrderedDict()  # run_id -> trained model, newest last
MAX_RUNS = 20


class Layer(BaseModel):
    type: str
    params: dict = {}


class TrainingSettings(BaseModel):
    learning_rate: float = 0.001
    epochs: int = 20
    optimizer: str = 'Adam'


class TrainRequest(BaseModel):
    task: str
    dataset: str
    model: list[Layer]
    training: TrainingSettings = TrainingSettings()


def line(payload):
    return json.dumps(payload) + '\n'


@app.post('/train')
def train(request: TrainRequest):
    """Streams newline-delimited JSON: one {"type":"epoch"} per epoch, then {"type":"done"}."""
    spec = request.model_dump()

    def stream():
        try:
            for event in trainer.train(spec):
                if event['type'] == 'done':
                    run_id = uuid.uuid4().hex
                    RUNS[run_id] = event.pop('_trained')
                    while len(RUNS) > MAX_RUNS:
                        RUNS.popitem(last=False)
                    event['run_id'] = run_id
                yield line(event)
        except (ModelError, ValueError, FileNotFoundError) as error:
            yield line({'type': 'error', 'message': str(error)})
        except Exception as error:  # dataset download failures, etc.
            yield line({'type': 'error', 'message': f'Training failed: {error}'})

    return StreamingResponse(stream(), media_type='application/x-ndjson')


@app.post('/validate')
def validate(request: TrainRequest):
    """Shape check only: builds the model and pushes a dummy batch through it. No data, no training."""
    shape = datasets.SHAPES.get(request.dataset)
    if shape is None:
        return {'ok': False, 'message': f'Unknown dataset "{request.dataset}".'}
    try:
        trainer.validate_training(request.training.model_dump())
        model, _ = split_final_softmax(build_model([l.model_dump() for l in request.model]))
        check_shapes(model, shape, datasets.CLASSES.get(request.dataset, 1))
    except (ModelError, ValueError) as error:
        return {'ok': False, 'message': str(error)}
    return {'ok': True, 'input_shape': list(shape)}


class PredictRequest(BaseModel):
    run_id: str
    values: Optional[list[float]] = None   # tabular: raw feature values
    sample: Optional[int] = None           # images: index into the test set


@app.post('/predict')
def predict(request: PredictRequest):
    run = RUNS.get(request.run_id)
    if not run:
        raise HTTPException(404, 'That trained model is no longer available. Train again.')
    model = run['model']
    model.eval()
    with torch.no_grad():
        if request.sample is not None:
            x = run['test_x'][request.sample % len(run['test_x'])][None]
        else:
            info = run['info']
            if request.values is None or len(request.values) != len(info['mean']):
                raise HTTPException(422, f'Expected {len(info["mean"])} values.')
            x = datasets.standardize(request.values, info)[None]
        out = model(x)
    if run['classification']:
        probs = torch.softmax(out, 1)[0]
        return {'class': int(probs.argmax()), 'probabilities': probs.tolist()}
    value = float(out[0, 0]) * run['info'].get('y_std', 1) + run['info'].get('y_mean', 0)
    return {'value': value}

# Only publish UI assets, not the local checkout, data or Python environment.
ROOT = Path(__file__).resolve().parent
app.mount('/fonts', StaticFiles(directory=ROOT / 'fonts'), name='fonts')


@app.get('/')
@app.get('/{asset}')
def frontend(asset: str = 'index.html'):
    if asset not in {'index.html', 'brain.svg', 'styles.css', 'app.js', 'training.js',
                     'projects.js', 'workspace.js', 'pieces.js'}:
        raise HTTPException(404)
    return FileResponse(ROOT / asset)
