// One worker per run. Keep it alive for Test until the student edits the model.
'use strict';
importScripts('browser-trainer.js?v=hybrid1', 'vendor/tf.min.js');

const control = {stop:false, report: event => postMessage(event)};
async function train(spec, large) {
  postMessage({type:'phase', message:'Loading the dataset on this device…'});
  const data = await BrowserTrainer.loadDataset(spec.dataset);
  const devices = [];
  if (large || data.shape) {
    if (self.navigator.gpu) devices.push('webgpu');
    // WASM lacks the filter gradients needed to train convolutions.
    if (spec.model.some(layer => layer.type.startsWith('Conv'))) {
      if (self.OffscreenCanvas) devices.push('webgl');
    } else devices.push('wasm');
  }
  devices.push('cpu');
  let started = false;
  for (const device of devices) {
    try {
      if (device === 'webgpu') importScripts('vendor/tf-backend-webgpu.min.js');
      if (device === 'wasm') {
        importScripts('vendor/tf-backend-wasm.min.js');
        tf.wasm.setWasmPaths(new URL('vendor/', self.location.href).href);
      }
      if (!await tf.setBackend(device)) continue;
      await tf.ready();
      for await (const event of BrowserTrainer.train(spec, data, control)) {
        if (event.type !== 'device') started = true;
        postMessage(event);
      }
      return;
    } catch (error) {
      if (error instanceof BrowserTrainer.ModelProblem || started || device === 'cpu') throw error;
      if (tf.findBackend(device)) {
        tf.disposeVariables();
        tf.removeBackend(device);
      }
    }
  }
  throw new BrowserTrainer.BrowserUnavailable('No local training engine is available.');
}

self.onmessage = ({data, ports}) => {
  if (data.type === 'stop') control.stop = true;
  if (data.type === 'train') train(data.spec, data.large).catch(error => {
    postMessage({type:error instanceof BrowserTrainer.ModelProblem ? 'error' : 'unavailable', message:error.message});
  });
  if (data.type === 'predict') {
    try { ports[0].postMessage(BrowserTrainer.predict(data.body)); }
    catch (error) { ports[0].postMessage({error:error.message}); }
  }
};
