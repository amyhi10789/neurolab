/* NeuroLab prototype — dependency-free so it can run from any static server. */

const icons = {
  flatten: '<svg viewBox="0 0 24 24"><path d="M3 12h18M8 6l4 3 4-3M12 9V2M8 18l4-3 4 3M12 15v7"/></svg>',
  datasets: '<svg aria-hidden="true" viewBox="0 0 24 24"><ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 4 16 4 16 0V5M4 12c0 4 16 4 16 0"/></svg>',
  control: '<svg viewBox="0 0 24 24"><path d="M20 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3H8V8Z"/></svg>',
  events: '<svg viewBox="0 0 24 24"><path d="M14 2 4 14h7l-1 8 10-13h-7z"/></svg>',
  numerical: '<svg viewBox="0 0 24 24"><path d="M5 18V9M12 18V5M19 18v-7"/><path d="M3 18h18"/></svg>',
  regression: '<svg viewBox="0 0 24 24"><path d="M4 18 9 13l4 2 7-9"/><path d="M4 5v13h16"/></svg>',
  image: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8" cy="9" r="1.5"/><path d="m5 17 4-4 3 3 3-4 4 5"/></svg>',
  basic: '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="5" rx="1"/><rect x="4" y="15" width="16" height="5" rx="1"/><path d="M12 9v6"/></svg>',
  convolution: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="8" height="8" rx="1"/><rect x="13" y="13" width="8" height="8" rx="1"/><path d="m11 7 6 6M17 9v4h-4"/></svg>',
  activation: '<svg viewBox="0 0 24 24"><path d="M3 17h7l4-10h7"/><circle cx="14" cy="7" r="1.5"/></svg>',
  pooling: '<svg viewBox="0 0 24 24"><path d="m4 5 8-3 8 3-8 3-8-3Z"/><path d="m4 10 8 3 8-3M4 15l8 3 8-3M4 5v10M20 5v10"/></svg>',
  dropout: '<svg viewBox="0 0 24 24"><circle cx="5" cy="5" r="2"/><circle cx="19" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="5" cy="19" r="2"/><circle cx="19" cy="19" r="2"/><path d="M5 11v2m6-8h2m6 6v2m-8 6h2" opacity=".45"/></svg>',
  normalization: '<svg viewBox="0 0 24 24"><path d="M4 7h10M18 7h2M4 12h3M11 12h9M4 17h8M16 17h4"/><circle cx="16" cy="7" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="14" cy="17" r="2"/></svg>'
};

const categoryMeta = {
  events: { label: 'Events', color: '#ffe887', icon: icons.events },
  control: { label: 'Control', color: '#ffcf9d', icon: icons.control },
  datasets: { label: 'Datasets', color: '#ace6ed', icon: icons.datasets },
  basic: { label: 'Basic layers', color: '#ffbccc', icon: icons.basic },
  flatten: { label: 'Flatten', color: '#e2edab', icon: icons.flatten, imageOnly: true },
  convolution: { label: 'Convolution', color: '#ffaca5', icon: icons.convolution, imageOnly: true },
  activation: { label: 'Activations', color: '#dac3ff', icon: icons.activation },
  pooling: { label: 'Pooling', color: '#bcdcff', icon: icons.pooling, imageOnly: true },
  normalization: { label: 'Normalization', color: '#aee8d9', icon: icons.normalization },
  dropout: { label: 'Dropout', color: '#f7c8e9', icon: icons.dropout }
};

