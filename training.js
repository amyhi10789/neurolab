// Models train right in the student's browser (see browser-trainer.js). If that file or
// its data can't be loaded, everything falls back to the training server, as before.
(() => {
  const script = document.createElement('script');
  script.src = new URL('browser-trainer.js', document.baseURI).href;
  document.head.append(script);
})();

// Control fields live on the block. The palette sets defaults for new copies.
const DEFAULT_BATCH_SIZE = 32;

function trainingSettings() {
  return state.stacks.flatMap(s => s.blocks).find(b => b.type === 'control') || state.defaults;
}

function findDataset(id) {
  return tasks[state.task].datasets.find(d => d.id === id);
}

function datasetHTML(dataset, palette = false) {
  return `<div class="dataset-block" data-dataset-id="${dataset.id}" style="--piece:${categoryMeta.datasets.color}">
    <button type="button" class="dataset-name" aria-label="${palette ? 'Use' : 'Change'} ${dataset.name}">
      ${icons.datasets}${dataset.name}
    </button>
    <button type="button" class="help" data-dataset-help="${dataset.id}" aria-label="Explain ${dataset.name}">?</button>
  </div>`;
}

function placeDataset(id, target, source = null) {
  state.datasetTarget = null;
  if (target === source || (!source && target?.dataset === id)) return;
  pushHistory();
  if (source) source.dataset = null;
  if (target) {
    target.dataset = id;
    updateDatasetDetails(target);
  }
  commitWorkspace();
}

// ---- Simple / Advanced mode ----
const SIMPLE_LIMIT = 10000;   // keep in sync with SIMPLE_LIMIT in builder.py

function loadMode() {
  return 'simple';
}

function formatCount(number) { return number.toLocaleString('en-US'); }

// Trainable parameters, counted straight from the block settings so it updates instantly.
// This matches PyTorch: weights and biases only (BatchNorm's running averages are not parameters).
function countParameters() {
  const value = (block, key) => {
    const number = Number(block[key] ?? blockCatalog[block.type].params.find(p => p.key === key)?.value);
    return Number.isFinite(number) ? number : 0;
  };
  return modelLayers().reduce((total, block) => {
    const bias = state.mode !== 'advanced' || block.bias !== false;   // Simple mode always keeps bias
    switch (block.type) {
      case 'linear':
        return total + value(block, 'in_features') * value(block, 'out_features') + (bias ? value(block, 'out_features') : 0);
      case 'conv2d':
      case 'convtranspose2d':
        return total + value(block, 'in_channels') * value(block, 'out_channels') * value(block, 'kernel_size') ** 2
          + (bias ? value(block, 'out_channels') : 0);
      case 'batchnorm1d':
      case 'batchnorm2d':
        return total + 2 * value(block, 'num_features');
      case 'layernorm':
        return total + 2 * value(block, 'normalized_shape');
      default:
        return total;
    }
  }, 0);
}

function updateSummary() {
  const count = modelLayers().length;
  const layers = `${count} ${count === 1 ? 'layer' : 'layers'}`;
  const parameters = countParameters();
  const simple = state.mode === 'simple';
  $('#modelSummary').textContent = !count ? layers
    : simple ? `${layers} · ${formatCount(parameters)} of ${formatCount(SIMPLE_LIMIT)} parameters`
    : `${layers} · ${formatCount(parameters)} parameters`;
  $('#modelSummary').classList.toggle('over-limit', count > 0 && simple && parameters > SIMPLE_LIMIT);
}

function syncModeToggle() {
  for (const [id, name] of [['#modeSimple', 'simple'], ['#modeAdvanced', 'advanced']]) {
    const button = $(id);
    const on = state.mode === name;
    button.setAttribute('aria-pressed', String(on));
    button.classList.toggle('is-active', on);
    button.style.setProperty('background', on ? '#7756b4' : 'transparent', 'important');
    button.style.setProperty('color', on ? '#ffffff' : '#6b6480', 'important');
  }
}

function setMode(mode) {
  if (state.mode === mode || state.training) return;
  state.mode = mode;
  state.parameters = null;
  syncModeToggle();
  const speech = $('#speech').textContent;   // the toggle must not change what the coach says
  state.quietCheck = true;                   // and neither should the shape check that follows
  if (state.hasResults) resetResults();      // old results no longer match the model
  renderWorkspace();                         // shows or hides the Advanced fields on blocks
  $$('[data-setting="batch_size"]').forEach(field => { field.disabled = mode === 'simple'; });   // palette block too
  saveProject();
  $('#speech').textContent = speech;
}

