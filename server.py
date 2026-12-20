"""NeuroLab backend:  uvicorn server:app --reload --port 8000"""
import json
import uuid
from collections import OrderedDict

import torch
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

import trainer
from builder import ModelError

app = FastAPI(title='NeuroLab')
app.add_middleware(CORSMiddleware, allow_origins=['*'], allow_methods=['*'], allow_headers=['*'])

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


class PredictRequest(BaseModel):
    run_id: str
    values: list[float] | None = None   # tabular: raw feature values
    sample: int | None = None           # images: index into the test set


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
            x = ((torch.tensor(request.values) - torch.tensor(info['mean'])) / torch.tensor(info['std']))[None]
        out = model(x)
    if run['classification']:
        probs = torch.softmax(out, 1)[0]
        return {'class': int(probs.argmax()), 'probabilities': probs.tolist()}
    value = float(out[0, 0]) * run['info'].get('y_std', 1) + run['info'].get('y_mean', 0)
    return {'value': value}