const blockCatalog = {
  control: {
    get name() { return state.task === 'rl' ? 'Train robot in' : 'Train model on'; },
    category: 'control', summary: 'Choose how to train your layers.',
    get signature() {
      if (state.task === 'rl') return this.name + ' environment, rounds, games per round, step size, optimizer';
      return this.name + ' dataset, rounds, step size, optimizer' + (state.task === 'image' ? ', batch size' : '');
    },
    get help() {
      if (state.task === 'rl') return 'To train, put this block right under “when Train clicked” and snap your layers inside it. Drag an environment into the blank slot. Each round, the robot plays some games, then your network changes so the moves that led to more reward become more likely. Games per round is how many games it plays before each change. Step size controls how much the network changes. The optimizer decides how to update the weights.';
      return 'To train, put this block right under “when Train clicked” and snap your layers inside it. Drag a dataset into the blank slot. Each round is one pass through the examples. Step size controls how much the model changes as it learns. The optimizer decides how to update the weights.' +
        (state.task === 'image' ? ' Batch size sets how many images the model sees before each update.' : '');
    }
  },
  train: { name: 'when Train clicked', signature: 'when Train clicked', category: 'events', summary: 'Marks where training starts.', help: 'Snap your layers into one stack with this event at the top. Press "Train model" in the Training lab to run it.' },
  linear: { name: 'nn.Linear', signature: 'nn.Linear(in_features, out_features)', category: 'basic', summary: 'Connects every input feature to every output feature.', help: 'A fully connected layer, a basic building block. <code>in_features</code> is the number of values coming in; <code>out_features</code> is how many learned values it produces. In Advanced mode you can turn <code>bias</code> off, which removes the extra learned number added to each output.', params: [{ key: 'in_features', label: 'in_features', value: 4, type: 'number', min: 1 }, { key: 'out_features', label: 'out_features', value: 16, type: 'number', min: 1 }, { key: 'bias', label: 'bias', value: true, type: 'checkbox', advanced: true }] },
  identity: { name: 'nn.Identity', signature: 'nn.Identity()', category: 'basic', summary: 'Passes data through without changing it.', help: 'An Identity layer returns its input unchanged. It is useful as a placeholder while you experiment with different model shapes.', params: [] },
  flatten: { name: 'nn.Flatten', signature: 'nn.Flatten()', category: 'flatten', summary: 'Turns image grids into one long list.', help: 'Flatten keeps the batch dimension (the first one) and combines the other dimensions into a single feature vector. Often used before a Linear layer.', params: [] },
  unflatten: { name: 'nn.Unflatten', signature: 'nn.Unflatten(dim, size)', category: 'flatten', summary: 'Reshapes a feature list back into a grid.', help: 'Unflatten expands the dimension you choose with <code>dim</code>. Enter each new dimension in its own size box. For example, 16 × 4 × 4 turns 256 values into 16 grids with 4 rows and 4 columns each.', params: [{ key: 'dim', label: 'dim', value: 1, type: 'number' }, { key: 'unflattened_size', label: 'size', value: [16, 4, 4], type: 'dimensions' }] },
  conv2d: { name: 'nn.Conv2d', signature: 'nn.Conv2d(in, out, kernel_size)', category: 'convolution', summary: 'Scans images to learn visual patterns.', help: 'A 2D convolution learns small filters that slide over an image. <code>in_channels</code> is usually 1 for grayscale or 3 for RGB. In Advanced mode you can also set <code>stride</code> (how far the filter jumps each step) and <code>padding</code> (zeros added around the edge).', params: [{ key: 'in_channels', label: 'in', value: 1, type: 'number', min: 1 }, { key: 'out_channels', label: 'out', value: 16, type: 'number', min: 1 }, { key: 'kernel_size', label: 'kernel_size', value: 3, type: 'number', min: 1 }, { key: 'stride', label: 'stride', value: 1, type: 'number', min: 1, max: 8, advanced: true }, { key: 'padding', label: 'padding', value: 0, type: 'number', min: 0, max: 8, advanced: true }, { key: 'bias', label: 'bias', value: true, type: 'checkbox', advanced: true }] },
  convtranspose2d: { name: 'nn.ConvTranspose2d', signature: 'nn.ConvTranspose2d(in, out, kernel_size)', category: 'convolution', summary: 'Learns to grow a smaller grid into a larger one.', help: 'A transposed convolution increases spatial size with learned filters. It is common in image generators and decoders. In Advanced mode you can set <code>stride</code> (how much bigger the grid grows), <code>padding</code> and <code>bias</code>.', params: [{ key: 'in_channels', label: 'in', value: 16, type: 'number', min: 1 }, { key: 'out_channels', label: 'out', value: 8, type: 'number', min: 1 }, { key: 'kernel_size', label: 'kernel_size', value: 3, type: 'number', min: 1 }, { key: 'stride', label: 'stride', value: 1, type: 'number', min: 1, max: 8, advanced: true }, { key: 'padding', label: 'padding', value: 0, type: 'number', min: 0, max: 8, advanced: true }, { key: 'bias', label: 'bias', value: true, type: 'checkbox', advanced: true }] },
  relu: { name: 'nn.ReLU', signature: 'nn.ReLU()', category: 'activation', summary: 'Keeps positive values and changes negatives to zero.', help: 'ReLU adds non-linearity by computing <code>max(0, x)</code>. It is fast and a strong default between learned layers.', params: [] },
  leakyrelu: { name: 'nn.LeakyReLU', signature: 'nn.LeakyReLU(slope)', category: 'activation', summary: 'Like ReLU, but lets a small negative signal through.', help: 'Leaky ReLU leaves positive numbers unchanged and multiplies negative numbers by the slope. With a slope of 0.1, an input of −5 becomes −0.5. Set the slope to 0 to get the same result as ReLU.', params: [{ key: 'negative_slope', label: 'slope', value: 0.01, type: 'number', min: 0, step: 0.01 }] },
  sigmoid: { name: 'nn.Sigmoid', signature: 'nn.Sigmoid()', category: 'activation', summary: 'Squashes each value between 0 and 1.', help: 'Sigmoid maps numbers to the 0–1 range. It is often used for a binary probability at the output of a classifier.', params: [] },
  tanh: { name: 'nn.Tanh', signature: 'nn.Tanh()', category: 'activation', summary: 'Squashes each value between −1 and 1.', help: 'Tanh is a smooth activation centered around zero. Its outputs are always between −1 and 1.', params: [] },
  softmax: { name: 'nn.Softmax', signature: 'nn.Softmax(dim)', category: 'activation', classificationOnly: true, summary: 'Softmax turns class scores into probabilities that add to 1.', help: 'Softmax converts a list of class scores into probabilities. <code>dim</code> tells PyTorch which dimension contains the classes.', params: [{ key: 'dim', label: 'dim', value: 1, type: 'number' }] },
  gelu: { name: 'nn.GELU', signature: 'nn.GELU(approximate)', category: 'activation', summary: 'A smooth activation popular in modern networks.', help: 'GELU smoothly scales numbers based on their size. Choose <code>none</code> for the usual formula or <code>tanh</code> for a shortcut that gives nearly the same result.', params: [{ key: 'approximate', label: 'approximate', value: 'none', type: 'select', options: ['none', 'tanh'] }] },
  elu: { name: 'nn.ELU', signature: 'nn.ELU(alpha)', category: 'activation', summary: 'Smoothly preserves a small negative signal.', help: 'ELU leaves positive numbers unchanged. For very negative inputs, the output gets close to minus <code>alpha</code>. With alpha set to 2, it approaches −2.', params: [{ key: 'alpha', label: 'alpha', value: 1, type: 'number', step: 0.1 }] },
  maxpool2d: { name: 'nn.MaxPool2d', signature: 'nn.MaxPool2d(kernel)', category: 'pooling', summary: 'Shrinks an image by keeping each region’s largest value.', help: 'Max pooling reduces width and height while keeping the strongest feature in each window. This makes models smaller and more tolerant of shifts. In Advanced mode you can set <code>stride</code> (how far the window jumps; blank means the same as the kernel) and <code>padding</code>.', params: [{ key: 'kernel_size', label: 'kernel', value: 2, type: 'number', min: 1 }, { key: 'stride', label: 'stride', value: '', type: 'number', min: 1, max: 8, placeholder: 'auto', advanced: true }, { key: 'padding', label: 'padding', value: 0, type: 'number', min: 0, max: 8, advanced: true }] },
  avgpool2d: { name: 'nn.AvgPool2d', signature: 'nn.AvgPool2d(kernel)', category: 'pooling', summary: 'Shrinks an image by averaging small regions.', help: 'Average pooling replaces each small image region with its mean, reducing spatial size more gently than max pooling. In Advanced mode you can set <code>stride</code> (how far the window jumps; blank means the same as the kernel) and <code>padding</code>.', params: [{ key: 'kernel_size', label: 'kernel', value: 2, type: 'number', min: 1 }, { key: 'stride', label: 'stride', value: '', type: 'number', min: 1, max: 8, placeholder: 'auto', advanced: true }, { key: 'padding', label: 'padding', value: 0, type: 'number', min: 0, max: 8, advanced: true }] },
  adaptiveavgpool2d: { name: 'nn.AdaptiveAvgPool2d', signature: 'nn.AdaptiveAvgPool2d(size)', category: 'pooling', summary: 'Averages an image into an exact output size.', help: 'Enter the output height in the first box and width in the second. Adaptive average pooling averages regions of the image to produce that grid.', params: [{ key: 'output_size', label: 'size', value: [1, 1], type: 'dimensions', axes: ['height', 'width'] }] },
  batchnorm1d: { name: 'nn.BatchNorm1d', signature: 'nn.BatchNorm1d(features)', category: 'normalization', summary: 'Stabilizes batches of feature vectors.', help: 'BatchNorm1d normalizes each feature using statistics from the current mini-batch. <code>num_features</code> should match the feature count.', params: [{ key: 'num_features', label: 'features', value: 16, type: 'number', min: 1 }] },
  batchnorm2d: { name: 'nn.BatchNorm2d', signature: 'nn.BatchNorm2d(features)', category: 'normalization', imageOnly: true, summary: 'Stabilizes batches of image feature maps.', help: 'BatchNorm2d normalizes each image channel using mini-batch statistics. <code>num_features</code> should equal the number of channels.', params: [{ key: 'num_features', label: 'features', value: 16, type: 'number', min: 1 }] },
  layernorm: { name: 'nn.LayerNorm', signature: 'nn.LayerNorm(shape)', category: 'normalization', summary: 'Normalizes features within each example.', help: 'LayerNorm normalizes each example independently across the shape you provide. It also works well with small batches.', params: [{ key: 'normalized_shape', label: 'shape', value: 16, type: 'number', min: 1 }] },
  dropout: { name: 'nn.Dropout', signature: 'nn.Dropout(p)', category: 'dropout', summary: 'Randomly hides values during training to reduce memorization.', help: 'Dropout randomly sets a fraction <code>p</code> of values to zero during training. It is automatically disabled during testing.', params: [{ key: 'p', label: 'p', value: 0.2, type: 'number', min: 0, max: 0.95, step: 0.05 }] },
  dropout2d: { name: 'nn.Dropout2d', signature: 'nn.Dropout2d(p)', category: 'dropout', imageOnly: true, summary: 'Randomly hides whole image channels during training.', help: 'Dropout2d removes complete feature maps instead of individual pixels, which is often more effective in convolutional networks.', params: [{ key: 'p', label: 'p', value: 0.2, type: 'number', min: 0, max: 0.95, step: 0.05 }] }
};