function bindModeToggle() {
  $('#modeSimple').addEventListener('click', () => setMode('simple'));
  $('#modeAdvanced').addEventListener('click', () => setMode('advanced'));
  $('#modeHelp').addEventListener('click', event => {
    const popover = $('#helpPopover');
    if (popover.classList.contains('active') && popover.dataset.for === 'mode') { popover.classList.remove('active'); return; }
    showHelp(event.currentTarget, 'Simple vs Advanced',
      `<p><b>Simple</b> keeps models small: up to ${formatCount(SIMPLE_LIMIT)} parameters, and each layer shows only its basic settings.</p>` +
      '<p><b>Advanced</b> has no parameter limit and adds extra settings to layers, such as stride and padding on Conv2d.</p>');
    popover.dataset.for = 'mode';
  });
  syncModeToggle();
}

const optimizerHelp = {
  Adam: 'Remembers which way each weight has been moving and adjusts its step size. A good first choice.',
  AdamW: 'Works like Adam and also nudges weights toward zero. This can help the model learn patterns instead of memorizing examples.',
  SGD: 'Uses the latest group of examples to decide which way to move. Try changing the step size to see how it affects training.',
  RMSprop: 'Adjusts each step based on how steep the slope has been lately. On steep slopes, it slows down to avoid going too far.'
};

// Advanced optimizer settings. A setting left unset keeps PyTorch's default (AdamW's weight decay is 0.01, the rest start at 0).
function optimizerExtras(settings) {
  const name = settings.optimizer || 'Adam';
  const extras = {};
  if (name !== 'Adam') extras.weight_decay = settings.weight_decay ?? (name === 'AdamW' ? 0.01 : 0);   // Adam hides it
  if (name === 'SGD' || name === 'RMSprop') extras.momentum = settings.momentum ?? 0;
  if (name === 'SGD') extras.nesterov = !!settings.nesterov && extras.momentum > 0;
  return extras;
}

// Only show the settings that matter for the chosen optimizer: weight decay for AdamW, SGD and RMSprop,
// momentum for SGD and RMSprop, and Nesterov for SGD once momentum is above 0.
function optimizerShows(settings) {
  const name = settings.optimizer || 'Adam';
  return {
    weight_decay: name !== 'Adam',
    momentum: name === 'SGD' || name === 'RMSprop',
    nesterov: name === 'SGD' && settings.momentum > 0
  };
}

function syncOptimizerFields(host, settings) {
  const name = settings.optimizer || 'Adam';
  const decay = $('[data-setting="weight_decay"]', host);
  if (decay && settings.weight_decay === undefined) decay.value = name === 'AdamW' ? 0.01 : 0;
  const shows = optimizerShows(settings);
  for (const key of ['weight_decay', 'momentum', 'nesterov']) {
    const field = $(`[data-setting="${key}"]`, host);
    if (!field) continue;
    field.disabled = !shows[key];
    field.closest('.setting-field').hidden = !shows[key];
  }
}

function advancedOptimizerHTML(settings) {
  const extras = optimizerExtras(settings);
  const shows = optimizerShows(settings);
  return `
      <div class="setting-field" ${shows.weight_decay ? '' : 'hidden'}>
        <span>Weight decay <button type="button" class="help setting-help" data-explain="decay" aria-label="Explain weight decay">?</button></span>
        <input aria-label="Weight decay" data-setting="weight_decay" type="number" min="0" max="1" step="any" required ${shows.weight_decay ? '' : 'disabled'} value="${escapeHTML(extras.weight_decay)}">
      </div>
      <div class="setting-field" ${shows.momentum ? '' : 'hidden'}>
        <span>Momentum <button type="button" class="help setting-help" data-explain="momentum" aria-label="Explain momentum">?</button></span>
        <input aria-label="Momentum" data-setting="momentum" type="number" min="0" max="0.99" step="any" required ${shows.momentum ? '' : 'disabled'} value="${escapeHTML(settings.momentum ?? 0)}">
      </div>
      <div class="setting-field" ${shows.nesterov ? '' : 'hidden'}>
        <span>Nesterov <button type="button" class="help setting-help" data-explain="nesterov" aria-label="Explain Nesterov momentum">?</button></span>
        <input aria-label="Nesterov momentum" data-setting="nesterov" type="checkbox" ${shows.nesterov ? '' : 'disabled'} ${settings.nesterov ? 'checked' : ''}>
      </div>`;
}

