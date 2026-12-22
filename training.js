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
      ${dataset ? datasetHTML(dataset) : palette ? '' :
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
    if (button.dataset.explain === 'rounds') {
      return showHelp(button, 'Rounds', 'One round means practicing with every training example once.<p>More rounds give the model more time to learn. Too many can make it memorize the examples and do worse on new ones.</p><p>Try 5 rounds, then 20. Which works better on the test?</p>');
    }
    if (button.dataset.explain === 'step') {
      return showHelp(button, 'Step size', 'Step size controls how much the model changes after each group of examples.<p>Bigger steps can help it learn faster, but it might jump past a good answer. Smaller steps are more careful and may need more rounds.</p><p>Start at 0.001. If the loss jumps around, try 0.0005.</p>');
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
    settings[key] = field.type === 'number' ? field.valueAsNumber : field.value;
    showSetupHint();
    saveProject();
  }
  $('#blockList').addEventListener('change', updateSetting);
  $('#networkColumn').addEventListener('change', updateSetting);
  $('#nextExample').addEventListener('click', () => {
    state.example = (state.example + 1) % state.run.examples.length;
    fillExample();
    say(state.run.image ? 'New image ready! Press Test to see my prediction.' : 'New example ready! Press Test to see my prediction.');
  });
  $('#testInputs').addEventListener('submit', event => { event.preventDefault(); testModel(); });
  $('#testInputs').addEventListener('input', () => { clearProbabilities(); say('Press Test to try those values!'); });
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
    return 'Snap the orange block right under the Train event so all your layers fit inside it.';
  }
  if (!findDataset(controls[0].dataset)) return 'Drag a block from Datasets into the blank slot on the orange block.';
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
  say(`Ready to try ${findDataset(trainingSettings().dataset).name}? Press Train model!`);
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

// Use the same planner for live hints and the final size check.
async function checkShapes(signal, spec = modelJSON()) {
  const dataset = findDataset(spec.dataset);
  if (dataset && typeof BrowserTrainer !== 'undefined') {
    const input = dataset.size ? [dataset.inputs, dataset.size, dataset.size] : dataset.inputs;
    try {
      return BrowserTrainer.checkShapes(spec, input, dataset.outputs);
    } catch (error) {
      if (!(error instanceof BrowserTrainer.BrowserUnavailable)) throw error;
    }
  }
  const response = await postJSON('/validate', spec, signal);
  return response.json();
}

const MiB = 1024 * 1024;
function trainLocally(spec, bytes, signal, handle) {
  return new Promise((resolve, reject) => {
    let worker;
    try { worker = new Worker('training-worker.js?v=hybrid1'); }
    catch { return resolve(false); }
    state.browserControl = worker;
    let started = false;
    const abort = () => end(false);
    const end = (done, error) => {
      signal.removeEventListener('abort', abort);
      worker.onmessage = worker.onerror = null;
      if (!done) worker.terminate();
      state.browserControl = null;
      if (error) reject(error);
      else resolve(done);
    };
    signal.addEventListener('abort', abort, {once:true});
    const unavailable = () => end(false, started || state.stopping
      ? new BackendError('Training stopped on this device. Try a smaller batch or fewer layers.') : null);
    worker.onerror = unavailable;
    worker.onmessage = ({data}) => {
      try {
        if (data.type === 'unavailable') return unavailable();
        if (data.type === 'device') {
          state.streaming = true;
          state.trainStart = performance.now();
          say('Training on this device (' + data.backend.toUpperCase() + ')…');
          $('#progressText').textContent = 'Starting the first round…';
        }
        if (['progress','epoch'].includes(data.type)) started = true;
        if (data.type === 'done') data.worker = worker;
        handle(data);
        if (data.type === 'done') end(true);
      } catch (error) { end(false, error); }
    };
    worker.postMessage({type:'train', spec, large:bytes > MiB});
  });
}

function predictLocally(worker, body) {
  return new Promise((resolve, reject) => {
    const {port1, port2} = new MessageChannel();
    const timer = setTimeout(() => {
      port1.close();
      reject(new BackendError('This device stopped responding. Train again before testing.'));
    }, 30000);
    port1.onmessage = ({data}) => {
      clearTimeout(timer);
      port1.close();
      if (data.error) reject(new BackendError(data.error));
      else resolve(data);
    };
    worker.postMessage({type:'predict', body}, [port2]);
  });
}

function sampleImage(run, index) {
  if (!run.pixels) return run.images[index];
  const [channels, height, width] = run.shape;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(width, height);
  const size = width * height;
  for (let i = 0; i < size; i++) {
    for (let c = 0; c < 3; c++) image.data[4*i+c] = run.pixels[index][i + (channels === 1 ? 0 : c*size)];
    image.data[4*i+3] = 255;
  }
  ctx.putImageData(image, 0, 0);
  return canvas.toDataURL();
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
    dataset: trainingSettings().dataset, worker: event.worker, pixels: event.pixels, shape: event.shape, browser: !!event.browser};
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