const tasks = {
  classification: {
    name: 'Numerical classification', icon: icons.numerical, color: '#ffc5d4', description: 'Pick a category from data, like a penguin’s species.', resultLabel: 'Accuracy', chartLabel: 'Accuracy',
    datasets: [
      { id: 'iris', name: 'Iris Flowers', description: 'Use the length and width of petals and sepals to identify one of three iris species.', inputs: 4, outputs: 3 },
      { id: 'penguins', name: 'Palmer Penguins', description: 'Use bill length, bill depth, flipper length and body mass to predict which of three species a penguin belongs to.', inputs: 4, outputs: 3 },
      { id: 'titanic', name: 'Titanic Survival', description: 'Use passenger details such as age, ticket class and fare to predict whether a passenger survived the Titanic sinking.', inputs: 7, outputs: 2 }
    ]
  },
  regression: {
    name: 'Numerical regression', icon: icons.regression, color: '#e0ceff', description: 'Predict a number, like the price of a house given information.', resultLabel: 'R² score', chartLabel: 'R² score',
    datasets: [
      { id: 'housing', name: 'California Housing', description: 'Use neighborhood information such as income, house age and average room count to estimate the median home value in dollars.', inputs: 8, outputs: 1 },
      { id: 'pizza', name: 'Pizza Prices', description: 'Use a pizza’s diameter, whether it has extra sauce or extra cheese, and which of five companies sells it to estimate its price in US dollars (converted from rupiah at about 16,000 to the dollar).', inputs: 8, outputs: 1 },
      { id: 'students', name: 'Student Performance', description: 'Use study time, previous scores, sleep and practice tests to estimate a student’s performance score out of 100.', inputs: 5, outputs: 1 }
    ]
  },
  image: {
    name: 'Image classification', icon: icons.image, color: '#bfeee1', description: 'Recognize what’s in a picture, like a handwritten digit.', resultLabel: 'Accuracy', chartLabel: 'Accuracy',
    datasets: [
      { id: 'mnist', name: 'MNIST Digits', description: 'Recognize digits from 0 to 9 in 28 × 28 grayscale images.', size: 28, inputs: 1, outputs: 10 },
      { id: 'catsdogs', name: 'Cats vs Dogs', description: 'Predict whether a 64 × 64 color photo shows a cat or a dog. Try Flatten followed by Linear with 12,288 inputs and 2 outputs.', size: 64, inputs: 3, outputs: 2 }
    ]
  },
  // The robot task needs rl.js. Without that file the other three tasks still work.
  ...(typeof NeuroRL !== 'undefined' && {rl: {
    name: 'Reinforcement learning', icon: NeuroRL.icon, color: '#ffe3a3', description: 'Teach a robot to find its way across a grid by trial and error.', resultLabel: 'Success rate', chartLabel: 'Success rate',
    datasets: NeuroRL.DATASETS
  }})
};