function controlHTML(settings, menu = '') {
  const palette = !menu;
  const title = blockCatalog.control.name;
  const dataset = findDataset(settings.dataset);
  const optimizers = Object.keys(optimizerHelp).map(name =>
    `<option ${name === settings.optimizer ? 'selected' : ''}>${name}</option>`).join('');
  return `<div class="piece control-block ${palette ? 'palette-block' : ''}" style="--piece:${categoryMeta.control.color}"
    ${palette ? 'data-block-type="control"' : `tabindex="0" data-block-id="${escapeHTML(settings.id)}"`}>
    ${outlineSVG('control')}
    <div class="control-title">
      ${palette ? `<button type="button" class="add-block" data-add-block="control" aria-label="Add ${title}">${title}</button>` : `<strong>${title}</strong>`}
      <button type="button" class="help" ${palette ? 'data-palette-help' : 'data-block-help'}="control" aria-label="Explain training controls">?</button>
    </div>
    <div class="dataset-slot" ${palette ? '' : `data-control-id="${escapeHTML(settings.id)}"`}>
      ${dataset ? datasetHTML(dataset) : palette ? '' : state.task === 'rl' ?
        '<button type="button" class="empty-slot" aria-label="Choose an environment" title="Drag an environment here or click to browse environments"></button>' :
        '<button type="button" class="empty-slot" aria-label="Choose a dataset" title="Drag a dataset here or click to browse datasets"></button>'}
    </div>
    <div class="control-fields">
      <div class="setting-field">
        <span>Rounds <button type="button" class="help setting-help" data-explain="rounds" aria-label="Explain rounds">?</button></span>
        <input aria-label="Rounds" data-setting="epochs" type="number" min="1" max="500" step="1" required value="${escapeHTML(settings.epochs)}">
      </div>
      <div class="setting-field">
        <span>Step size <button type="button" class="help setting-help" data-explain="step" aria-label="Explain step size">?</button></span>
        <input aria-label="Step size" data-setting="learning_rate" type="number" min="0.00001" max="1" step="any" required value="${escapeHTML(settings.learning_rate)}">
      </div>
      <div class="setting-field">
        <span>Optimizer <button type="button" class="help setting-help" data-explain="optimizer" aria-label="Explain optimizers">?</button></span>
        <select aria-label="Optimizer" data-setting="optimizer">${optimizers}</select>
      </div>
      ${state.task === 'image' ? `
      <div class="setting-field">
        <span>Batch size <button type="button" class="help setting-help" data-explain="batch" aria-label="Explain batch size">?</button></span>
        <input aria-label="Batch size" data-setting="batch_size" type="number" min="1" max="256" step="1" required ${state.mode === 'simple' ? 'disabled title="Switch to Advanced mode to change the batch size"' : ''} value="${escapeHTML(settings.batch_size ?? DEFAULT_BATCH_SIZE)}">
      </div>` : ''}
      ${state.task === 'rl' ? `
      <div class="setting-field">
        <span>Games per round <button type="button" class="help setting-help" data-explain="episodes" aria-label="Explain games per round">?</button></span>
        <input aria-label="Games per round" data-setting="episodes" type="number" min="1" max="200" step="1" required value="${escapeHTML(settings.episodes ?? NeuroRL.DEFAULT_EPISODES)}">
      </div>
      ${settings.dataset === 'traps' ? `<div class="setting-field">
        <span>Random traps <button type="button" class="help setting-help" data-explain="random_traps" aria-label="Explain random traps">?</button></span>
        <input aria-label="Random traps" data-setting="random_traps" type="checkbox" ${settings.random_traps ? 'checked' : ''}>
      </div>` : ''}
      ${palette || state.mode !== 'advanced' ? '' : `<div class="setting-field">
        <span>Discount <button type="button" class="help setting-help" data-explain="discount" aria-label="Explain discount">?</button></span>
        <input aria-label="Discount" data-setting="discount" type="number" min="0" max="1" step="any" required value="${escapeHTML(settings.discount ?? NeuroRL.DEFAULT_DISCOUNT)}">
      </div>`}` : ''}
      ${palette || state.mode !== 'advanced' ? '' : advancedOptimizerHTML(settings)}
    </div>
    ${menu}
  </div>`;
}

