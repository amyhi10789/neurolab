// Exercise palette blocks, snapping, dataset changes and the actual request JSON.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function builder() {
  const context = vm.createContext({
    window: {}, URL, location: {origin: 'http://localhost'},
    document: {baseURI:'http://localhost/', createElement:()=>({}), head:{append(){}}, querySelector: () => ({value: 'Image project'})}
  });
  const run = code => vm.runInContext(code, context);
  for (const file of ['workspace.js', 'training.js', 'app.js']) {
    run(fs.readFileSync(__dirname + '/../' + file, 'utf8').replace(/\binit\(\);\s*$/, ''));
  }
  run(`
    pushHistory = commitWorkspace = () => {};
    state.task = 'image';
    state.defaults = {epochs: 1, learning_rate: 0.001, optimizer: 'Adam'};
    const control = createBlock('control');
    const stack = {blocks: [createBlock('train'), control]};
    state.stacks = [stack];
    function add(...types) {
      for (const type of types) dropStack({moving: [createBlock(type)], snap: {stack, index: stack.blocks.length}});
    }
  `);
  return run;
}

for (const [type, initial] of Object.entries({conv2d: 3, convtranspose2d: 3, maxpool2d: 2, avgpool2d: 2})) test(type + ' mirrors the width but sends one kernel size', () => {
  const run = builder();
  run(`function outlineSVG() { return ""; } add("${type}"); const conv = stack.blocks.at(-1)`);
  assert.equal(run('conv.kernel_size'), initial);
  for (const size of [initial, 5]) {
    const html = run(`conv.kernel_size = ${size}; modelBlockHTML(conv, 2, stack.blocks)`);
    assert.match(html, new RegExp('data-param="kernel_size" type="number" value="' + size + '"'));
    assert.match(html, new RegExp('×</span>\\s*<input class="kernel-copy"[^>]*disabled[^>]*value="' + size + '"'));
    assert.equal(run('modelJSON().model[0].params.kernel_size'), size);
  }
});

test('Digit reader sample keeps its square convolution and pooling sizes', () => {
  const run = builder();
  run('state.stacks = sampleProject("image").stacks');
  assert.equal(run('trainingIssue()'), '');
  assert.equal(run('modelJSON().model[0].params.kernel_size'), 3);
  assert.equal(run('modelJSON().model[2].params.kernel_size'), 2);
});

test('GELU and ELU expose settings in both modes and pass edits to training and code', () => {
  const run = builder();
  run('function outlineSVG() { return ""; } add("gelu", "elu"); const [,,gelu,elu] = stack.blocks');
  assert.equal(run('gelu.approximate'), 'none');
  assert.equal(run('elu.alpha'), 1);
  run('gelu.approximate = "tanh"; elu.alpha = 1.5');
  for (const mode of ['simple', 'advanced']) {
    run(`state.mode = "${mode}"`);
    assert.match(run('modelBlockHTML(gelu, 2, stack.blocks)'), /data-param="approximate".*selected>tanh/);
    assert.match(run('modelBlockHTML(elu, 3, stack.blocks)'), /data-param="alpha" type="number" value="1.5"/);
    assert.equal(run('modelJSON().model[0].params.approximate'), 'tanh');
    assert.equal(run('modelJSON().model[1].params.alpha'), 1.5);
    assert.match(run('pytorchCode()'), /nn\.GELU\(approximate="tanh"\),\s+nn\.ELU\(alpha=1\.5\)/);
  }
});

test('LeakyReLU slope is editable and used in both modes for every task', () => {
  const run = builder();
  run('function outlineSVG() { return ""; } add("leakyrelu"); const layer = stack.blocks.at(-1)');
  assert.equal(run('layer.negative_slope'), 0.01);
  for (const task of ['image', 'classification', 'regression']) {
    for (const mode of ['simple', 'advanced']) {
      run(`state.task = "${task}"; state.mode = "${mode}"; layer.negative_slope = 0.15`);
      assert.match(run('modelBlockHTML(layer, 2, stack.blocks)'), /data-param="negative_slope" type="number" value="0.15"/);
      assert.equal(run('modelJSON().model[0].params.negative_slope'), 0.15);
      assert.match(run('pytorchCode()'), /nn\.LeakyReLU\(negative_slope=0\.15\)/);
    }
  }
});