// Both engines report batches within each round,
// "epoch" events mark a finished epoch. The time left is a simple estimate from the pace so far.
function showProgress(event) {
  const inEpoch = event.type === 'progress' ? (event.fraction ?? event.batch / event.batches) : 1;
  const fraction = Math.min(1, (event.epoch - 1 + inEpoch) / event.epochs);
  const elapsed = (performance.now() - state.trainStart) / 1000;
  const left = fraction > 0.03 && elapsed > 2 ? elapsed / fraction - elapsed : null;
  const percent = Math.round(fraction * 100);
  $('#progressFill').style.width = `${percent}%`;
  $('#progressBar').setAttribute('aria-valuenow', percent);
  if (state.stopping) return;
  $('#progressText').textContent = `${event.phase === 'Scoring' ? 'Scoring round' : 'Round'} ${event.epoch} of ${event.epochs} · ${percent}%` +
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
    state.browserControl.postMessage({type:'stop'});
    const worker = state.browserControl;
    setTimeout(() => {
      if (state.browserControl === worker) failTraining('Training stopped.');
    }, 8000);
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
  let serverStarted = false;
  state.abort = {abort() {
    if (serverStarted && !controller.signal.aborted) sendStop(trainId);
    controller.abort();
  }};
  state.training = true;
  $('#progressFill').style.width = '0%';
  $('#progressText').textContent = 'Checking your layers…';
  updateTrainButtons();
  say('Checking that your layers fit the data…');
  $('#runStatus').className = 'status-chip training';
  $('#runStatus').innerHTML = '<span></span> Checking';
  try {
    const {project, ...spec} = modelJSON();
    const check = await checkShapes(controller.signal, spec);
    if (controller.signal.aborted) return;
    if (!check.ok) throw new BackendError(check.message);
    const budget = Math.min(2048, (navigator.deviceMemory || 4) * 256) * MiB;
    if (check.bytes > budget) throw new BackendError('This model may use too much memory. Try fewer outputs, earlier pooling or a smaller batch.');
    $('#progressText').textContent = 'Getting ready on this device…';
    $('#runStatus').innerHTML = '<span></span> Training';
    $('#chartPlaceholder').style.display = 'none';
    $('#resultsChart').style.display = 'block';
    let finished = false;
    const handle = event => {
      if (event.type === 'phase' && !state.stopping) $('#progressText').textContent = event.message;
      else if (event.type === 'epoch') showEpoch(event);
      else if (event.type === 'progress') showProgress(event);
      else if (event.type === 'error') throw new BackendError(event.message);
      else if (event.type === 'done') { finishTraining(event); finished = true; }
    };
    if (check.bytes && window.NEUROLAB_BROWSER_TRAINING !== false) {
      if (await trainLocally(spec, check.bytes, controller.signal, handle)) return;
      if (controller.signal.aborted) return;
    }
    // Avoid sending a large job to the shared, memory-constrained server.
    if (check.serverBytes > 64 * MiB && API.startsWith('https://neurolab-q5z3.onrender.com'))
      throw new BackendError('This device could not run the model and it is too large for the server. Try a smaller batch or fewer layers.');
    say('Training on the NeuroLab server…');
    serverStarted = true;
    state.streaming = true;
    state.trainStart = performance.now();
    $('#progressText').textContent = 'Connecting to the training server…';
    const response = await postJSON('/train', {...spec, train_id:trainId}, controller.signal);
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
  } catch (error) {
    if (controller.signal.aborted || error.name === 'AbortError') return;      // the student edited their blocks mid-run
    failTraining(error instanceof BackendError ? error.message
      : `I can't reach the training server at ${API}. Is it running?`);
  }
}

// ---- Test panel -------------------------------------------------------------
function fillExample() {
  clearProbabilities();
  const run = state.run;
  const fields = $('#testFields');
  if (run.image) {
    fields.innerHTML = `<img id="samplePreview" alt="Test image ${state.example + 1} of ${run.examples.length}" src="${sampleImage(run, state.example)}">
      <p class="sample-count">Image ${state.example + 1} of ${run.examples.length}</p>`;
  } else {
    fields.innerHTML = run.fields.map((name, i) =>
      `<label>${escapeHTML(name)}<input type="number" step="any" required value="${run.examples[state.example][i]}"></label>`).join('');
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
    return run.dataset === 'housing' ? `$${Math.round(Number(value)).toLocaleString('en-US')}` : Number(value).toFixed(2);   // prices in dollars
  }
  return run.names?.[value] ?? `class ${value}`;
}

async function testModel() {
  const run = state.run;
  if (!state.hasResults || !run || !$('#testInputs').reportValidity()) return;
  const body = {run_id: run.id};
  let known = false;                              // are these the untouched held-out example?
  if (run.image) {
    body.sample = run.examples[state.example];
    known = true;
  } else {
    body.values = $$('#testFields input').map(field => field.valueAsNumber);
    known = body.values.every((v, i) => v === run.examples[state.example][i]);
  }
  try {
    const result = run.browser ? await predictLocally(run.worker, body)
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
    say(error instanceof BackendError ? error.message
      : run.browser ? `I couldn't test the model: ${error.message || error}`
      : `I can't reach the training server at ${API}. Is it running?`);
  }
  $('.panel-scroll').scrollTop = 0;
}