function bindTraining() {
  bindModeToggle();
  $('#blockLibrary').addEventListener('click', explainSetting);
  $('#networkColumn').addEventListener('click', explainSetting);
  function explainSetting(event) {
    const button = event.target.closest('.setting-help');
    if (!button) return;
    if (button.dataset.explain === 'random_traps') {
      return showHelp(button, 'Random traps', 'When this is on, the traps move to new squares every time you press Train. A robot trained on one layout does not know the next one, so you have to train again.<p>The network only sees its row and column, so it has to learn the whole map. Use more hidden layers and more rounds if it struggles.</p>');
    }
    if (button.dataset.explain === 'episodes') {
      return showHelp(button, 'Games per round', 'In each round the robot plays this many games with its current network, then learns from how they went.<p>More games give the network a clearer picture of what works, but each round takes longer. Try 10, then 40.</p>');
    }
    if (button.dataset.explain === 'discount') {
      return showHelp(button, 'Discount', 'The discount says how much the robot cares about rewards that come later. A number close to 1 means a far-away star still counts a lot. A number close to 0 means the robot only cares about what happens in the next move or two.<p>Try 0.5, then 0.99.</p>');
    }
    if (button.dataset.explain === 'rounds' && state.task === 'rl') {
      return showHelp(button, 'Rounds', 'One round means the robot plays a batch of games, then your network changes a little so the moves that earned more reward become more likely.<p>The robot usually needs a few dozen rounds to find the star. Watch the success rate climb on the graph.</p>');
    }
    if (button.dataset.explain === 'rounds') {
      return showHelp(button, 'Rounds', 'One round means practicing with every training example once.<p>More rounds give the model more time to learn. Too many can make it memorize the examples and do worse on new ones.</p><p>Try 5 rounds, then 20. Which works better on the test?</p>');
    }
    if (button.dataset.explain === 'step') {
      return showHelp(button, 'Step size', 'Step size controls how much the model changes after each group of examples.<p>Bigger steps can help it learn faster, but it might jump past a good answer. Smaller steps are more careful and may need more rounds.</p><p>Start at 0.001. If the loss jumps around, try 0.0005.</p>');
    }
    if (button.dataset.explain === 'decay') {
      return showHelp(button, 'Weight decay', 'Weight decay gently pulls every weight toward zero on each update. Models with huge weights tend to memorize their training examples, so a little decay can help them do better on new ones.<p>Try 0.01, then 0.1. Too much decay stops the model from learning anything. A value of 0 turns it off.</p><p>AdamW uses 0.01 unless you change it. SGD and RMSprop start at 0.</p>');
    }
    if (button.dataset.explain === 'momentum') {
      return showHelp(button, 'Momentum', 'Momentum keeps the model moving in the direction it has been heading, like a ball rolling downhill. It helps the model get through bumpy spots and learn faster.<p>Try 0.9. A value of 0 turns it off.</p><p>Works with SGD and RMSprop.</p>');
    }
    if (button.dataset.explain === 'nesterov') {
      return showHelp(button, 'Nesterov momentum', 'Nesterov momentum looks a little way ahead before it decides which way to move, so it can correct course sooner than plain momentum.<p>It needs SGD with a momentum above 0.</p>');
    }
    if (button.dataset.explain === 'batch') {
      return showHelp(button, 'Batch size', 'Batch size is how many images the model studies together before it adjusts what it has learned.<p>With 64 images and a batch size of 16, the model makes 4 updates per round. At 32, it makes 2.</p><p>Smaller batches give more frequent updates. Larger batches use more memory. Try a whole number from 1 to 256.</p>' +
        (state.mode === 'simple' ? '<p><b>Simple mode:</b> batch size is locked. Switch to <b>Advanced</b> to change it.</p>' : ''));
    }
    const selected = button.closest('.setting-field').querySelector('select').value;
    const entries = Object.entries(optimizerHelp).map(([name, description]) =>
      `<p><b>${name}${name === selected ? ' (selected)' : ''}</b> — ${description}</p>`).join('');
    showHelp(button, 'Optimizers', 'An optimizer changes the weights in your model to help reduce errors.' + entries);
  }
  function updateSetting(event) {
    const field = event.target.closest('[data-setting]');
    if (!field) return;
    const host = field.closest('.control-block');
    const palette = host.hasAttribute('data-block-type');
    const location = palette ? null : locateBlock(host.dataset.blockId);
    const settings = palette ? state.defaults : location.stack.blocks[location.index];
    const key = field.dataset.setting;
    if (!field.checkValidity()) {
      field.reportValidity();
      field.value = settings[key] ?? field.defaultValue;
      return;
    }
    if (!palette) pushHistory();
    else if (trainingSettings() === state.defaults) resetResults();
    settings[key] = field.type === 'checkbox' ? field.checked : field.type === 'number' ? field.valueAsNumber : field.value;
    if (['optimizer', 'momentum'].includes(key)) syncOptimizerFields(host, settings);
    showSetupHint();
    saveProject();
  }
  $('#blockList').addEventListener('change', updateSetting);
  $('#networkColumn').addEventListener('change', updateSetting);
  $('#nextExample').addEventListener('click', () => {
    if (state.run?.rl) return NeuroRL.nextStart();
    state.example = (state.example + 1) % state.run.examples.length;
    fillExample();
    say(state.run.image ? 'New image ready! Press Test to see my prediction.' : 'New example ready! Press Test to see my prediction.');
  });
  $('#testInputs').addEventListener('submit', event => { event.preventDefault(); testModel(); });
  $('#testInputs').addEventListener('input', () => { if (state.run?.rl) return; clearProbabilities(); say('Press Test to try those values!'); });
}

function say(message) {
  $('#speech').textContent = message;
  $('.coach').classList.toggle('thinking', state.training);
}

