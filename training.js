// Control fields live on the block. The palette sets defaults for new copies.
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

function controlHTML(settings, menu = '') {
  const palette = !menu;
  const dataset = findDataset(settings.dataset);
  const optimizers = ['Adam', 'AdamW', 'SGD', 'RMSprop'].map(name =>
    `<option ${name === settings.optimizer ? 'selected' : ''}>${name}</option>`).join('');
  return `<div class="piece control-block ${palette ? 'palette-block' : ''}" style="--piece:${categoryMeta.control.color}"
    ${palette ? 'data-block-type="control"' : `tabindex="0" data-block-id="${settings.id}"`}>
    ${outlineSVG('control')}
    <div class="control-title">
      ${palette ? '<button type="button" class="add-block" data-add-block="control" aria-label="Add Train model with">Train model with</button>' : '<strong>Train model with</strong>'}
      <button type="button" class="help" ${palette ? 'data-palette-help' : 'data-block-help'}="control" aria-label="Explain training controls">?</button>
    </div>
    <div class="dataset-slot" ${palette ? '' : `data-control-id="${settings.id}"`}>
      ${dataset ? datasetHTML(dataset) : palette ? '' :
        '<button type="button" class="empty-slot" aria-label="Choose a dataset" title="Drag a dataset here or click to browse datasets"></button>'}
    </div>
    <div class="control-fields">
      <label>Epochs<input data-setting="epochs" type="number" min="1" max="500" step="1" required value="${settings.epochs}"></label>
      <label>Learning rate<input data-setting="learning_rate" type="number" min="0.00001" max="1" step="any" required value="${settings.learning_rate}"></label>
      <label>Optimizer<select data-setting="optimizer">${optimizers}</select></label>
    </div>
    ${menu}
  </div>`;
}

function bindTraining() {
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
      field.value = settings[key];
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
    state.example = (state.example + 1) % state.demo.examples.length;
    fillExample();
    say('New example ready! Press Test to see my prediction.');
  });
  $('#testInputs').addEventListener('submit', event => { event.preventDefault(); testModel(); });
  $('#testInputs').addEventListener('change', event => {
    if (event.target.id === 'sampleImage') state.example = Number(event.target.value);
  });
  $('#testInputs').addEventListener('input', () => say('Press Test to try those values!'));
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
    return 'Snap one orange “Train model with” block directly under the Train event.';
  }
  if (!findDataset(controls[0].dataset)) return 'Drag a block from Datasets into the blank slot on the orange block.';
  if (!modelLayers().length) return 'Snap a layer into the orange opening.';
  return '';
}

function updateTrainButtons() {
  const issue = trainingIssue();
  const button = $('#trainButton');
  button.disabled = state.training || !!issue;
  button.title = issue;
}

function showSetupHint() {
  if (state.training || state.hasResults) return;
  const issue = trainingIssue();
  if (issue) return say(issue);
  say(`Ready to try ${findDataset(trainingSettings().dataset).name}? Press Train model!`);
}

// Small illustrative training examples, kept local so the prototype runs offline.
// Each numerical row ends with its class index or regression target.
const examples = {
  penguins: {
    fields: ['Bill length (mm)', 'Bill depth (mm)', 'Flipper (mm)', 'Mass (g)'],
    labels: ['Adélie', 'Chinstrap', 'Gentoo'],
    rows: [[39,18,190,3700,0],[49,19,196,3750,1],[47,15,217,5150,2],
      [37,17,182,3300,0],[51,20,202,3950,1],[50,16,222,5500,2]]
  },
  titanic: {
    fields: ['Age', 'Class (1–3)', 'Fare'],
    labels: ['Did not survive', 'Survived'],
    rows: [[24,3,8,0],[8,1,92,1],[55,2,19,0],[31,1,75,1],[62,3,9,0],[12,2,30,1]]
  },
  cancer: {
    fields: ['Sample radius', 'Sample texture', 'Sample area'],
    labels: ['Class A', 'Class B'],
    rows: [[10,14,310,0],[21,25,1400,1],[12,15,460,0],[18,22,1020,1]]
  },
  housing: {
    fields: ['Income ($10k)', 'House age (yr)', 'Avg. rooms'],
    rows: [[3,32,4,135000],[9,10,7,448000],[4,16,5,218000],[7,35,6,313000],[2,20,3,97000],[6,12,6,309000]],
    format: value => '$' + Math.max(0,Math.round(value)).toLocaleString('en-US')
  },
  wine: {
    fields: ['Alcohol (%)', 'Acidity', 'Sulphates'],
    rows: [[9,0.7,0.4,4],[13,0.2,0.8,8],[10,0.5,0.6,6],[12,0.3,0.7,7],[11,0.6,0.5,5]],
    format: value => `${Math.max(0,Math.min(10,value)).toFixed(1)} / 10`
  },
  students: {
    fields: ['Study hours', 'Previous score', 'Sleep hours', 'Practice tests'],
    rows: [[3,50,6,2,46],[8,94,8,9,96],[5,71,7,4,69],[7,80,6,5,79],[2,43,5,1,34],[6,74,8,8,77]],
    format: value => `${Math.max(0,Math.min(100,value)).toFixed(1)} / 100`
  }
};

