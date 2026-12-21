# NeuroLab

NeuroLab is a visual, block-based neural network builder designed to make PyTorch approachable for students. This prototype includes task-aware block libraries, editable model parameters, live JSON generation, dataset selection, hyperparameters, and simulated training results.

## Run locally

No installation or build step is required. Start any static file server in this folder, for example:

```powershell
python -m http.server 4173
```

Then open `http://localhost:4173`.

## Finding your projects

Choose a task to create a new project. Use the person icon in the upper right of the start screen or editor to open **My projects**. Each card has **Rename** and **Delete** actions. Deletion requires confirmation and is permanent. You can also rename a project in the editor header.

Projects are saved in this browser for the address you used to open NeuroLab. Use the same browser profile, hostname and port to see them again. Clearing site data removes these saves.

## Moving around the workspace

Place your pointer over a block and pinch on the trackpad to zoom around it. You can also hold Ctrl and scroll. Scroll with two fingers or drag empty space to pan. The toolbar lets you zoom around the center, click the percentage to reset to 100%, or center all blocks in view.

## Prototype features

- Numerical classification, numerical regression, and image classification project flows
- Task-specific datasets and PyTorch layer palettes
- Click-to-add and drag-and-drop blocks
- Reorder, duplicate, delete, and edit block parameters
- A `?` explainer on every model block and training control
- Live JSON model definition and local project persistence
- Responsive layout and simulated training/testing feedback

## Trying a model

Start with **when Train clicked** from Events. Snap **Train model with** from Control beneath it. Open **Datasets** and drag a dataset into the empty slot on the orange block. Click **?** to learn what each dataset contains. To switch datasets, drop another one into the slot. Drag it back to the library to clear the slot.

Set epochs, learning rate and optimizer on the orange block. Snap at least one layer inside it. With all the blocks connected in one stack, click **Train model**, then edit the test inputs or choose **Next example** and click **Test**. The avatar reports the prediction.

The browser demo fits a small linear regression or softmax classifier to illustrative examples. Image examples use rendered digits and icons. The graph shows training metrics for these examples. The demo does not load the original datasets or execute the PyTorch layers. Those layers are saved in the model JSON for a future backend.