function trainingIssue() {
  const events = state.stacks.flatMap(stack => stack.blocks).filter(block => block.type === 'train');
  if (!events.length) return 'Start with “when Train clicked” from Events at the top of your stack.';
  if (events.length > 1) return 'I found multiple Train events. Keep one to run this model.';
  if (state.stacks.length !== 1) return 'Snap all your blocks under the Train event to make one stack.';
  if (state.stacks[0].blocks[0].type !== 'train') return 'Move “when Train clicked” to the top of your stack.';
  const controls = state.stacks[0].blocks.filter(block => block.type === 'control');
  if (controls.length !== 1 || controls[0] !== state.stacks[0].blocks[1]) {
    return `Snap one orange “${blockCatalog.control.name}” block directly under the Train event.`;
  }
  if (!findDataset(controls[0].dataset)) return state.task === 'rl' ? 'Drag a block from Environments into the blank slot on the orange block.'
    : 'Drag a block from Datasets into the blank slot on the orange block.';
  if (!modelLayers().length) return 'Snap a layer into the orange opening.';
  return '';
}

function updateTrainButtons() {
  const issue = trainingIssue();
  const running = state.training, stopping = running && state.stopping;
  for (const button of $$('#trainButton, #networkColumn button.train-chip')) {
    // While training, the big button becomes Stop. The small chip on the event block stays off.
    button.disabled = button.id === 'trainButton' ? stopping || (!running && !!issue) : running || !!issue;
    button.title = issue;
  }
  const train = $('#trainButton');
  train.classList.toggle('is-stop', running);
  train.querySelector('path').setAttribute('d', running ? 'M8 8h8v8H8Z' : 'm9 7 8 5-8 5V7Z');   // square or play
  if (running) train.querySelector('span').textContent = stopping ? 'Stopping…' : 'Stop';
  $('#trainProgress').hidden = !running;
}

function showSetupHint() {
  if (state.training || state.hasResults) return;
  const issue = trainingIssue();
  if (issue) return say(issue);
  say(state.task === 'rl' ? `Ready to train your robot in the ${findDataset(trainingSettings().dataset).name}? Press Train model!`
    : `Ready to try ${findDataset(trainingSettings().dataset).name}? Press Train model!`);
  liveShapeCheck();
}

// ---- Backend connection ---------------------------------------------------
// Start the server with:  uvicorn server:app --port 8000
// To use another address, set window.NEUROLAB_API before this script loads.
const API = window.NEUROLAB_API || (
  location.origin === 'https://amyhi10789.github.io' ? 'https://neurolab-q5z3.onrender.com'
  : location.port === '4173' ? `${location.protocol}//${location.hostname}:8000`
  : location.origin
);

class BackendError extends Error {}   // a problem the student can fix (bad shapes, NaN loss…)

async function postJSON(path, body, signal) {
  const response = await fetch(API + path, {
    method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(body), signal
  });
  if (!response.ok) {
    let detail = '';
    try { detail = (await response.json()).detail; } catch {}
    throw new BackendError(typeof detail === 'string' && detail ? detail : `The server rejected this request (${response.status}).`);
  }
  return response;
}

// Every task can train in the browser. If something is missing, the server takes over.
function browserTrainable() {
  return window.NEUROLAB_BROWSER_TRAINING !== false && typeof BrowserTrainer !== 'undefined';
}

// Ask whether the layers fit the dataset. Nothing is trained or downloaded.
// Models are checked right here when the browser can train them; anything else is checked by the backend.
async function checkShapes(signal) {
  if (state.task === 'rl') {
    // The robot's network always sees 25 squares and scores 4 moves. Nothing is downloaded to check that.
    if (!browserTrainable()) return {ok: false, message: 'Reinforcement learning trains in your browser, but TensorFlow.js did not load. Check your connection and reload the page.'};
    return NeuroRL.checkShapes(modelJSON());
  }
  if (browserTrainable()) {
    const dataset = findDataset(trainingSettings().dataset);
    try {
      // One example is a list of numbers, or a picture: channels × height × width.
      const shape = state.task === 'image' ? [dataset.inputs, dataset.size, dataset.size] : [dataset.inputs];
      if (dataset) return BrowserTrainer.checkShapes(modelJSON(), shape, dataset.outputs);
    } catch (error) {
      if (!(error instanceof BrowserTrainer.BrowserUnavailable)) throw error;
    }
  }
  const response = await postJSON('/validate', modelJSON(), signal);
  return response.json();   // {ok: true, input_shape} or {ok: false, message}
}

// Quiet version that runs after edits, so students see shape mistakes before pressing Train.
let shapeTimer = null, shapeRun = 0;
function liveShapeCheck() {
  clearTimeout(shapeTimer);
  const run = ++shapeRun;
  shapeTimer = setTimeout(async () => {
    if (state.training || state.hasResults || trainingIssue()) return;
    try {
      const result = await checkShapes();
      if (run !== shapeRun || state.training || state.hasResults || trainingIssue()) return;
      const quiet = state.quietCheck;
      state.quietCheck = false;
      if (!result.ok && !quiet) say(result.message);
    } catch { /* backend not running: Train will explain it */ }
  }, 400);
}