const state = {
  task: 'classification', stacks: [], history: [], training: false, hasResults: false, projectId: null,
  chart: { loss: [], metric: [] }, abort: null, run: null,
  mode: loadMode(), parameters: null, quietCheck: false   // Simple / Advanced
};

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const uid = () => `block-${Date.now()}-${Math.random().toString(16).slice(2)}`;
const escapeHTML = value => String(value).replace(/[&<>'"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[char]));
function paramValue(block, param) {
  const value = block[param.key] ?? param.value;
  if (param.type !== 'dimensions' || Array.isArray(value)) return value;
  // Older projects stored sizes as a single comma-separated string.
  const sizes = String(value).match(/-?\d+/g)?.map(Number);
  if (!sizes) return param.value;
  if (param.axes && sizes.length === 1) return [sizes[0], sizes[0]];
  return sizes;
}

// Ready-made models for the "View samples" buttons. Each one is small enough for Simple mode.
const SAMPLE_MODELS = {
  classification: {
    title: 'Sample: Iris classifier', dataset: 'iris',
    training: { learning_rate: .01, epochs: 40 },
    layers: [['linear', { in_features: 4, out_features: 16 }], ['relu'], ['linear', { in_features: 16, out_features: 3 }]]
  },
  regression: {
    title: 'Sample: House price predictor', dataset: 'housing',
    training: { learning_rate: .01, epochs: 30 },
    layers: [['linear', { in_features: 8, out_features: 16 }], ['relu'], ['linear', { in_features: 16, out_features: 1 }]]
  },
  image: {
    title: 'Sample: Digit reader', dataset: 'mnist',
    training: { learning_rate: .001, epochs: 5, batch_size: 64 },
    layers: [['conv2d', { in_channels: 1, out_channels: 4, kernel_size: 3 }], ['relu'], ['maxpool2d', { kernel_size: 2 }],
      ['flatten'], ['linear', { in_features: 676, out_features: 10 }]]
  },
  rl: {
    title: 'Sample: Gridworld robot', dataset: 'gridworld',
    training: { learning_rate: .02, epochs: 150, episodes: 30, discount: .97 },
    layers: [['linear', { in_features: 2, out_features: 32 }], ['relu'], ['linear', { in_features: 32, out_features: 32 }], ['relu'], ['linear', { in_features: 32, out_features: 4 }]]
  }
};

function sampleProject(taskKey) {
  const sample = SAMPLE_MODELS[taskKey];
  const control = { id: uid(), type: 'control', optimizer: 'Adam', ...sample.training, dataset: sample.dataset };
  const layers = sample.layers.map(([type, values]) => ({ id: uid(), type, ...Object.fromEntries(
    blockCatalog[type].params.map(param => [param.key, param.value])), ...values }));
  return {
    title: sample.title, mode: 'simple', view: { x: 0, y: 0 },
    training: { ...sample.training, optimizer: 'Adam' },
    stacks: [{ x: 64, y: 36, blocks: [{ id: uid(), type: 'train' }, control, ...layers] }]
  };
}

function startSample(taskKey) {
  animateWorkspaceOpening(taskKey);
  selectTask(taskKey, sampleProject(taskKey));
  setTimeout(() => showToast('Sample loaded. Press “Train model” to try it!'), 1800);
}

function renderTaskOptions() {
  paintPieces($('#taskOptions'), Object.entries(tasks).map(([key, task]) => `
    <div class="task-option" role="button" tabindex="0" data-task="${key}" style="--piece:${task.color}">
      ${outlineSVG('card')}
      <svg class="task-art" aria-hidden="true" viewBox="0 0 170 120">${taskArt[key]}</svg>
      <strong>${task.name}</strong>
      <span>${task.description}</span>
      <div class="task-actions">
        <button class="sample-button" type="button" data-sample="${key}">View samples</button>
        <svg class="arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14m-6-6 6 6-6 6"/></svg>
      </div>
    </div>`).join(''));
}

function showChooser(restoring = false) {
  if (!$('.app-shell').inert && state.projectId) {
    if (!account && restoring !== true) {
      $('#leaveDialog').showModal();
      return;
    }
    saveProject();
  }
  toggleLab(false);
  $('#blockLibrary').classList.remove('open');
  $('#helpPopover').classList.remove('active');
  $('.app-shell').inert = true;
  $('#taskModal').classList.add('active');
  if (state.community) {
    state.community = null;
    state.stacks = [];
    resetResults();
  }
  if (restoring !== true) visitPage('');
  if (typeof loadCommunity === 'function' && communityReady) {
    const all = location.hash === '#/community';
    $('#taskModal').classList.toggle('all-projects', all);
    $('#taskModal').setAttribute('aria-labelledby', all ? 'communityTitle' : 'taskModalTitle');
    $('#taskModal').scrollTop = 0;
    loadCommunity();
  }
  if (!account && state.projectId) {
    clearTimeout(saveProject.timer);
    saveProject.timer = null;
    state.abort?.abort();
    state.projectId = null;
    state.stacks = [];
    state.history = [];
    resetResults();
  }
}

function backFromWorkspace() {
  if (state.community && history.state?.previous === '#/community') return history.back();
  if (state.community || !account) return showChooser();
  goBack(() => {
    visitPage('', true);
    showChooser(true);
  });
}

function selectTask(taskKey, saved = null, community = null) {
  window.resetHelperChat?.();   // each project starts with a fresh helper chat (chat.js)
  // Every way into the workspace (task cards, samples, My projects, community projects, reloads)
  // plays the opening animation once, including Remix.
  if (!document.querySelector('.workspace-opening')) animateWorkspaceOpening(taskKey);
  state.community = community;
  state.creator = community && saved?.username;
  // Models train in the student's browser, so the server is not woken up here any more.
  // (If the browser can't train a model, Train contacts the server at that moment.)
  const task = tasks[taskKey];
  state.task = taskKey;
  state.mode = saved?.mode === 'advanced' ? 'advanced' : loadMode();
  syncModeToggle();
  state.datasetTarget = null;
  state.parameters = null;
  state.history = [];
  state.projectId = community ? null : saved?.id ?? uid();
  state.stacks = structuredClone(saved?.stacks ?? []);
  for (const block of modelLayers()) {
    for (const param of blockCatalog[block.type].params) {
      if (param.type === 'dimensions') block[param.key] = paramValue(block, param);
    }
  }
  state.view = saved?.view ?? { x: 0, y: 0 };
  $('#projectTitle').value = saved?.title ?? nextProjectName(taskKey);
  state.defaults = {
    dataset: null,
    learning_rate: saved?.training?.learning_rate ?? (taskKey === 'rl' ? .02 : .001),
    epochs: saved?.training?.epochs ?? (taskKey === 'rl' ? 150 : 20),
    ...(taskKey === 'image' && {batch_size: saved?.training?.batch_size ?? DEFAULT_BATCH_SIZE}),
    ...(taskKey === 'rl' && {episodes: saved?.training?.episodes ?? NeuroRL.DEFAULT_EPISODES, discount: saved?.training?.discount ?? NeuroRL.DEFAULT_DISCOUNT}),
    optimizer: saved?.training?.optimizer || 'Adam'
  };
  $('#chartMetric').value = 'loss';
  $('#taskModal').classList.remove('active');
  $('.app-shell').inert = false;
  $('#taskName').textContent = task.name;
  $('#taskIcon').innerHTML = task.icon;
  $('#primaryMetricLabel').textContent = task.resultLabel;
  $('#chartMetric').options[1].textContent = task.chartLabel;
  if (typeof NeuroRL !== 'undefined') NeuroRL.relabel(taskKey);
  $('#blockSearch').value = '';
  resetResults();
  updateSharing();
  renderCategories();
  renderLibrary();
  renderWorkspace(state.view);
  $('.panel-scroll').scrollTop = 0;
  visitPage(labRoute());
  saveProject();
}

function availableBlock(block) {
  return (state.task === 'image' || !(block.imageOnly || categoryMeta[block.category].imageOnly)) &&
    (!block.classificationOnly || state.task !== 'regression');
}

function categories() {
  const active = new Set(Object.values(blockCatalog).filter(availableBlock).map(block => block.category));
  if (tasks[state.task].datasets.length) active.add('datasets');
  return Object.keys(categoryMeta).filter(category => active.has(category));
}
const playIcon = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 2l7 4-7 4Z"/></svg>';

function renderCategories() {
  $('#categoryRail').innerHTML = categories().map(key => {
    const meta = categoryMeta[key];
    const label = key === 'datasets' && state.task === 'rl' ? 'Environments' : meta.label;
    return `<button class="category-button" type="button" data-category="${key}" title="${label}">
      <span class="category-dot" style="--dot:${meta.color}">${meta.icon}</span>
      <span>${label}</span>
    </button>`;
  }).join('');
}

function paletteLabel(key, block) {
  if (key === 'train') return `when <span class="train-chip">${playIcon} Train</span> clicked`;
  return block.signature;
}

function renderLibrary() {
  const query = $('#blockSearch').value.trim().toLowerCase();
  const groups = categories().map(category => {
    const meta = categoryMeta[category];
    if (category === 'datasets') {
      const groupName = state.task === 'rl' ? 'Environments' : 'Datasets';
      const datasets = tasks[state.task].datasets.filter(d =>
        `${meta.label} ${groupName} ${d.name}`.toLowerCase().includes(query));
      if (!datasets.length) return '';
      return `<section id="group-datasets"><h3>${groupName}</h3>
        ${datasets.map(d => datasetHTML(d, true)).join('')}</section>`;
    }
    const blocks = Object.entries(blockCatalog).filter(([, block]) =>
      block.category === category && availableBlock(block) &&
      `${block.name} ${block.signature} ${block.summary} ${meta.label}`.toLowerCase().includes(query));
    if (!blocks.length) return '';
    return `<section id="group-${category}" style="--piece:${meta.color}">
      <h3>${meta.label}</h3>
      ${blocks.map(([key, block]) => key === 'control' ? controlHTML(state.defaults) : `
        <div class="palette-block piece" data-block-type="${key}">
          ${outlineSVG(category === 'events' ? 'hat' : 'layer')}
          <button type="button" class="add-block" data-add-block="${key}" aria-label="Add ${block.name}">
            ${paletteLabel(key, block)}
          </button>
          <button class="help" type="button" data-palette-help="${key}" aria-label="Explain ${block.name}">?</button>
        </div>`).join('')}
      </section>`;
  });
  paintPieces($('#blockList'), groups.join('') || '<p>No matching blocks.</p>');
  $('#blockList').scrollTop = 0;
}

// Infer the input to the first Linear after Flatten for the common image stacks.
// Leave custom reshaping and shape validation to PyTorch.
function flattenedInputs(dataset, layers) {
  let size = dataset.size, channels = dataset.inputs;
  for (const layer of layers) {
    if (layer.type === 'flatten') return size > 0 ? channels * size * size : null;
    if (layer.type === 'conv2d') {
      channels = layer.out_channels;
      const advanced = state.mode === 'advanced';
      const stride = advanced ? layer.stride ?? 1 : 1, padding = advanced ? layer.padding ?? 0 : 0;
      size = Math.floor((size + 2 * padding - layer.kernel_size) / stride) + 1;
    } else if (['maxpool2d', 'avgpool2d'].includes(layer.type)) {
      const advanced = state.mode === 'advanced';
      const stride = (advanced && Number(layer.stride)) || layer.kernel_size;   // blank stride = kernel
      const padding = advanced ? Number(layer.padding) || 0 : 0;
      size = Math.floor((size + 2 * padding - layer.kernel_size) / stride) + 1;
    } else if (!['activation', 'normalization', 'dropout'].includes(blockCatalog[layer.type].category)
      && layer.type !== 'identity') return null;
  }
  return null;
}

function updateDatasetDetails(control, added = null) {
  const dataset = findDataset(control.dataset);
  if (!dataset) return;
  const { stack } = locateBlock(control.id);
  const layers = stack.blocks.filter(isLayer);
  const first = layers[0], last = layers.at(-1);
  if (state.task !== 'image') {
    if (first?.type === 'linear') first.in_features = dataset.inputs;
    if (last?.type === 'linear') last.out_features = dataset.outputs;
    return;
  }
  if (first?.type === 'conv2d' && (!added || (added.includes(first) && first.in_channels === 1))) {
    first.in_channels = dataset.inputs;
  }
  if (last?.type === 'linear' && (!added || (added.includes(last) && last.out_features === 16))) {
    last.out_features = dataset.outputs;
  }
  const linear = layers.find(layer => layer.type === 'linear');
  if (!linear) return;
  const inputs = flattenedInputs(dataset, layers);
  if (inputs && (linear.in_features === 4 || (!added && tasks.image.datasets.some(
    other => linear.in_features === flattenedInputs(other, layers))))) {
    linear.in_features = inputs;
  }
}

function modelBlockHTML(block, index, blocks) {
  const event = block.type === 'train';
  const menu = `<div class="layer-menu" hidden>
      ${!isLayer(block) ? '' : `<button type="button" data-move="-1" ${index && isLayer(blocks[index - 1]) ? '' : 'disabled'}>Move up</button>
      <button type="button" data-move="1" ${index === blocks.length - 1 ? 'disabled' : ''}>Move down</button>`}
      <button type="button" data-duplicate="${escapeHTML(block.id)}">Duplicate</button>
      <button type="button" data-remove="${escapeHTML(block.id)}">Delete</button>
    </div>`;
  if (block.type === 'control') return controlHTML(block, menu);
  if (event) return `<div class="piece event-block" tabindex="0" data-block-id="${escapeHTML(block.id)}" style="--piece:${categoryMeta.events.color}">
    ${outlineSVG('hat')}
    ${paletteLabel('train', blockCatalog.train)}
    <button class="help" type="button" data-block-help="train" aria-label="Explain the Train event">?</button>
    ${menu}
  </div>`;
  const item = blockCatalog[block.type];
  const parameters = item.params.filter(param => !param.advanced || state.mode === 'advanced').map(param => {
    const current = paramValue(block, param);
    if (param.type === 'dimensions') {
      const fields = current.map((value, i) => {
        const label = `${param.label} ${param.axes?.[i] ?? 'dimension ' + (i + 1)}`;
        return `<input type="number" required step="1" data-param="${param.key}" data-index="${i}"
          aria-label="${label}" title="${label}" value="${escapeHTML(value)}">`;
      });
      return `<span class="parameter dimensions" role="group" aria-label="${param.key}">${param.label}
        ${fields.join('<span aria-hidden="true">×</span>')}</span>`;
    }
    const input = param.type === 'select'
      ? `<select data-param="${param.key}">${param.options.map(option => `<option ${option === current ? 'selected' : ''}>${option}</option>`).join('')}</select>`
      : param.type === 'checkbox'
        ? `<input data-param="${param.key}" type="checkbox" ${current !== false ? 'checked' : ''}>`
        : `<input data-param="${param.key}" type="${param.type}" value="${escapeHTML(current)}" ${param.placeholder ? `placeholder="${param.placeholder}"` : ''} ${param.min !== undefined ? `min="${param.min}"` : ''} ${param.max !== undefined ? `max="${param.max}"` : ''} ${param.step !== undefined ? `step="${param.step}"` : ''}>`;
    if (param.key === 'kernel_size') {
      return `<span class="parameter dimensions square-kernel" title="One number sets both the height and width">
        <label class="parameter">kernel_size ${input}</label>
        <span aria-hidden="true">×</span>
        <input class="kernel-copy" type="number" disabled aria-label="Matching kernel width" value="${escapeHTML(current)}">
      </span>`;
    }
    return `<label class="parameter" title="${param.key}">${param.label} ${input}</label>`;
  }).join('');
  return `<div class="piece model-block" tabindex="0" data-block-id="${escapeHTML(block.id)}" style="--piece:${categoryMeta[item.category].color}">
    ${outlineSVG()}
    <div class="block-content">
      <strong>${item.name}${parameters ? '' : '()'}</strong>${parameters}
    </div>
    <button class="help" type="button" data-block-help="${block.type}" aria-label="Explain ${item.name}">?</button>
    ${menu}
  </div>`;
}

function toggleLab(open) {
  $('#trainingLab').classList.toggle('open', open);
  $('#labToggle').setAttribute('aria-expanded', String(open));
  if (open) $('#blockLibrary').classList.remove('open');
}

function modelJSON() {
  const settings = trainingSettings();
  const { dataset, learning_rate, epochs, optimizer, batch_size } = settings;
  const training = { learning_rate, epochs, optimizer };
  if (state.mode === 'advanced') Object.assign(training, optimizerExtras(settings));   // Simple mode keeps PyTorch's defaults
  if (state.task === 'image') training.batch_size = batch_size ?? DEFAULT_BATCH_SIZE;
  if (state.task === 'rl') {
    training.episodes = settings.episodes ?? NeuroRL.DEFAULT_EPISODES;
    if (dataset === 'traps') training.random_traps = !!settings.random_traps;
    if (state.mode === 'advanced') training.discount = settings.discount ?? NeuroRL.DEFAULT_DISCOUNT;
  }
  return {
    project: $('#projectTitle').value,
    task: state.task,
    mode: state.mode,
    dataset,
    model: modelLayers().map(block => {
      const catalog = blockCatalog[block.type];
      const params = {};
      catalog.params.forEach(param => {
        if (param.advanced && state.mode !== 'advanced') return;   // Simple mode ignores advanced settings
        params[param.key] = block[param.key] ?? param.value;
      });
      return { type: catalog.name.replace('nn.', ''), params };
    }),
    training
  };
}

function pythonValue(value) {
  if (Array.isArray(value)) return '(' + value.map(pythonValue).join(', ') + (value.length === 1 ? ',' : '') + ')';
  if (typeof value === 'boolean') return value ? 'True' : 'False';
  return JSON.stringify(value);
}

// Use the same parameters and Simple/Advanced filtering as the training request.
function pytorchCode() {
  const {model, task, training, dataset} = modelJSON();
  const lines = ['import torch', 'from torch import nn', ''];
  const issue = trainingIssue();
  if (issue) lines.push('# Preview only. ' + issue, '');
  lines.push('model = nn.Sequential(');
  if (!model.length) lines.push('    # Add a layer to see it here.');
  for (const {type, params} of model) {
    const args = Object.entries(params)
      .filter(([key, value]) => key !== 'stride' || value)
      .map(([key, value]) => key + '=' + pythonValue(value));
    lines.push('    nn.' + type + '(' + args.join(', ') + '),');
  }
  lines.push(')');
  if (!issue) {
    if (model.at(-1).type === 'Softmax') {
      lines.push('', task === 'rl' ? '# The policy gradient needs raw scores. Softmax is applied when choosing a move.'
        : '# CrossEntropyLoss needs raw scores. Save Softmax for predictions.',
        'model = model[:-1]');
    }
    if (task === 'rl') return [...lines, ...NeuroRL.pythonLines(modelJSON())].join('\n');
    lines.push('', '# ' + findDataset(dataset).name + ' — run from the NeuroLab repository',
      'import datasets', 'x, y, *_ = datasets.load(' + pythonValue(dataset) + ')',
      'data = torch.utils.data.TensorDataset(x, y)',
      'batches = torch.utils.data.DataLoader(data, batch_size=' + (training.batch_size ?? DEFAULT_BATCH_SIZE) + ', shuffle=True)',
      '', 'loss_fn = nn.' + (task === 'regression' ? 'MSELoss' : 'CrossEntropyLoss') + '()',
      'optimizer = torch.optim.' + training.optimizer + '(model.parameters(), lr=' + training.learning_rate +
        [['weight_decay', training.weight_decay], ['momentum', training.momentum], ['nesterov', training.nesterov]]
          .filter(([, value]) => value).map(([key, value]) => ', ' + key + '=' + pythonValue(value)).join('') + ')',
      '', '# When Train is clicked', 'model.train()', 'for round_number in range(' + training.epochs + '):',
      '    for inputs, targets in batches:', '        optimizer.zero_grad()', '        predictions = model(inputs)',
      '        loss = loss_fn(predictions, targets)', '        loss.backward()', '        optimizer.step()');
  }
  return lines.join('\n');
}

function refreshCode() {
  if (!$('#codePanel').hidden) $('#codeText').textContent = pytorchCode();
}

function bindCodeResize() {
  const handle = $('#codeResize'), panel = $('#codePanel'), workspace = panel.parentElement;
  let preferred = null, drag;
  function resize() {
    if (panel.hidden || !workspace.clientHeight) return;
    const available = workspace.clientHeight - $('.workspace-toolbar').offsetHeight;
    const max = Math.max(0, available - Math.min(130, available / 2));
    const min = Math.min(100, max);
    const height = Math.round(Math.max(min, Math.min(max, preferred ?? Math.min(workspace.clientHeight * .36, 340))));
    workspace.style.setProperty('--code-height', height + 'px');
    handle.setAttribute('aria-valuemin', min);
    handle.setAttribute('aria-valuemax', Math.round(max));
    handle.setAttribute('aria-valuenow', height);
    handle.setAttribute('aria-valuetext', height + ' pixels');
  }
  handle.addEventListener('pointerdown', event => {
    if (event.button !== 0 || drag) return;
    handle.setPointerCapture(event.pointerId);
    drag = {id: event.pointerId, y: event.clientY, height: panel.offsetHeight};
  });
  handle.addEventListener('pointermove', event => {
    if (drag?.id !== event.pointerId) return;
    preferred = drag.height + drag.y - event.clientY;
    resize();
  });
  handle.addEventListener('lostpointercapture', () => { drag = null; });
  handle.addEventListener('dblclick', () => { preferred = null; resize(); });
  handle.addEventListener('keydown', event => {
    const heights = {ArrowUp: panel.offsetHeight + 24, ArrowDown: panel.offsetHeight - 24,
      Home: 0, End: workspace.clientHeight, Enter: null};
    if (!Object.hasOwn(heights, event.key)) return;
    event.preventDefault();
    preferred = heights[event.key];
    resize();
  });
  const observer = new ResizeObserver(resize);
  observer.observe(workspace);
  observer.observe($('.workspace-toolbar'));
  observer.observe(panel);
}

function toggleCode(open) {
  $('#codeButton').setAttribute('aria-expanded', String(open));
  $('#codePanel').hidden = !open;
  refreshCode();
  sizeCanvas();
  if (!open) $('#codeButton').focus();
}

function showHelp(target, title, body) {
  const popover = $('#helpPopover');
  popover.innerHTML = `<strong>${title}</strong>${body}`;
  popover.classList.add('active');
  popover.scrollTop = 0;
  const rect = target.getBoundingClientRect();
  const maxLeft = window.innerWidth - popover.offsetWidth - 12;
  const left = Math.max(12, Math.min(rect.left - 110, maxLeft));
  const top = rect.bottom + 8 + popover.offsetHeight > window.innerHeight ? rect.top - popover.offsetHeight - 8 : rect.bottom + 8;
  popover.style.left = `${left}px`;
  popover.style.top = `${Math.max(12, top)}px`;
}

function showToast(message) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toast.classList.remove('show'), 1800);
}

