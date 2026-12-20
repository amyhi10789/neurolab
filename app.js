/* NeuroLab prototype — dependency-free so it can run from any static server. */

const icons = {
  events: '<svg viewBox="0 0 24 24"><path d="M14 2 4 14h7l-1 8 10-13h-7z"/></svg>',
  numerical: '<svg viewBox="0 0 24 24"><path d="M5 18V9M12 18V5M19 18v-7"/><path d="M3 18h18"/></svg>',
  regression: '<svg viewBox="0 0 24 24"><path d="M4 18 9 13l4 2 7-9"/><path d="M4 5v13h16"/></svg>',
  image: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8" cy="9" r="1.5"/><path d="m5 17 4-4 3 3 3-4 4 5"/></svg>',
  basic: '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="5" rx="1"/><rect x="4" y="15" width="16" height="5" rx="1"/><path d="M12 9v6"/></svg>',
  convolution: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="8" height="8" rx="1"/><rect x="13" y="13" width="8" height="8" rx="1"/><path d="m11 7 6 6M17 9v4h-4"/></svg>',
  activation: '<svg viewBox="0 0 24 24"><path d="M3 17h7l4-10h7"/><circle cx="14" cy="7" r="1.5"/></svg>',
  pooling: '<svg viewBox="0 0 24 24"><path d="m4 5 8-3 8 3-8 3-8-3Z"/><path d="m4 10 8 3 8-3M4 15l8 3 8-3M4 5v10M20 5v10"/></svg>',
  normalization: '<svg viewBox="0 0 24 24"><path d="M4 7h10M18 7h2M4 12h3M11 12h9M4 17h8M16 17h4"/><circle cx="16" cy="7" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="14" cy="17" r="2"/></svg>'
};

const categoryMeta = {
  events: { label: 'Events', color: '#ffe887', icon: icons.events },
  basic: { label: 'Basic layers', color: '#ffbccc', icon: icons.basic },
  convolution: { label: 'Convolution', color: '#ffc6a3', icon: icons.convolution },
  activation: { label: 'Activations', color: '#dac3ff', icon: icons.activation },
  pooling: { label: 'Pooling', color: '#bcdcff', icon: icons.pooling },
  normalization: { label: 'Norm + dropout', color: '#aee8d9', icon: icons.normalization }
};