function failTraining(message) {
  state.browserControl = null;
  resetResults();       // clears the chart, buttons and status chip
  say(message);
}

function showEpoch(event) {
  state.chart.loss.push(event.val_loss);
  state.chart.metric.push(event.val_metric);
  drawChart($('#chartMetric').value);
  $('#primaryMetric').textContent = state.task === 'regression'
    ? event.val_metric.toFixed(2) : `${Math.round(event.val_metric * 100)}%`;
  $('#lossMetric').textContent = event.val_loss.toFixed(3);
  showProgress(event);
}
function finishTraining(event) {
  state.training = false;
  state.stopping = state.streaming = false;
  state.abort = null;
  state.hasResults = true;
  state.run = {id: event.run_id, examples: event.examples, images: event.images, actual: event.actual,
    names: event.class_names, fields: event.feature_names, image: state.task === 'image',
    dataset: trainingSettings().dataset, browser: !!event.browser, rl: state.task === 'rl'};
  state.browserControl = null;
  $('#timeMetric').textContent = `${event.seconds.toFixed(1)}s`;
  $('#primaryMetric').textContent = state.task === 'regression'
    ? event.metric.toFixed(2) : `${Math.round(event.metric * 100)}%`;
  $('#lossMetric').textContent = event.loss.toFixed(3);
  if (!state.chart.loss.length) {               // stopped before the first epoch finished
    $('#chartPlaceholder').style.display = 'flex';
    $('#resultsChart').style.display = 'none';
  }
  updateTrainButtons();
  $('#trainButton span').textContent = 'Train again';
  $('#testButton').disabled = false;
  $('#runStatus').className = 'status-chip done';
  $('#runStatus').innerHTML = `<span></span> ${event.stopped ? 'Stopped' : 'Trained'}`;
  state.example = 0;
  fillExample();
  $('#testInputs').hidden = false;
  if (state.run.rl) {
    $('#testInputs').hidden = false;
    say(event.stopped ? `Stopped after ${event.epochs_done} of ${event.epochs} rounds. Watch what the robot learned so far!`
      : 'Training complete! Watch the robot try its new skills.');
    setTimeout(() => state.run?.rl && NeuroRL.walk(), 350);
    return;
  }
  say(!event.stopped ? 'Training complete! Try some inputs and test your model.'
    : event.epochs_done ? `Stopped after ${event.epochs_done} of ${event.epochs} epochs. You can still test this model.`
    : 'Stopped before the first epoch finished, so this model has barely learned. You can still test it.');
}

