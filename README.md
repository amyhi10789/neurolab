# NeuroLab

NeuroLab is a visual neural network builder for students. The browser sends your blocks and settings to a local FastAPI server, which builds a PyTorch model and streams results as it trains.

## Run locally

From the project folder in PowerShell, create a Python environment and install the dependencies once.

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

Start the app with the following command, leave that terminal open, and visit `http://localhost:8000`.

```powershell
.\.venv\Scripts\python.exe -m uvicorn server:app --host 127.0.0.1 --port 8000
```

If you already use the separate preview at `http://localhost:4173`, keep using that address to see your saved projects. The preview connects to the same backend on port 8000. You can start the preview in a second terminal with `python -m http.server 4173 --bind 127.0.0.1`.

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
- Live checks for incompatible layer sizes, training charts and predictions on held-out examples

## Trying a model

Start with **when Train clicked** from Events. Snap **Train model with** from Control beneath it. Open **Datasets** and drag a dataset into the empty slot on the orange block. Click **?** to learn what each dataset contains. To switch datasets, drop another one into the slot. Drag it back to the library to clear the slot.

Set epochs, learning rate and optimizer on the orange block. Snap at least one layer inside it. With all the blocks connected in one stack, click **Train model**, then edit the test inputs or choose **Next example** and click **Test**. The avatar reports the prediction.

For a first run, choose Iris Flowers and add one `nn.Linear` with 4 inputs and 3 outputs. For MNIST, use `nn.Flatten` followed by `nn.Linear` with 784 inputs and 10 outputs. The chart displays held-out loss, accuracy or R² after each epoch.

California Housing, Red Wine Quality and CIFAR-10 download on first use. Image training uses up to 10,000 training and 2,000 test images. The backend keeps the 20 most recent trained models in memory. Train again after restarting the server or reopening a saved project.