function imageExamples(id) {
  const digits = id === 'mnist';
  const symbols = digits ? Array.from('0123456789') : ['✈️','🚗','🐦','🐱','🦌','🐶','🐸','🐴','🚢','🚚'];
  const labels = digits ? symbols : ['Airplane','Car','Bird','Cat','Deer','Dog','Frog','Horse','Ship','Truck'];
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 12;
  const ctx = canvas.getContext('2d');
  ctx.font = digits ? 'bold 11px sans-serif' : '10px "Segoe UI Emoji", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const rows = symbols.map((symbol, index) => {
    ctx.clearRect(0, 0, 12, 12);
    ctx.fillText(symbol, 6, 6);
    const pixels = ctx.getImageData(0, 0, 12, 12).data;
    const values = [];
    for (let i = 0; i < pixels.length; i += 4) {
      values.push(pixels[i+3] / 255 * (1 - (pixels[i] + pixels[i+1] + pixels[i+2]) / 1020));
    }
    return [...values, index];
  });
  return {symbols, labels, rows};
}

// Fit a tiny linear or softmax demo to standardized examples. These are not
// PyTorch weights. The student's layer list is stored separately in modelJSON.
function createDemo(settings) {
  const spec = examples[settings.dataset] || imageExamples(settings.dataset);
  const rows = spec.rows;
  const mean = items => items.reduce((a,b) => a+b, 0) / items.length;
  const centers = rows[0].map((_, i) => mean(rows.map(r => r[i])));
  const scales = centers.map((m,i) => Math.sqrt(mean(rows.map(r => (r[i]-m)**2))) || 1);
  const normalize = values => [...values.map((v,i) => (v-centers[i])/scales[i]), 1];
  const input = rows.map(r => r.slice(0,-1));
  const features = input.map(normalize);
  const targets = rows.map(r => spec.labels ? r.at(-1) : (r.at(-1)-centers.at(-1))/scales.at(-1));
  const classes = spec.labels?.length || 1;
  const matrix = () => Array.from({length: classes}, () => new Float64Array(centers.length));
  const weights = matrix(), velocity = matrix(), variance = matrix();
  let step = 0;
  function forward(x) {
    const scores = weights.map(w => w.reduce((sum, a, j) => sum + a*x[j], 0));
    if (!spec.labels) return scores;
    const max = Math.max(...scores);
    const exp = scores.map(s => Math.exp(s-max));
    const total = exp.reduce((a,b) => a+b, 0);
    return exp.map(p => p/total);
  }
  const winner = scores => scores.indexOf(Math.max(...scores));
  function epoch() {
    const rate = settings.learning_rate;
    const method = settings.optimizer;
    for (let i = 0; i < rows.length; i++) {
      const x = features[i], scores = forward(x);
      step++;
      weights.forEach((w,k) => {
        const error = scores[k] - (spec.labels ? Number(targets[i] === k) : targets[i]);
        for (let j = 0; j < w.length; j++) {
          const g = Math.max(-5, Math.min(5, error*x[j]));
          let change = g;
          if (method === 'RMSprop') {
            variance[k][j] = .99*variance[k][j] + .01*g*g;
            change /= Math.sqrt(variance[k][j]) + 1e-8;
          } else if (method !== 'SGD') {
            velocity[k][j] = .9*velocity[k][j] + .1*g;
            variance[k][j] = .999*variance[k][j] + .001*g*g;
            change = (velocity[k][j]/(1-.9**step)) / (Math.sqrt(variance[k][j]/(1-.999**step)) + 1e-8);
            if (method === 'AdamW') change += .01*w[j];
          }
          w[j] -= rate*change;
        }
      });
    }
    const scores = features.map(forward);
    const loss = mean(scores.map((s,i) => spec.labels ? -Math.log(Math.max(1e-9,s[targets[i]])) : (s[0]-targets[i])**2));
    const metric = spec.labels ? mean(scores.map((s,i) => Number(winner(s) === targets[i]))) : 1-loss;
    return {loss, metric};
  }
  function predict(values) {
    const scores = forward(normalize(values));
    if (!spec.labels) return spec.format(scores[0]*scales.at(-1)+centers.at(-1));
    return spec.labels[winner(scores)];
  }
  return {spec, examples: input, epoch, predict};
}