function resetResults() {
  if (state.abort) state.abort.abort();   // stop any request still running
  state.abort = null;
  state.training = false;
  state.hasResults = false;
  state.run = null;
  if (typeof NeuroRL !== 'undefined') NeuroRL.forget();
  $('#testInputs').hidden = true;
  $('#testFields').replaceChildren();
  clearProbabilities();
  showSetupHint();
  state.chart = { loss: [], metric: [] };
  $('#chartPlaceholder').style.display = 'flex';
  $('#resultsChart').style.display = 'none';
  $('#primaryMetric').textContent = '—';
  $('#lossMetric').textContent = '—';
  $('#timeMetric').textContent = '—';
  $('#testButton').disabled = true;
  updateTrainButtons();
  $('#trainButton span').textContent = 'Train model';
  $('#runStatus').className = 'status-chip ready';
  $('#runStatus').innerHTML = '<span></span> Ready';
}


function drawChart(metricName, limit) {
  const data = state.chart[metricName].slice(0, limit || state.chart[metricName].length);
  if (!data.length) return;
  const svg = $('#resultsChart');
  const width = 360, height = 175, padX = 34, padY = 19;
  const max = metricName === 'metric' ? 1 : Math.max(.001, ...state.chart.loss) * 1.05;
  const min = metricName === 'metric' ? Math.min(0, ...data) : 0;
  const x = index => padX + index * ((width - padX - 13) / Math.max(1, trainingSettings().epochs - 1));
  const y = value => height - padY - ((value - min) / Math.max(.001, max - min)) * (height - padY * 2);
  const points = data.map((value, index) => `${x(index)},${y(value)}`).join(' ');
  const area = `${padX},${height - padY} ${points} ${x(data.length - 1)},${height - padY}`;
  const guideValues = [0, .5, 1];
  svg.innerHTML = `
    <defs><linearGradient id="chartFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4c6fff" stop-opacity=".28"/><stop offset="1" stop-color="#4c6fff" stop-opacity="0"/></linearGradient></defs>
    ${guideValues.map(value => {
    const gy = padY + value * (height - padY * 2);
    const tick = max - value * (max - min);
    const label = metricName === 'metric' && state.task !== 'regression' ? Math.round(tick * 100) + '%' : tick.toFixed(2);
    return `<line x1="${padX}" y1="${gy}" x2="${width - 12}" y2="${gy}" stroke="#e8ebf2" stroke-width="1"/><text x="5" y="${gy + 3}" fill="#8d96aa" font-size="8" stroke="none">${label}</text>`;
  }).join('')}
    <polygon points="${area}" fill="url(#chartFill)" stroke="none"/>
    <polyline points="${points}" fill="none" stroke="#4c6fff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="${x(data.length - 1)}" cy="${y(data[data.length - 1])}" r="4" fill="#fff" stroke="#4c6fff" stroke-width="2.5"/>
    <text x="${padX}" y="169" fill="#8d96aa" font-size="8" stroke="none">Round 1</text><text x="310" y="169" fill="#8d96aa" font-size="8" stroke="none">${trainingSettings().epochs}</text>`;
}


