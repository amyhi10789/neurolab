# NeuroLab

NeuroLab is a visual, block-based neural network builder designed to make PyTorch approachable for students. This prototype includes task-aware block libraries, editable model parameters, live JSON generation, dataset selection, hyperparameters, and simulated training results.

## Run locally

No installation or build step is required. Start any static file server in this folder, for example:

```powershell
python -m http.server 4173
```

Then open `http://localhost:4173`.

## Prototype features

- Numerical classification, numerical regression, and image classification project flows
- Task-specific datasets and PyTorch layer palettes
- Click-to-add and drag-and-drop blocks
- Reorder, duplicate, delete, and edit block parameters
- A `?` explainer on every model block and training control
- Live JSON model definition and local project persistence
- Responsive layout and simulated training/testing feedback

The training visualization is currently a front-end simulation. The generated JSON is structured to be sent to a future PyTorch backend.