const blockCatalog = {
  train: { name: 'when Train clicked', signature: 'when Train clicked', category: 'events', summary: 'Starts simulated training.', help: 'Drag a layer close to the bottom tab until it lights up, then release to connect it. You can experiment with multiple events. To simulate training, connect your layers in one stack with a single Train event.' },
  linear: { name: 'nn.Linear', signature: 'nn.Linear(in, out)', category: 'basic', summary: 'Connects every input feature to every output feature.', help: 'A fully connected layer. <code>in_features</code> is the number of values coming in; <code>out_features</code> is how many learned values it produces.', params: [{ key: 'in_features', label: 'in', value: 4, type: 'number', min: 1 }, { key: 'out_features', label: 'out', value: 16, type: 'number', min: 1 }] },
  identity: { name: 'nn.Identity', signature: 'nn.Identity()', category: 'basic', summary: 'Passes data through without changing it.', help: 'An Identity layer returns its input unchanged. It is useful as a placeholder while you experiment with different model shapes.', params: [] },
  flatten: { name: 'nn.Flatten', signature: 'nn.Flatten()', category: 'basic', imageOnly: true, summary: 'Turns image grids into one long list.', help: 'Flatten keeps the batch dimension and combines the other dimensions into a single feature vector, often before a Linear layer.', params: [] },
  unflatten: { name: 'nn.Unflatten', signature: 'nn.Unflatten(dim, size)', category: 'basic', imageOnly: true, summary: 'Reshapes a feature list back into a grid.', help: 'Unflatten expands one dimension into a shape you provide. It is useful when moving from Linear layers back to image-like data.', params: [{ key: 'dim', label: 'dim', value: 1, type: 'number' }, { key: 'unflattened_size', label: 'size', value: '16, 4, 4', type: 'text' }] },
  conv2d: { name: 'nn.Conv2d', signature: 'nn.Conv2d(in, out, kernel)', category: 'convolution', summary: 'Scans images to learn visual patterns.', help: 'A 2D convolution learns small filters that slide over an image. <code>in_channels</code> is usually 1 for grayscale or 3 for RGB.', params: [{ key: 'in_channels', label: 'in', value: 1, type: 'number', min: 1 }, { key: 'out_channels', label: 'out', value: 16, type: 'number', min: 1 }, { key: 'kernel_size', label: 'kernel', value: 3, type: 'number', min: 1 }] },
  convtranspose2d: { name: 'nn.ConvTranspose2d', signature: 'nn.ConvTranspose2d(in, out, kernel)', category: 'convolution', summary: 'Learns to grow a smaller grid into a larger one.', help: 'A transposed convolution increases spatial size with learned filters. It is common in image generators and decoders.', params: [{ key: 'in_channels', label: 'in', value: 16, type: 'number', min: 1 }, { key: 'out_channels', label: 'out', value: 8, type: 'number', min: 1 }, { key: 'kernel_size', label: 'kernel', value: 3, type: 'number', min: 1 }] },
  relu: { name: 'nn.ReLU', signature: 'nn.ReLU()', category: 'activation', summary: 'Keeps positive values and changes negatives to zero.', help: 'ReLU adds non-linearity by computing <code>max(0, x)</code>. It is fast and is a strong default between learned layers.', params: [] },
  leakyrelu: { name: 'nn.LeakyReLU', signature: 'nn.LeakyReLU(slope)', category: 'activation', summary: 'Like ReLU, but lets a small negative signal through.', help: 'Leaky ReLU uses a small slope for negative values, which can keep neurons learning when ordinary ReLU would output zero.', params: [{ key: 'negative_slope', label: 'slope', value: 0.01, type: 'number', min: 0, step: 0.01 }] },
  sigmoid: { name: 'nn.Sigmoid', signature: 'nn.Sigmoid()', category: 'activation', summary: 'Squashes each value between 0 and 1.', help: 'Sigmoid maps numbers to the 0–1 range. It is often used for a binary probability at the output of a classifier.', params: [] },
  tanh: { name: 'nn.Tanh', signature: 'nn.Tanh()', category: 'activation', summary: 'Squashes each value between −1 and 1.', help: 'Tanh is a smooth activation centered around zero. Its outputs are always between −1 and 1.', params: [] },
  softmax: { name: 'nn.Softmax', signature: 'nn.Softmax(dim)', category: 'activation', classificationOnly: true, summary: 'Turns class scores into probabilities that add to 1.', help: 'Softmax converts a list of class scores into probabilities. <code>dim</code> tells PyTorch which dimension contains the classes.', params: [{ key: 'dim', label: 'dim', value: 1, type: 'number' }] },
  gelu: { name: 'nn.GELU', signature: 'nn.GELU(approximate)', category: 'activation', summary: 'A smooth activation popular in modern networks.', help: 'GELU smoothly gates values based on their size. The optional approximation can trade a little precision for speed.', params: [{ key: 'approximate', label: 'approx', value: 'none', type: 'select', options: ['none', 'tanh'] }] },
  elu: { name: 'nn.ELU', signature: 'nn.ELU(alpha)', category: 'activation', summary: 'Smoothly preserves a small negative signal.', help: 'ELU keeps positive values unchanged and smoothly curves negative values. <code>alpha</code> controls the negative saturation.', params: [{ key: 'alpha', label: 'alpha', value: 1, type: 'number', step: 0.1 }] },
  maxpool2d: { name: 'nn.MaxPool2d', signature: 'nn.MaxPool2d(kernel)', category: 'pooling', summary: 'Shrinks an image by keeping each region’s largest value.', help: 'Max pooling reduces width and height while keeping the strongest feature in each window. This makes models smaller and more tolerant of shifts.', params: [{ key: 'kernel_size', label: 'kernel', value: 2, type: 'number', min: 1 }] },
  avgpool2d: { name: 'nn.AvgPool2d', signature: 'nn.AvgPool2d(kernel)', category: 'pooling', summary: 'Shrinks an image by averaging small regions.', help: 'Average pooling replaces each small image region with its mean, reducing spatial size more gently than max pooling.', params: [{ key: 'kernel_size', label: 'kernel', value: 2, type: 'number', min: 1 }] },
  adaptiveavgpool2d: { name: 'nn.AdaptiveAvgPool2d', signature: 'nn.AdaptiveAvgPool2d(size)', category: 'pooling', summary: 'Averages an image into an exact output size.', help: 'Adaptive average pooling chooses its windows automatically so the result always has the output size you request.', params: [{ key: 'output_size', label: 'size', value: '1, 1', type: 'text' }] },
  batchnorm1d: { name: 'nn.BatchNorm1d', signature: 'nn.BatchNorm1d(features)', category: 'normalization', summary: 'Stabilizes batches of feature vectors.', help: 'BatchNorm1d normalizes each feature using statistics from the current mini-batch. <code>num_features</code> should match the feature count.', params: [{ key: 'num_features', label: 'features', value: 16, type: 'number', min: 1 }] },
  batchnorm2d: { name: 'nn.BatchNorm2d', signature: 'nn.BatchNorm2d(features)', category: 'normalization', imageOnly: true, summary: 'Stabilizes batches of image feature maps.', help: 'BatchNorm2d normalizes each image channel using mini-batch statistics. <code>num_features</code> should equal the number of channels.', params: [{ key: 'num_features', label: 'features', value: 16, type: 'number', min: 1 }] },
  layernorm: { name: 'nn.LayerNorm', signature: 'nn.LayerNorm(shape)', category: 'normalization', summary: 'Normalizes features within each example.', help: 'LayerNorm normalizes each example independently across the shape you provide. It also works well with small batches.', params: [{ key: 'normalized_shape', label: 'shape', value: 16, type: 'number', min: 1 }] },
  dropout: { name: 'nn.Dropout', signature: 'nn.Dropout(p)', category: 'normalization', summary: 'Randomly hides values during training to reduce memorization.', help: 'Dropout randomly sets a fraction <code>p</code> of values to zero during training. It is automatically disabled during testing.', params: [{ key: 'p', label: 'p', value: 0.2, type: 'number', min: 0, max: 0.95, step: 0.05 }] },
  dropout2d: { name: 'nn.Dropout2d', signature: 'nn.Dropout2d(p)', category: 'normalization', imageOnly: true, summary: 'Randomly hides whole image channels during training.', help: 'Dropout2d removes complete feature maps instead of individual pixels, which is often more effective in convolutional networks.', params: [{ key: 'p', label: 'p', value: 0.2, type: 'number', min: 0, max: 0.95, step: 0.05 }] }
};

