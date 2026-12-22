const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
globalThis.tf = require('../vendor/tf.min.js');
const trainer = vm.runInThisContext(fs.readFileSync(path.join(root,'browser-trainer.js'),'utf8')+'\nBrowserTrainer');
global.fetch = async url => {
  const bytes = fs.readFileSync(path.join(root,url));
  return {ok:true, json:()=>JSON.parse(bytes), arrayBuffer:()=>bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset+bytes.length)};
};
const layer = (type, params = {}) => ({type, params});
const linear = (in_features,out_features) => layer('Linear',{in_features,out_features});
const ids = ['iris','penguins','titanic','students','housing','mnist','catsdogs'];
for (const [i,id] of ids.entries()) test('train and predict on '+id, async () => {
  await tf.setBackend('cpu');
  const data = await trainer.loadDataset(id);
  const input = data.shape || data.features.length;
  const task = data.shape ? 'image' : data.classes ? 'classification' : 'regression';
  const model = data.shape ? [
    layer('Conv2d',{in_channels:input[0],out_channels:2,kernel_size:3,padding:1,stride:2}),
    layer('BatchNorm2d',{num_features:2}), layer('ReLU'), layer('MaxPool2d',{kernel_size:2}),
    layer('ConvTranspose2d',{in_channels:2,out_channels:3,kernel_size:3,padding:1,stride:2,bias:false}),
    layer('AvgPool2d',{kernel_size:2}), layer('Dropout2d',{p:0.2}),
    layer('AdaptiveAvgPool2d',{output_size:[3,2]}), layer('Flatten'),
    layer('Unflatten',{dim:1,unflattened_size:[3,3,2]}),layer('Flatten'),linear(18,data.outputs)
  ] : [
    linear(input,16), layer('Identity'),layer('BatchNorm1d',{num_features:16}),
    layer('LeakyReLU',{negative_slope:0.15}),layer('Sigmoid'),layer('Tanh'),
    layer('GELU',{approximate:i%2?'none':'tanh'}),layer('ELU',{alpha:0.5}),
    layer('LayerNorm',{normalized_shape:16}),layer('Dropout',{p:0.1}),linear(16,data.outputs)
  ];
  if (data.classes) model.push(layer('Softmax',{dim:-1}));
  const spec = {task,model,dataset:id,mode:'advanced',training:{epochs:2,batch_size:4,optimizer:['Adam','RMSprop','SGD','AdamW'][i%4]}};
  assert.equal(trainer.checkShapes(spec,input,data.outputs).ok,true);
  if (id !== 'iris') {
    data.y_train = data.y_train.slice(0,8);
    data.y_test = data.y_test.slice(0,4);
    data.examples = [1,0];
  }
  const events = [];
  for await (const event of trainer.train(spec,data,{})) events.push(event);
  assert.equal(events.filter(e=>e.type==='epoch').length,2);
  const done = events.at(-1);
  assert.equal(done.type,'done');
  assert.ok(Number.isFinite(done.metric) && Number.isFinite(done.loss));
  if (data.shape) assert.equal(done.pixels[0].length,input[0]*input[1]*input[2]);
  const result = trainer.predict(data.shape ? {sample:done.examples[0]} : {values:done.examples[0]});
  if (data.classes) assert.ok(Math.abs(result.probabilities.reduce((a,b)=>a+b)-1)<0.0001);
  else assert.ok(Number.isFinite(result.value));
  trainer.forget();
  assert.equal(tf.memory().numTensors,0);
});

test('large models train in Advanced and still check their output size',async()=> {
  const spec = {mode:'simple',task:'image',training:{batch_size:2,epochs:1},
    model:[layer('Flatten'),linear(12288,128),linear(128,2)]};
  assert.equal(trainer.checkShapes(spec,[3,64,64],2).ok,false);
  spec.mode = 'advanced';
  assert.ok(trainer.checkShapes(spec,[3,64,64],2).total > 1500000);
  assert.equal(trainer.checkShapes(spec,[3,64,64],3).ok,false);
  const data = await trainer.loadDataset('catsdogs');
  data.y_train = data.y_train.slice(0,2);
  data.y_test = data.y_test.slice(0,2);
  data.examples = [0,1];
  let result;
  for await (const event of trainer.train(spec,data,{})) result = event;
  assert.equal(result.type,'done');
  assert.ok(Number.isFinite(result.loss));
  assert.equal(trainer.predict({sample:1}).probabilities.length,2);
  trainer.forget();
  assert.equal(tf.memory().numTensors,0);
});