function closeBlockMenu() {
  const menu = $('.layer-menu:not([hidden])');
  if (menu) menu.hidden = true;
}

function openBlockMenu(block) {
  closeBlockMenu();
  const menu = $('.layer-menu', block);
  menu.hidden = false;
  menu.scrollIntoView({ block: 'nearest' });
  $('button:not(:disabled)', menu).focus({ preventScroll: true });
}

function animateWorkspaceOpening(taskKey) {
  const loader = document.createElement('div');
  loader.className = 'workspace-opening';
  loader.setAttribute('role', 'status');
  loader.innerHTML = `
    <svg viewBox="0 0 240 168" aria-hidden="true">
      <g transform="translate(52 38)">
        <g class="snap-piece" style="--offset:30px">
          <path fill="${categoryMeta.events.color}" d="${pieceOutline(112,34,'hat')}"/>
          <path d="M32 14v3m23-3v3m-16 1q4.5 6 9 0" stroke-width="3"/>
          <path d="M24 21h4m31 0h4" stroke="#ed9294" stroke-width="4"/>
        </g>
        <g transform="translate(0 32)">
          <path class="snap-piece" style="--offset:-40px;animation-delay:340ms"
            fill="${tasks[taskKey].color}" d="${pieceOutline(136,34,'layer')}"/>
        </g>
        <g transform="translate(0 64)">
          <path class="snap-piece" style="--offset:36px;animation-delay:680ms"
            fill="${taskKey === 'regression' ? categoryMeta.basic.color : categoryMeta.activation.color}"
            d="${pieceOutline(96,34,'layer')}"/>
        </g>
      </g>
      <g class="snap-stars" fill="#ffe887">
        <path d="M193 28q0 12 11 12-11 0-11 12 0-12-11-12 11 0 11-12Z"/>
        <path d="M30 80q0 9 8 9-8 0-8 9 0-9-8-9 8 0 8-9Z"/>
      </g>
    </svg>
    Opening workspace…`;
  document.body.append(loader);
  const cleanup = setTimeout(() => loader.remove(), 2100);
  loader.onanimationend = event => {
    if (event.target !== loader) return;
    clearTimeout(cleanup);
    loader.remove();
  };
}