const tasks = {
  classification: {
    name: 'Numerical classification', icon: icons.numerical, color: '#ffc5d4', description: 'Pick a category from data, like a penguin’s species.', resultLabel: 'Accuracy', chartLabel: 'Accuracy', categories: ['basic', 'activation', 'normalization'],
    datasets: [
      { id: 'penguins', name: 'Palmer Penguins', description: '3 species · 4 numerical features', inputs: 4, outputs: 3 },
      { id: 'cancer', name: 'Breast Cancer Wisconsin', description: '2 classes · 30 numerical features · 569 samples', inputs: 30, outputs: 2 },
      { id: 'titanic', name: 'Titanic Survival', description: '2 classes · mixed passenger features · preprocessed', inputs: 8, outputs: 2 }
    ]
  },
  regression: {
    name: 'Numerical regression', icon: icons.regression, color: '#e0ceff', description: 'Predict a number, like the price of a house.', resultLabel: 'R² score', chartLabel: 'R² score', categories: ['basic', 'activation', 'normalization'],
    datasets: [
      { id: 'housing', name: 'California Housing', description: '8 features · predict median house value', inputs: 8, outputs: 1 },
      { id: 'wine', name: 'Red Wine Quality', description: '11 features · predict a quality score', inputs: 11, outputs: 1 },
      { id: 'students', name: 'Student Performance', description: '5 features · predict a final performance index', inputs: 5, outputs: 1 }
    ]
  },
  image: {
    name: 'Image classification', icon: icons.image, color: '#bfeee1', description: 'Recognize what’s in a picture, like a handwritten digit.', resultLabel: 'Accuracy', chartLabel: 'Accuracy', categories: ['basic', 'convolution', 'activation', 'pooling', 'normalization'],
    datasets: [
      { id: 'mnist', name: 'MNIST Digits', description: '10 classes · 28×28 grayscale images', inputs: 1, outputs: 10 },
      { id: 'cifar10', name: 'CIFAR-10', description: '10 classes · 32×32 RGB images', inputs: 3, outputs: 10 }
    ]
  }
};