function newTrainId() {
  const bytes = new Uint8Array(16);
  (window.crypto || {getRandomValues: a => a.map(() => Math.random() * 256)}).getRandomValues(bytes);
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

async function sendStop(trainId) {            // true when the server answered OK
  try {
    const response = await fetch(API + '/stop', {method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({train_id: trainId}), keepalive: true});
    return response.ok;
  } catch {
    return false;
  }
}

function formatTime(seconds) {
  const s = Math.max(1, Math.ceil(seconds));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
}

// Progress comes from the server: "progress" events carry the batch inside the current epoch,
// "epoch" events mark a finished epoch. The time left is a simple estimate from the pace so far.
function showProgress(event) {
  const inEpoch = event.type === 'progress' ? event.batch / event.batches : 1;
  const fraction = Math.min(1, (event.epoch - 1 + inEpoch) / event.epochs);
  const elapsed = (performance.now() - state.trainStart) / 1000;
  const left = fraction > 0.03 && elapsed > 2 ? elapsed / fraction - elapsed : null;
  const percent = Math.round(fraction * 100);
  $('#progressFill').style.width = `${percent}%`;
  $('#progressBar').setAttribute('aria-valuenow', percent);
  if (state.stopping) return;
  $('#progressText').textContent = `Epoch ${event.epoch} of ${event.epochs} · ${percent}%` +
    (left === null ? '' : ` · about ${formatTime(left)} left`);
}

async function stopTraining() {
  if (!state.training || state.stopping) return;
  if (!state.streaming) {                       // still checking shapes: nothing to wait for
    resetResults();
    return say('Stopped.');
  }
  if (state.browserControl) {                   // training in this browser: it stops after the current batch
    state.stopping = true;
    state.browserControl.stop = true;
    updateTrainButtons();
    $('#progressText').textContent = 'Stopping…';
    return;
  }
  state.stopping = true;                        // the server finishes the current batch, then sends "done"
  updateTrainButtons();
  $('#progressText').textContent = 'Stopping…';
  const trainId = state.trainId;
  // Never wait forever: if the server can't be told (old server files, network trouble) or doesn't
  // finish within a few seconds, stop listening and reset the panel.
  const giveUp = () => {
    if (state.training && state.trainId === trainId)
      failTraining('This training run has been stopped. Press "Train model" to start training again');
  };
  if (!await sendStop(trainId)) return giveUp();
  setTimeout(giveUp, 8000);
}

async function trainModel() {
  if (state.training) return stopTraining();      // the same button stops a run
  $('.panel-scroll').scrollTop = 0;
  const issue = trainingIssue();
  if (issue) return say(issue);
  resetResults();
  const controller = new AbortController();
  const trainId = newTrainId();
  Object.assign(state, {trainId, streaming: false, stopping: false, trainStart: performance.now()});
  // resetResults() in app.js calls state.abort.abort() when blocks change mid-run.
  state.abort = {abort() { controller.abort(); if (state.streaming) sendStop(trainId); }};
  state.training = true;
  $('#progressFill').style.width = '0%';
  $('#progressText').textContent = 'Checking your layers…';
  updateTrainButtons();
  say('Checking that your layers fit the data…');
  $('#runStatus').className = 'status-chip training';
  $('#runStatus').innerHTML = '<span></span> Checking';
  try {
    const check = await checkShapes(controller.signal);
    if (!check.ok) throw new BackendError(check.message);

    // Models train in this browser when their data and TensorFlow.js are available.
    let inBrowser = false;
    if (browserTrainable()) {
      $('#progressText').textContent = 'Getting ready…';
      try {
        await BrowserTrainer.loadTF();
        if (state.task !== 'rl') await BrowserTrainer.loadDataset(trainingSettings().dataset);
        inBrowser = true;
      } catch (error) {
        if (!(error instanceof BrowserTrainer.BrowserUnavailable)) throw error;   // otherwise: use the server
      }
      if (controller.signal.aborted) return;
    }

    if (state.task === 'rl' && !inBrowser) throw new BackendError('Reinforcement learning trains in your browser, but TensorFlow.js did not load. Check your connection and try again.');
    say(state.task === 'rl' ? 'The robot is practicing…' : 'Training model…');
    state.trainStart = performance.now();
    $('#progressText').textContent = 'Starting…';
    $('#runStatus').innerHTML = '<span></span> Training';
    $('#chartPlaceholder').style.display = 'none';
    $('#resultsChart').style.display = 'block';
    state.streaming = true;
    let finished = false;
    const handle = event => {
      if (event.type === 'epoch') showEpoch(event);
      else if (event.type === 'progress') showProgress(event);
      else if (event.type === 'error') throw new BackendError(event.message);
      else if (event.type === 'done') { finishTraining(event); finished = true; }
    };
    if (inBrowser) {
      const control = {stop: false, cancel: false};
      state.browserControl = control;
      // Editing the blocks mid-run (resetResults) cancels the run.
      state.abort = {abort() { controller.abort(); control.cancel = true; }};
      try {
        const events = state.task === 'rl' ? NeuroRL.train(modelJSON(), trainingSettings().dataset, control)
          : BrowserTrainer.train(modelJSON(), trainingSettings().dataset, control);
        for await (const event of events) handle(event);
      } catch (error) {
        if (error instanceof BrowserTrainer.ModelProblem) throw new BackendError(error.message);
        if (error instanceof BackendError || error.name === 'AbortError') throw error;
        throw new BackendError(`Training hit a problem in your browser: ${error.message || error}`);
      } finally {
        state.browserControl = null;
      }
      if (control.cancel) return;
      if (!finished) throw new BackendError('Training stopped before it finished. Try again.');
    } else {
      const response = await postJSON('/train', {...modelJSON(), train_id: trainId}, controller.signal);
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      for (;;) {
        const {done, value} = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, {stream: true});
        let end;
        while ((end = buffer.indexOf('\n')) >= 0) {       // one JSON event per line
          const text = buffer.slice(0, end).trim();
          buffer = buffer.slice(end + 1);
          if (text) handle(JSON.parse(text));
        }
      }
      if (!finished) throw new BackendError('Training stopped before it finished. Try again.');
    }
  } catch (error) {
    if (error.name === 'AbortError') return;      // the student edited their blocks mid-run
    failTraining(error instanceof BackendError ? error.message
      : `I can't reach the training server at ${API}. Is it running?`);
  }
}

// ---- Test panel -------------------------------------------------------------
// Some datasets spell one choice as several 1/0 columns (one per company). The Test panel shows those as a
// single dropdown; the model still receives the same 1/0 columns.
const GROUPED_FIELDS = {pizza: {prefix: 'company_', label: 'Company'}};

