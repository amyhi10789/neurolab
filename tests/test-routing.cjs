const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

async function route(outcome, width = 8) {
  const calls = [];
  const state = {};
  const context = vm.createContext({
    location:{origin:'https://amyhi10789.github.io'}, window:{}, navigator:{},
    AbortController, TextDecoder, performance, state,
    $:()=>({style:{}}), resetResults(){}, calls,
    spec:{dataset:'iris',task:'classification',mode:'advanced',training:{},project:'private',
      model:[{type:'Linear',params:{in_features:4,out_features:width}},
        {type:'Linear',params:{in_features:width,out_features:3}}]},
    Worker:class {
      postMessage({spec}) {
        calls.push('worker');
        assert.equal(spec.project,undefined);
        queueMicrotask(()=>{
          if (outcome === 'abort') return state.abort.abort();
          if (outcome === 'progress') this.onmessage({data:{type:'progress'}});
          this.onmessage({data:{type:outcome==='progress'?'unavailable':outcome,message:'bad model'}});
        });
      }
      terminate(){calls.push('terminated');}
    },
    fetch:async (url, request)=>{
      assert.equal(JSON.parse(request.body).project,undefined);
      calls.push(url);
      return new Response(JSON.stringify({type:'done'})+'\n');
    }
  });
  for (const name of ['browser-trainer.js','training.js'])
    vm.runInContext(fs.readFileSync(__dirname+'/../'+name,'utf8'),context);
  await vm.runInContext(`
    modelJSON = () => spec;
    findDataset = () => ({inputs:4,outputs:3});
    trainingIssue = () => '';
    say = updateTrainButtons = () => {};
    showProgress = () => {};
    finishTraining = event => calls.push(event.worker ? 'local' : 'server');
    failTraining = error => calls.push(error);
    trainModel()
  `,context);
  return calls;
}

test('a local run keeps its worker for testing',async()=>{
  assert.deepEqual(await route('done'),['worker','local']);
});
test('only a startup failure falls back to the hosted server',async()=>{
  assert.deepEqual(await route('unavailable'),['worker','terminated','https://neurolab-q5z3.onrender.com/train','server']);
  assert.deepEqual(await route('abort'),['worker','terminated']);
  assert.deepEqual(await route('error'),['worker','terminated','bad model']);
  assert.match((await route('progress')).at(-1),/stopped on this device/);
  assert.match((await route('unavailable',90000)).at(-1),/too large for the server/);
});