function fillExample() {
  const {spec, examples} = state.demo;
  const fields = $('#testFields');
  if (spec.symbols) {
    fields.innerHTML = `<label>Sample image<select id="sampleImage">${spec.symbols.map((symbol,i) =>
      `<option value="${i}" ${state.example === i ? 'selected' : ''}>${symbol}</option>`).join('')}</select></label>`;
  } else {
    fields.innerHTML = spec.fields.map((name,i) =>
      `<label>${name}<input type="number" step="any" min="0" max="100000" required value="${examples[state.example][i]}"></label>`).join('');
  }
}

function testModel() {
  if (!state.hasResults || !$('#testInputs').reportValidity()) return;
  const values = state.demo.spec.symbols ? state.demo.examples[state.example] :
    $$('#testFields input').map(field => field.valueAsNumber);
  say(`My demo prediction is ${state.demo.predict(values)}.`);
  $('.panel-scroll').scrollTop = 0;
}

function trainModel() {
  if (state.training) return;
  $('.panel-scroll').scrollTop = 0;
  const issue = trainingIssue();
  if (issue) return say(issue);
  resetResults();
  const settings = trainingSettings();
  const epochs = Math.max(1, Math.min(500, Math.round(settings.epochs) || 20));
  state.demo = createDemo(settings);
  state.training = true;
  say('Training model…');
  updateTrainButtons();
  $('#trainButton span').textContent = 'Training…';
  $('#runStatus').className = 'status-chip training';
  $('#runStatus').innerHTML = '<span></span> Training';
  $('#chartPlaceholder').style.display = 'none';
  $('#resultsChart').style.display = 'block';
  const started = performance.now();
  const batch = Math.ceil(epochs / 30);
  state.trainingTimer = setInterval(() => {
    for (let i = 0; i < batch && state.chart.loss.length < epochs; i++) {
      const {loss, metric} = state.demo.epoch();
      state.chart.loss.push(loss);
      state.chart.metric.push(metric);
    }
    drawChart($('#chartMetric').value);
    const metric = state.chart.metric.at(-1);
    $('#primaryMetric').textContent = state.task === 'regression' ? metric.toFixed(2) : `${Math.round(metric*100)}%`;
    $('#lossMetric').textContent = state.chart.loss.at(-1).toFixed(3);
    if (state.chart.loss.length < epochs) return;
    clearInterval(state.trainingTimer);
    state.trainingTimer = null;
    state.training = false;
    state.hasResults = true;
    $('#timeMetric').textContent = `${((performance.now()-started)/1000).toFixed(1)}s`;
    updateTrainButtons();
    $('#trainButton span').textContent = 'Train again';
    $('#testButton').disabled = false;
    $('#runStatus').className = 'status-chip done';
    $('#runStatus').innerHTML = '<span></span> Trained';
    state.example = 0;
    fillExample();
    $('#testInputs').hidden = false;
    say('Training complete! Try some inputs and test your model.');
  }, Math.max(90, Math.ceil(750 / epochs)));
}