function bindEvents() {
  $('#taskOptions').addEventListener('click', event => {
    const sample = event.target.closest('[data-sample]');
    if (sample) return startSample(sample.dataset.sample);
    const button = event.target.closest('[data-task]');
    if (!button) return;
    animateWorkspaceOpening(button.dataset.task);
    selectTask(button.dataset.task);
  });
  $('#taskOptions').addEventListener('keydown', event => {
    const card = event.target.closest('.task-option');
    if (card === event.target && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      card.click();
    }
  });
  bindProjectEvents();
  bindCommunity();
  $('#editorBack').onclick = backFromWorkspace;
  $('.app-shell .brand').addEventListener('click', event => { event.preventDefault(); showChooser(); });
  $('#categoryRail').addEventListener('click', event => {
    const button = event.target.closest('[data-category]');
    if (!button) return;
    toggleLab(false);
    $('#blockLibrary').classList.add('open');
    if ($('#blockSearch').value) {
      $('#blockSearch').value = '';
      renderLibrary();
    }
    $(`#group-${button.dataset.category}`).scrollIntoView({ block: 'start' });
  });
  $('#blockSearch').addEventListener('input', renderLibrary);
  function explainDataset(event) {
    const help = event.target.closest('[data-dataset-help]');
    if (!help) return;
    const dataset = findDataset(help.dataset.datasetHelp);
    const inputs = state.task === 'image' ? (dataset.inputs === 1 ? 'image channel' : 'image channels')
      : state.task === 'rl' ? 'inputs (the robot’s row and column)' : 'input features';
    const outputs = state.task === 'rl' ? '4 moves (up, down, left, right)'
      : dataset.outputs === 1 ? '1 output' : `${dataset.outputs} classes`;
    showHelp(help, dataset.name, `${dataset.description}
      <div class="dataset-details">${dataset.inputs} ${inputs} · ${outputs}</div>`);
  }
  $('#blockList').addEventListener('click', explainDataset);
  $('#networkColumn').addEventListener('click', explainDataset);
  $('#blockList').addEventListener('click', event => {
    const dataset = event.target.closest('.dataset-name');
    if (dataset) {
      const controls = state.stacks.flatMap(s => s.blocks).filter(b => b.type === 'control');
      const target = controls.find(b => b.id === state.datasetTarget)
        || controls.find(b => !b.dataset) || controls[0];
      if (!target) return showToast('Add a “Train model on” block from Control first.');
      placeDataset(dataset.closest('.dataset-block').dataset.datasetId, target);
      $('#blockLibrary').classList.remove('open');
      return;
    }
    const button = event.target.closest('[data-add-block]') ||
      (!event.target.closest('input, select, label, .help') && event.target.closest('.control-block')?.querySelector('[data-add-block]'));
    const helpButton = event.target.closest('[data-palette-help]');
    if (button) {
      $('#blockLibrary').classList.remove('open');
      addLooseBlock(createBlock(button.dataset.addBlock));
    }
    if (helpButton) { const block = blockCatalog[helpButton.dataset.paletteHelp]; showHelp(helpButton, block.name, block.help); }
  });
  bindCanvasDrag();
  $('#networkColumn').addEventListener('contextmenu', event => {
    const block = event.target.closest('[data-block-id]');
    if (!block || event.target.closest('input, select, button')) return;
    event.preventDefault();
    openBlockMenu(block);
  });
  $('#networkColumn').addEventListener('keydown', event => {
    const block = event.target;
    if (block.matches('.dataset-name') && ['Delete', 'Backspace'].includes(event.key)) {
      event.preventDefault();
      const { stack, index } = locateBlock(block.closest('[data-block-id]').dataset.blockId);
      placeDataset(null, null, stack.blocks[index]);
      return;
    }
    if (!block.matches('[data-block-id]')) return;
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      removeBlock(block.dataset.blockId);
    } else if (event.key === 'Enter' || (event.shiftKey && event.key === 'F10')) {
      event.preventDefault();
      openBlockMenu(block);
    }
  });
  $('#networkColumn').addEventListener('click', event => {
    const target = event.target;
    if (target.closest('.empty-slot, .dataset-name')) {
      state.datasetTarget = target.closest('.dataset-slot').dataset.controlId;
      $('[data-category="datasets"]').click();
      return;
    }
    if (!target.closest('button, input, select, label')) {
      const block = target.closest('[data-block-id]');
      block?.focus({ preventScroll: true });
      if (block && event.pointerType === 'touch') openBlockMenu(block);
    }
    const move = target.closest('[data-move]');
    if (move) {
      moveBlock(move.closest('[data-block-id]').dataset.blockId, Number(move.dataset.move));
    }
    const remove = event.target.closest('[data-remove]');
    const duplicate = event.target.closest('[data-duplicate]');
    const help = event.target.closest('[data-block-help]');
    if (remove) removeBlock(remove.dataset.remove);
    if (duplicate) duplicateBlock(duplicate.dataset.duplicate);
    if (help) { const block = blockCatalog[help.dataset.blockHelp]; showHelp(help, block.name, block.help); }
  });
  $('#networkColumn').addEventListener('input', event => {
    const kernel = event.target.closest('.square-kernel');
    if (kernel) kernel.querySelector('.kernel-copy').value = event.target.value;
  });
  $('#networkColumn').addEventListener('change', event => {
    const input = event.target.closest('[data-param]');
    if (!input) return;
    const host = event.target.closest('[data-block-id]');
    const block = modelLayers().find(item => item.id === host.dataset.blockId);
    if (!block) return;
    const { param, index } = input.dataset;
    if (index !== undefined && !input.checkValidity()) {
      input.reportValidity();
      input.value = block[param][index];
      return;
    }
    pushHistory();
    if (index !== undefined) {
      const sizes = [...block[param]];
      sizes[index] = input.valueAsNumber;
      block[param] = sizes;
    } else {
      block[param] = input.type === 'checkbox' ? input.checked
        : input.type === 'number' ? (input.value === '' && input.placeholder ? '' : Number(input.value))
          : input.value;
    }
    updateSummary();   // parameter count follows the edit
    saveProject();
  });
  $('#leaveDiscard').addEventListener('click', () => {
    // Throw away the guest draft and go back to the task chooser.
    $('#leaveDialog').close();
    clearTimeout(saveProject.timer);
    saveProject.timer = null;
    state.abort?.abort();
    if (typeof projects !== 'undefined') projects.delete(state.projectId);
    state.projectId = null;
    state.stacks = [];
    state.history = [];
    resetResults();
    visitPage('', true);
    showChooser(true);
  });
  bindTraining();
  $('#taskSwitcher').addEventListener('click', showChooser);
  $('#newProjectButton').addEventListener('click', showChooser);
  $('#labToggle').addEventListener('click', () => toggleLab(!$('#trainingLab').classList.contains('open')));
  $('#closeLab').addEventListener('click', () => toggleLab(false));
  bindCodeResize();
  $('#codeButton').addEventListener('click', () => toggleCode($('#codePanel').hidden));
  $('#closeCode').addEventListener('click', () => toggleCode(false));
  $('#undoButton').addEventListener('click', () => {
    const previous = state.history.pop(); if (!previous) return;
    state.stacks = previous.stacks;
    resetResults(); renderWorkspace(previous.view); saveProject();
  });
  const dialog = $('#clearDialog');
  $('#resetButton').addEventListener('click', () => dialog.showModal());
  $('#confirmClear').addEventListener('click', () => {
    state.stacks = [];
    state.history = [];
    resetResults();
    renderWorkspace({ x: 0, y: 0 });
    saveProject();
    showToast('Workspace cleared');
  });
  $('#trainButton').addEventListener('click', trainModel);
  $('#testButton').addEventListener('click', testModel);
  $('#chartMetric').addEventListener('change', event => { if (state.hasResults || state.training) drawChart(event.target.value); });
  document.addEventListener('click', event => {
    if (!event.target.closest('.help-popover, .help')) {
      $('#helpPopover').classList.remove('active');
    }
  });
  document.addEventListener('pointerdown', closeBlockMenuIfOutside);
  document.addEventListener('focusin', closeBlockMenuIfOutside);
  function closeBlockMenuIfOutside(event) {
    if (!event.target.closest('.layer-menu')) closeBlockMenu();
  }
  $('#mobileLibraryButton').addEventListener('click', () => {
    toggleLab(false);
    $('#blockLibrary').classList.toggle('open');
  });
  $('#closeLibraryButton').addEventListener('click', () => $('#blockLibrary').classList.remove('open'));
  document.addEventListener('keydown', event => {
    if ($('dialog[open]') || !$('#accountPage').hidden || !$('#settingsPage').hidden) return;
    if (event.key === 'Escape') {
      toggleLab(false);
      $('.layer-menu:not([hidden])')?.parentElement.focus();
      $('#helpPopover').classList.remove('active');
      $('#blockLibrary').classList.remove('open');
    }
    if ($('.app-shell').inert) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z' && !event.target.matches('input')) { event.preventDefault(); $('#undoButton').click(); }
  });
}