function testFieldsHTML(run, example) {
  const group = GROUPED_FIELDS[run.dataset];
  const html = [];
  for (let i = 0; i < run.fields.length;) {
    const name = run.fields[i];
    if (group && name.startsWith(group.prefix)) {
      let end = i;
      while (end < run.fields.length && run.fields[end].startsWith(group.prefix)) end++;
      const chosen = Math.max(0, example.slice(i, end).findIndex(value => value > 0.5));
      html.push(`<label>${escapeHTML(group.label)}<select>${run.fields.slice(i, end).map((field, k) =>
        `<option${k === chosen ? ' selected' : ''}>${escapeHTML(field.slice(group.prefix.length))}</option>`).join('')}</select></label>`);
      i = end;
    } else {
      html.push(`<label>${escapeHTML(name)}<input type="number" step="any" required value="${example[i]}"></label>`);
      i++;
    }
  }
  return html.join('');
}

// The numbers the model expects, in order: each dropdown turns back into its 1/0 columns.
function readTestValues() {
  const values = [];
  for (const field of $$('#testFields input, #testFields select')) {
    if (field.tagName === 'SELECT') {
      for (let k = 0; k < field.options.length; k++) values.push(k === field.selectedIndex ? 1 : 0);
    } else values.push(field.valueAsNumber);
  }
  return values;
}

function fillExample() {
  clearProbabilities();
  const run = state.run;
  const fields = $('#testFields');
  if (run.rl) return NeuroRL.render();
  if (run.image) {
    fields.innerHTML = `<img id="samplePreview" alt="Test image ${state.example + 1} of ${run.examples.length}" src="${run.images[state.example]}">
      <p class="sample-count">Image ${state.example + 1} of ${run.examples.length}</p>`;
  } else {
    fields.innerHTML = testFieldsHTML(run, run.examples[state.example]);
  }
}

// A few bars under the test inputs: how sure the model is about each class (top 3).
function clearProbabilities() {
  const box = $('#probBars');
  box.hidden = true;
  box.replaceChildren();
}

function showProbabilities(run, probabilities) {
  clearProbabilities();
  if (!Array.isArray(probabilities) || probabilities.length < 2) return false;
  const box = $('#probBars');
  const top = probabilities.map((p, i) => ({p, i})).sort((a, b) => b.p - a.p).slice(0, 3);
  box.innerHTML = `<h4>${probabilities.length > 3 ? 'Top 3 guesses' : 'How sure is the model?'}</h4>` +
    top.map(({p, i}, rank) => `<div class="prob-row${rank === 0 ? ' top' : ''}">
      <span class="prob-name" title="${escapeHTML(describeTarget(run, i))}">${escapeHTML(describeTarget(run, i))}</span>
      <span class="prob-track"><span class="prob-fill" data-width="${(p * 100).toFixed(1)}"></span></span>
      <span class="prob-pct">${Math.round(p * 100)}%</span></div>`).join('');
  box.hidden = false;
  requestAnimationFrame(() => box.querySelectorAll('.prob-fill').forEach(bar => { bar.style.width = `${bar.dataset.width}%`; }));
  return true;
}

function describeTarget(run, value) {
  if (state.task === 'regression') {
    return run.dataset === 'housing' ? `$${Math.round(Number(value)).toLocaleString('en-US')}`   // prices in dollars
      : run.dataset === 'pizza' ? `$${Number(value).toFixed(2)}` : Number(value).toFixed(2);   // pizza prices in dollars and cents
  }
  return run.names?.[value] ?? `class ${value}`;
}

async function testModel() {
  const run = state.run;
  if (!state.hasResults || !run || !$('#testInputs').reportValidity()) return;
  if (run.rl) return NeuroRL.walk();
  const body = {run_id: run.id};
  let known = false;                              // are these the untouched held-out example?
  if (run.image) {
    body.sample = run.examples[state.example];
    known = true;
  } else {
    body.values = readTestValues();
    known = body.values.every((v, i) => v === run.examples[state.example][i]);
  }
  try {
    const result = run.browser ? (run.image ? BrowserTrainer.predictSample(body.sample) : BrowserTrainer.predict(body.values))
      : await (await postJSON('/predict', body)).json();
    if (state.run !== run) return;
    const answer = result.value !== undefined ? describeTarget(run, result.value)
      : `${describeTarget(run, result.class)} (${Math.round(result.probabilities[result.class] * 100)}% sure)`;
    const truth = known ? ` The real answer is ${describeTarget(run, run.actual[state.example])}.` : '';
    say(`My prediction is ${answer}.${truth}`);
    if (showProbabilities(run, result.probabilities)) {
      // Bring the bars into view; the speech bubble is one scroll up.
      $('#probBars').scrollIntoView({block: 'nearest', behavior: 'smooth'});
      return;
    }
  } catch (error) {
    if (state.run !== run) return;
    say(error instanceof BackendError || (run.browser && error instanceof BrowserTrainer.ModelProblem) ? error.message
      : run.browser ? `I couldn't test the model: ${error.message || error}`
      : `I can't reach the training server at ${API}. Is it running?`);
  }
  $('.panel-scroll').scrollTop = 0;
}