const genericHelp = {
  dataset: { title: 'What is a dataset?', body: 'A dataset is the collection of examples the model learns from. NeuroLab prepares its columns or images, then splits it into training and testing groups.' },
  learningRate: { title: 'Learning rate', body: 'This controls the size of each learning step. Too large can overshoot a good solution; too small can make learning slow. <code>0.001</code> is a good Adam default.' },
  epochs: { title: 'Epochs', body: 'One epoch is one complete pass through the training examples. More epochs give the model more chances to learn, but too many can lead to memorization.' },
  optimizer: { title: 'Optimizer', body: 'The optimizer is the rule used to update learned weights. Adam is a strong general default; SGD is simpler and often needs more tuning.' }
};

const state = {
  task: 'classification', stacks: [], history: [], training: false, hasResults: false, hasDraft: false,
  chart: { loss: [], metric: [] }, trainingTimer: null
};

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const uid = () => `block-${Date.now()}-${Math.random().toString(16).slice(2)}`;
const escapeHTML = value => String(value).replace(/[&<>'"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[char]));
const paramValue = (block, param) => block[param.key] ?? param.value;

function renderTaskOptions() {
  paintPieces($('#taskOptions'), Object.entries(tasks).map(([key, task]) => `
    <button class="task-option" type="button" data-task="${key}" style="--piece:${task.color}">
      ${outlineSVG('card')}
      <svg class="task-art" aria-hidden="true" viewBox="0 0 170 120">${taskArt[key]}</svg>
      <strong>${task.name}</strong>
      <span>${task.description}</span>
      <svg class="arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14m-6-6 6 6-6 6"/></svg>
    </button>`).join(''));
}

function showChooser() {
  if ($('#datasetSelect').value) state.view = canvasView();
  toggleLab(false);
  $('#blockLibrary').classList.remove('open');
  $('#helpPopover').classList.remove('active');
  $('.app-shell').inert = true;
  $('#taskModal').classList.add('active');
  $('#resumeProject').hidden = !state.hasDraft;
  $('#resumeProject').textContent = `Continue ${$('#projectTitle').value || 'project'} · ${tasks[state.task].name} →`;
}

function selectTask(taskKey, newProject = true) {
  const task = tasks[taskKey];
  state.task = taskKey;
  state.history = [];
  if (newProject) {
    state.stacks = [];
    state.view = {x: 0, y: 0};
  }
  $('#taskModal').classList.remove('active');
  $('.app-shell').inert = false;
  $('#taskName').textContent = task.name;
  $('#taskIcon').innerHTML = task.icon;
  $('#primaryMetricLabel').textContent = task.resultLabel;
  $('#chartMetric').options[1].textContent = task.chartLabel;
  $('#blockSearch').value = '';
  resetResults();
  renderCategories();
  renderLibrary();
  renderDatasets(newProject ? null : state.dataset);
  renderWorkspace(state.view);
  $('.panel-scroll').scrollTop = 0;
  saveProject();
}

const categories = () => ['events', ...tasks[state.task].categories];
const playIcon = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 2l7 4-7 4Z"/></svg>';

function renderCategories() {
  $('#categoryRail').innerHTML = categories().map(key => {
    const meta = categoryMeta[key];
    return `<button class="category-button" type="button" data-category="${key}" title="${meta.label}">
      <span class="category-dot" style="--dot:${meta.color}">${meta.icon}</span>
      <span>${meta.label}</span>
    </button>`;
  }).join('');
}

function paletteLabel(key, block) {
  if (key === 'train') return `when <span class="train-chip">${playIcon} Train</span> clicked`;
  if (key === 'linear') return 'nn.Linear &nbsp;in <i></i> out <i></i>';
  return block.signature;
}

function renderLibrary() {
  const query = $('#blockSearch').value.trim().toLowerCase();
  const groups = categories().map(category => {
    const meta = categoryMeta[category];
    const blocks = Object.entries(blockCatalog).filter(([, block]) =>
      block.category === category && (!block.imageOnly || state.task === 'image') &&
      (!block.classificationOnly || state.task !== 'regression') &&
      `${block.signature} ${block.summary} ${meta.label}`.toLowerCase().includes(query));
    if (!blocks.length) return '';
    return `<section id="group-${category}" style="--piece:${meta.color}">
      <h3>${meta.label}</h3>
      ${blocks.map(([key, block]) => `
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

function renderDatasets(savedId) {
  const task = tasks[state.task];
  $('#datasetSelect').innerHTML = task.datasets.map(dataset => `<option value="${dataset.id}">${dataset.name}</option>`).join('');
  if (savedId) $('#datasetSelect').value = savedId;
  updateDatasetDetails(false);
}

function updateDatasetDetails(sync = true) {
  const task = tasks[state.task];
  const dataset = task.datasets.find(item => item.id === $('#datasetSelect').value) || task.datasets[0];
  state.dataset = dataset.id;
  $('#datasetDescription').textContent = dataset.description;
  if (!sync) return;
  const layers = modelLayers();
  const first = layers[0], last = layers.at(-1);
  if (first?.type === 'linear') first.in_features = dataset.inputs;
  if (first?.type === 'conv2d') first.in_channels = dataset.inputs;
  if (last?.type === 'linear') {
    last.out_features = dataset.outputs;
    if (state.task === 'image' && [2704, 3600].includes(last.in_features)) {
      last.in_features = dataset.id === 'mnist' ? 2704 : 3600;
    }
  }
  resetResults();
  renderWorkspace();
  saveProject();
}

function modelBlockHTML(block, index, blocks) {
  const event = block.type === 'train';
  const menu = `<div class="layer-menu" hidden>
      ${event ? '' : `<button type="button" data-move="-1" ${index && blocks[index - 1].type !== 'train' ? '' : 'disabled'}>Move up</button>
      <button type="button" data-move="1" ${index === blocks.length - 1 ? 'disabled' : ''}>Move down</button>`}
      <button type="button" data-duplicate="${block.id}">Duplicate</button>
      <button type="button" data-remove="${block.id}">Delete</button>
    </div>`;
  if (event) return `<div class="piece event-block" tabindex="0" data-block-id="${block.id}" style="--piece:${categoryMeta.events.color}">
    ${outlineSVG('hat')}
    when <button type="button" class="train-chip" ${blocks.length > 1 ? '' : 'disabled'}>${playIcon} Train</button> clicked
    <button class="help" type="button" data-block-help="train" aria-label="Explain the Train event">?</button>
    ${menu}
  </div>`;
  const item = blockCatalog[block.type];
  const parameters = item.params.map(param => {
    const current = paramValue(block, param);
    const input = param.type === 'select'
      ? `<select data-param="${param.key}">${param.options.map(option => `<option ${option === current ? 'selected' : ''}>${option}</option>`).join('')}</select>`
      : `<input data-param="${param.key}" type="${param.type}" value="${escapeHTML(current)}" ${param.min !== undefined ? `min="${param.min}"` : ''} ${param.max !== undefined ? `max="${param.max}"` : ''} ${param.step !== undefined ? `step="${param.step}"` : ''}>`;
    return `<label class="parameter" title="${param.key}">${param.label} ${input}</label>`;
  }).join('');
  return `<div class="piece model-block" tabindex="0" data-block-id="${block.id}" style="--piece:${categoryMeta[item.category].color}">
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
  const dataset = tasks[state.task].datasets.find(item => item.id === $('#datasetSelect').value) || tasks[state.task].datasets[0];
  return {
    project: $('#projectTitle').value,
    task: state.task,
    dataset: dataset.id,
    model: modelLayers().map(block => {
      const catalog = blockCatalog[block.type];
      const params = {};
      catalog.params.forEach(param => { params[param.key] = block[param.key] ?? param.value; });
      return { type: catalog.name.replace('nn.', ''), params };
    }),
    training: { learning_rate: Number($('#learningRate').value), epochs: Number($('#epochs').value), optimizer: $('#optimizer').value }
  };
}

function showHelp(target, title, body) {
  const popover = $('#helpPopover');
  popover.innerHTML = `<strong>${title}</strong>${body}`;
  popover.classList.add('active');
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
  if (state.trainingTimer) clearInterval(state.trainingTimer);
  state.trainingTimer = null;
  state.training = false;
  state.hasResults = false;
  state.chart = { loss: [], metric: [] };
  $('#chartPlaceholder').style.display = 'flex';
  $('#resultsChart').style.display = 'none';
  $('#primaryMetric').textContent = '—';
  $('#lossMetric').textContent = '—';
  $('#timeMetric').textContent = '—';
  $('#testButton').disabled = true;
  $('#trainButton').disabled = !state.stacks.length;
  $('#trainButton span').textContent = 'Train model';
  $('#runStatus').className = 'status-chip ready';
  $('#runStatus').innerHTML = '<span></span> Ready';
}

function trainModel() {
  if (state.training || !state.stacks.length) return;
  if (state.stacks.filter(s => s.blocks[0].type === 'train').length > 1) {
    return showToast('Multiple Train events found. Keep one event to run this model.');
  }
  if (state.stacks.length > 1) return showToast('Join the loose blocks into one stack before training.');
  if (!modelLayers().length) return showToast('Snap a layer under the Train event first.');
  state.training = true;
  state.hasResults = false;
  const epochs = Math.max(1, Math.min(500, Number($('#epochs').value) || 20));
  const points = Math.min(30, epochs);
  state.chart.loss = Array.from({ length: points }, (_, index) => Math.max(.035, 1.35 * Math.exp(-index / (points / 4.2)) + (Math.random() - .5) * .06));
  const regression = state.task === 'regression';
  state.chart.metric = Array.from({ length: points }, (_, index) => {
    const ceiling = regression ? .88 : .96;
    const floor = regression ? .05 : .42;
    return Math.min(ceiling, floor + (ceiling - floor) * (1 - Math.exp(-index / (points / 4))) + (Math.random() - .5) * .025);
  });
  $('#trainButton').disabled = true;
  $('#trainButton span').textContent = 'Training…';
  $('#runStatus').className = 'status-chip training';
  $('#runStatus').innerHTML = '<span></span> Training';
  $('#chartPlaceholder').style.display = 'none';
  $('#resultsChart').style.display = 'block';
  $('.results-section').scrollIntoView({block: 'nearest'});
  let visible = 2;
  const started = performance.now();
  state.trainingTimer = setInterval(() => {
    drawChart($('#chartMetric').value, visible);
    const metric = state.chart.metric[Math.min(visible - 1, points - 1)];
    const loss = state.chart.loss[Math.min(visible - 1, points - 1)];
    $('#primaryMetric').textContent = regression ? metric.toFixed(2) : `${Math.round(metric * 100)}%`;
    $('#lossMetric').textContent = loss.toFixed(3);
    visible += 2;
    if (visible > points + 1) {
      clearInterval(state.trainingTimer);
      state.trainingTimer = null;
      state.training = false;
      state.hasResults = true;
      const elapsed = ((performance.now() - started) / 1000 + .7).toFixed(1);
      $('#timeMetric').textContent = `${elapsed}s`;
      $('#trainButton').disabled = false;
      $('#trainButton span').textContent = 'Train again';
      $('#testButton').disabled = false;
      $('#runStatus').className = 'status-chip done';
      $('#runStatus').innerHTML = '<span></span> Trained';
      drawChart($('#chartMetric').value);
      showToast('Training complete — nice work!');
    }
  }, 120);
}

function drawChart(metricName, limit) {
  const data = state.chart[metricName].slice(0, limit || state.chart[metricName].length);
  if (!data.length) return;
  const svg = $('#resultsChart');
  const width = 360, height = 175, padX = 34, padY = 19;
  const max = metricName === 'metric' ? 1 : Math.max(...state.chart.loss) * 1.05;
  const min = metricName === 'metric' ? 0 : 0;
  const x = index => padX + index * ((width - padX - 13) / Math.max(1, state.chart[metricName].length - 1));
  const y = value => height - padY - ((value - min) / Math.max(.001, max - min)) * (height - padY * 2);
  const points = data.map((value, index) => `${x(index)},${y(value)}`).join(' ');
  const area = `${padX},${height - padY} ${points} ${x(data.length - 1)},${height - padY}`;
  const guideValues = [0, .5, 1];
  svg.innerHTML = `
    <defs><linearGradient id="chartFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4c6fff" stop-opacity=".28"/><stop offset="1" stop-color="#4c6fff" stop-opacity="0"/></linearGradient></defs>
    ${guideValues.map(value => { const gy = padY + value * (height - padY * 2); return `<line x1="${padX}" y1="${gy}" x2="${width - 12}" y2="${gy}" stroke="#e8ebf2" stroke-width="1"/><text x="5" y="${gy + 3}" fill="#8d96aa" font-size="8" stroke="none">${metricName === 'metric' ? Math.round((1 - value) * 100) + '%' : (max * (1 - value)).toFixed(1)}</text>`; }).join('')}
    <polygon points="${area}" fill="url(#chartFill)" stroke="none"/>
    <polyline points="${points}" fill="none" stroke="#4c6fff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="${x(data.length - 1)}" cy="${y(data[data.length - 1])}" r="4" fill="#fff" stroke="#4c6fff" stroke-width="2.5"/>
    <text x="${padX}" y="169" fill="#8d96aa" font-size="8" stroke="none">epoch 1</text><text x="310" y="169" fill="#8d96aa" font-size="8" stroke="none">${$('#epochs').value}</text>`;
}

function testModel() {
  if (!state.hasResults) return;
  const value = state.chart.metric.at(-1);
  showToast(state.task === 'regression' ? `Test R²: ${Math.max(0, value - .03).toFixed(2)}` : `Test accuracy: ${Math.round((value - .015) * 100)}%`);
}

function saveProject() {
  if (!$('#datasetSelect').value) return;
  const project = { ...modelJSON(), stacks: state.stacks, view: canvasView(), title: $('#projectTitle').value };
  state.hasDraft = true;
  try {
    localStorage.setItem('neurolab-project', JSON.stringify(project));
  } catch {
    $('#savedState').textContent = 'Session only';
    return;
  }
  $('#savedState').innerHTML = '<span></span> Saved locally';
}

function loadProject() {
  try {
    const saved = JSON.parse(localStorage.getItem('neurolab-project'));
    if (!saved || !tasks[saved.task]) return false;
    state.task = saved.task;
    state.view = saved.view || {x: 0, y: 0};
    if (Array.isArray(saved.stacks)) state.stacks = saved.stacks;
    else if (Array.isArray(saved.blocks)) {
      // Restore the original single-stack project format.
      if (saved.trainEvent !== false) saved.blocks.unshift(createBlock('train'));
      state.stacks = saved.blocks.length ? [{x: 36, y: 60, blocks: saved.blocks}] : [];
    } else return false;
    $('#projectTitle').value = saved.title || saved.project || 'Untitled network';
    $('#learningRate').value = saved.training?.learning_rate ?? .001;
    $('#epochs').value = saved.training?.epochs ?? 20;
    $('#optimizer').value = saved.training?.optimizer || 'Adam';
    state.dataset = saved.dataset;
    state.hasDraft = true;
    return true;
  } catch { return false; }
}

function closeBlockMenu() {
  const menu = $('.layer-menu:not([hidden])');
  if (menu) menu.hidden = true;
}

function openBlockMenu(block) {
  closeBlockMenu();
  const menu = $('.layer-menu', block);
  menu.hidden = false;
  menu.scrollIntoView({block: 'nearest'});
  $('button:not(:disabled)', menu).focus({preventScroll: true});
}

function bindEvents() {
  $('#taskOptions').addEventListener('click', event => {
    const button = event.target.closest('[data-task]');
    if (button) selectTask(button.dataset.task, true);
  });
  $('#resumeProject').addEventListener('click', () => selectTask(state.task, false));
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
    $(`#group-${button.dataset.category}`).scrollIntoView({block: 'start'});
  });
  $('#blockSearch').addEventListener('input', renderLibrary);
  $('#blockList').addEventListener('click', event => {
    const button = event.target.closest('[data-add-block]');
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
    if (target.closest('.train-chip')) {
      toggleLab(true);
      trainModel();
    }
    if (!target.closest('button, input, select, label')) {
      const block = target.closest('[data-block-id]');
      block?.focus({preventScroll: true});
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
  $('#networkColumn').addEventListener('change', event => {
    const input = event.target.closest('[data-param]');
    if (!input) return;
    const host = event.target.closest('[data-block-id]');
    const block = modelLayers().find(item => item.id === host.dataset.blockId);
    if (!block) return;
    pushHistory();
    block[input.dataset.param] = input.type === 'number' ? Number(input.value) : input.value;
    saveProject();
  });
  $('#datasetSelect').addEventListener('change', () => updateDatasetDetails());
  $('#taskSwitcher').addEventListener('click', showChooser);
  $('#newProjectButton').addEventListener('click', showChooser);
  $('#labToggle').addEventListener('click', () => toggleLab(!$('#trainingLab').classList.contains('open')));
  $('#closeLab').addEventListener('click', () => toggleLab(false));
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
    renderWorkspace({x: 0, y: 0});
    saveProject();
    showToast('Workspace cleared');
  });
  $('#hyperparameterToggle').addEventListener('click', event => {
    const expanded = event.currentTarget.getAttribute('aria-expanded') === 'true';
    event.currentTarget.setAttribute('aria-expanded', String(!expanded));
    $('#hyperparameterPanel').classList.toggle('collapsed', expanded);
  });
  $('#trainButton').addEventListener('click', trainModel);
  $('#testButton').addEventListener('click', testModel);
  $('#chartMetric').addEventListener('change', event => { if (state.hasResults || state.training) drawChart(event.target.value); });
  document.addEventListener('click', event => {
    const button = event.target.closest('[data-help]');
    if (button) {
      const help = genericHelp[button.dataset.help];
      showHelp(button, help.title, help.body);
    } else if (!event.target.closest('.help-popover, .help')) {
      $('#helpPopover').classList.remove('active');
    }
  });
  document.addEventListener('pointerdown', closeBlockMenuIfOutside);
  document.addEventListener('focusin', closeBlockMenuIfOutside);
  function closeBlockMenuIfOutside(event) {
    if (!event.target.closest('.layer-menu')) closeBlockMenu();
  }
  $('#projectTitle').addEventListener('input', () => { $('#savedState').textContent = 'Saving…'; clearTimeout(saveProject.timer); saveProject.timer = setTimeout(saveProject, 500); });
  ['learningRate', 'epochs', 'optimizer'].forEach(id => $(`#${id}`).addEventListener('change', saveProject));
  $('#mobileLibraryButton').addEventListener('click', () => {
    toggleLab(false);
    $('#blockLibrary').classList.toggle('open');
  });
  $('#closeLibraryButton').addEventListener('click', () => $('#blockLibrary').classList.remove('open'));
  $('#tourButton').addEventListener('click', () => showToast('Drag the dots to pan. Match tabs to snap blocks. Right-click a block for options.'));
  document.addEventListener('keydown', event => {
    if (dialog.open) return;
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

function init() {
  renderTaskOptions();
  bindEvents();
  loadProject();
  showChooser();
}

init();