async function init() {
  if (location.search.startsWith('?account=')) {
    $('.app-shell').hidden = $('#taskModal').hidden = true;
    return initAccountAction();
  }
  if (location.search === '?parent=1') {
    $('.app-shell').hidden = $('#taskModal').hidden = true;
    return initPermissionPage();
  }
  renderTaskOptions();
  initProfileMenus();
  bindEvents();
  showChooser(true);
  await initAccounts();
}

init();

(() => {
  const menu = document.getElementById('mobileProjectMenu');
  if (!menu) return;   // this page has no phone menu
  const content = menu.querySelector('.mobile-menu-content');
  const modes = menu.querySelector('.mobile-mode-row');
  const phone = matchMedia('(max-width: 720px)');
  const controls = [
    ['#modeToggle', modes], ['#modeHelp', modes], ['#newProjectButton', content],
    ['#resetButton', content], ['.topbar .account-actions', content]
  ].map(([selector, target]) => {
    const element = document.querySelector(selector);
    const home = document.createComment('desktop control');
    element.before(home);
    return {element, home, target};
  });
  function arrange() {
    menu.open = false;
    for (const {element, home, target} of controls) {
      if (phone.matches) target.append(element);
      else home.after(element);
    }
  }
  arrange();
  phone.addEventListener('change', arrange);
  document.addEventListener('pointerdown', event => {
    if (!menu.contains(event.target)) menu.open = false;
  });
  menu.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      menu.open = false;
      menu.querySelector('summary').focus();
    }
  });
  menu.addEventListener('click', event => {
    if (event.target.closest('#newProjectButton, #resetButton, a, .profile-menu button')) menu.open = false;
  });
})();