test('Control snaps after a layer but the avatar explains how to fix it before training', () => {
  const run = builder();
  run(`
    stack.blocks.pop();
    stack.x = stack.y = 0;
    add('flatten', 'linear');
    document.querySelectorAll = () => [{children: stack.blocks.map((_, i) =>
      ({offsetTop: i * 50, offsetHeight: 52, offsetLeft: 0}))}];
    const targets = snapTargets(null, [control]);
  `);
  assert.equal(run('targets.map(t => t.index).join()'), '1,2,3');
  run('dropStack({moving:[control], snap:nearestSnap(targets, {x:0,y:100}, 240)}); placeDataset("mnist", control)');
  assert.match(run('trainingIssue()'), /orange .*under the Train event/);
  assert.match(run('let hint; say = message => hint = message; showSetupHint(); hint'), /orange .*under the Train event/);
  assert.doesNotMatch(run('pytorchCode()'), /optimizer.step/);
  assert.equal(run('snapTargets(null, [createBlock("control")]).length'), 0);
  assert.equal(run('modelJSON().model.map(l => l.type).join()'), 'Flatten,Linear');
  assert.match(run('pytorchCode()'), /nn\.Flatten\(\),\s+nn\.Linear\(in_features=784, out_features=10\)/);
  run('stack.blocks.splice(2, 1); stack.blocks.splice(1, 0, control)');
  assert.equal(run('trainingIssue()'), '');
});

test('PyTorch preview follows dataset, training settings, mode and shape edits', () => {
  const run = builder();
  run("add('flatten','linear'); placeDataset('catsdogs', control)");
  assert.match(run('pytorchCode()'), /in_features=12288, out_features=2\)/);
  run("state.mode='advanced'; control.optimizer='SGD'; control.batch_size=8; stack.blocks.at(-1).bias=false");
  const code = run('pytorchCode()');
  assert.match(code, /bias=False/);
  assert.match(code, /batch_size=8/);
  assert.match(code, /torch\.optim\.SGD/);
  run("add('unflatten')");
  assert.match(run('pytorchCode()'), /unflattened_size=\(16, 4, 4\)/);
});

test('Flatten is a separate image-only category containing both reshape blocks', () => {
  const run = builder();
  assert.equal(run("categories().includes('flatten')"), true);
  assert.equal(run("Object.keys(blockCatalog).filter(k => blockCatalog[k].category === 'flatten').join(',')"),
    'flatten,unflatten');
  for (const task of ['classification', 'regression']) {
    run(`state.task = "${task}"`);
    assert.equal(run("categories().includes('flatten')"), false);
    assert.equal(run("availableBlock(blockCatalog.unflatten)"), false);
  }
});

test('Image controls carry batch size from the palette to the training request', () => {
  const run = builder();
  run('function outlineSVG() { return ""; }');
  assert.equal(run('modelJSON().training.batch_size'), 32); // existing projects
  assert.match(run('controlHTML(control, "menu")'), /data-setting="batch_size"[^>]+value="32"/);
  run("state.defaults.batch_size = 16; stack.blocks[1] = createBlock('control')");
  for (const html of [run('controlHTML(state.defaults)'), run('controlHTML(stack.blocks[1], "menu")')]) {
    assert.match(html, /Train model on/);
    assert.match(html, /data-setting="batch_size"[^>]+value="16"/);
    assert.match(html, /aria-label="Explain batch size"/);
  }
  assert.equal(run('modelJSON().training.batch_size'), 16);
  for (const task of ['classification', 'regression']) {
    run(`state.task = "${task}"`);
    assert.doesNotMatch(run('controlHTML(state.defaults)'), /Batch size/);
    assert.doesNotMatch(run('controlHTML(stack.blocks[1], "menu")'), /Batch size/);
    assert.equal(run('"batch_size" in modelJSON().training'), false);
  }
});

test('Cats vs Dogs with the dataset selected before adding layers', () => {
  const run = builder();
  run("placeDataset('catsdogs', control); add('flatten', 'linear')");
  assert.equal(run('trainingIssue()'), '');
  assert.equal(run('modelJSON().dataset'), 'catsdogs');
  assert.deepEqual(JSON.parse(run('JSON.stringify(modelJSON().model)')), [
    {type: 'Flatten', params: {}},
    {type: 'Linear', params: {in_features: 12288, out_features: 2}}
  ]);
  run("placeDataset('mnist', control)");
  assert.equal(run('modelJSON().model[1].params.in_features'), 784);
  assert.equal(run('modelJSON().model[1].params.out_features'), 10);
});

test('Switching an existing convolution stack updates channels and image dimensions', () => {
  const run = builder();
  run("add('conv2d', 'relu', 'maxpool2d', 'flatten', 'linear'); placeDataset('mnist', control)");
  assert.equal(run('modelJSON().model[4].params.in_features'), 2704);
  run("placeDataset('catsdogs', control)");
  assert.equal(run('modelJSON().model[0].params.in_channels'), 3);
  assert.equal(run('modelJSON().model[4].params.in_features'), 15376);
  assert.equal(run('modelJSON().model[4].params.out_features'), 2);
  run("stack.blocks.at(-1).in_features = 123; placeDataset('mnist', control)");
  assert.equal(run('modelJSON().model[4].params.in_features'), 123);
});
