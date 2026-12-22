// Load the actual classic-worker scripts without a browser or an external CDN.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const root = path.resolve(__dirname, '..');

for (const [dataset,large,features,outputs] of [
  ['iris',false,4,3], ['iris',true,4,3], ['mnist',true,784,10], ['catsdogs',true,12288,2]
]) test('worker trains and predicts on '+dataset+' with '+(large?'WASM':'CPU'), {timeout:60000}, async () => {
  const image = dataset !== 'iris';
  const location = new URL('https://example.org/neurolab/training-worker.js?v=hybrid1');
  function file(url) {
    const pathname = new URL(url,location).pathname;
    assert.ok(pathname.startsWith('/neurolab/'));
    return fs.readFileSync(path.join(root,pathname.slice('/neurolab/'.length)));
  }
  const events = [];
  let finish;
  const done = new Promise(resolve=>{finish=resolve;});
  const ctx = vm.createContext({
    console, location, WorkerGlobalScope:class {}, navigator:{userAgent:'Worker'}, URL, performance, setTimeout,clearTimeout,
    TextEncoder, TextDecoder, fetch:async url=>new Response(file(url),{headers:{'Content-Type':'application/wasm'}}),
    importScripts(...urls) {
      for (const url of urls) vm.runInContext(file(url).toString(),ctx,{filename:url});
    },
    postMessage(event) {
      events.push(event);
      if (!image && event.type==='progress') ctx.onmessage({data:{type:'stop'}});
      if (['done','error','unavailable'].includes(event.type)) finish(event);
    }
  });
  vm.runInContext("self = globalThis; importScripts('training-worker.js');",ctx);
  const spec = {task:image?'image':'classification',dataset,training:{epochs:image?1:3},
    model:[{type:'Linear',params:{in_features:features,out_features:outputs}}]};
  if (image) spec.model.unshift({type:'Flatten'});
  ctx.onmessage({data:{type:'train',spec,large}});
  const result = await done;
  assert.equal(result.type,'done',result.message);
  assert.equal(events.filter(e=>e.type==='device').at(-1).backend,large?'wasm':'cpu');
  assert.equal(result.stopped,!image);
  assert.ok(Number.isFinite(result.loss));
  let prediction;
  const body = image ? {sample:result.examples[0]} : {values:result.examples[0]};
  ctx.onmessage({data:{type:'predict',body}, ports:[{postMessage:x=>prediction=x}]});
  assert.equal(prediction.probabilities.length,outputs);
});
