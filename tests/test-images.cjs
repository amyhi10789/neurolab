// Exercise palette blocks, snapping, dataset changes and the actual request JSON.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function builder() {
  const context = vm.createContext({
    window: {}, location: {origin: 'http://localhost'},
    document: {querySelector: () => ({value: 'Image project'})}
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
