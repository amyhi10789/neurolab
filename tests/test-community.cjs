const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function fixture(){
  const nodes = {};
  const $ = key => nodes[key] ??= {classList:{toggle(){}},addEventListener(){}};
  const saves = [];
  const context = vm.createContext({$,structuredClone,clearTimeout,
    state:{community:'published',projectId:null,task:'image',stacks:[{blocks:[{type:'flatten'}]}]},
    account:null,switchingAccount:false,uid:()=>'copy',canvasView:()=>({}),modelJSON:()=>({}),
    showToast(){},writeProject:async(_,project)=>saves.push(project),
    selectTask(task,project){Object.assign(context.state,{community:null,projectId:project.id,stacks:project.stacks});
      $('#projectTitle').value=project.title;
      run('saveProject()');}});
  const run = source => vm.runInContext(source,context);
  run(fs.readFileSync(__dirname+'/../projects.js','utf8'));
  $('#projectTitle').value='Original';
  return {run,$,saves,context};
}
test('viewing never autosaves, even after sign-in, and only members get a remix',()=>{
  const {run,$,saves,context}=fixture();
  run('updateSharing(); remixCommunity()');
  assert.equal($('#shareProject').hidden,true);
  assert.equal($('#projectTitle').readOnly,true);
  assert.equal($('#blockLibrary').inert,true);
  assert.equal(run('labRoute()'),'#/community/published');
  assert.equal(context.state.projectId,null);
  const original=context.state.stacks;
  run('account={}; updateSharing(); saveProject()');
  assert.equal(saves.length,0);
  assert.equal($('#shareProject').textContent,'Remix');
  run('remixCommunity()');
  assert.equal(saves.length,1);
  assert.equal(saves[0].id,'copy');
  assert.equal(saves[0].title,'Remix of Original');
  context.state.stacks[0].blocks.pop();
  assert.equal(original[0].blocks.length,1);
});
test('only members see Publish in an editable workspace',()=>{
  const {run,$}=fixture();
  run('state.community=null; state.projectId="mine"; updateSharing()');
  assert.equal($('#shareProject').hidden,true);
  run('account={}; updateSharing()');
  assert.equal($('#shareProject').hidden,false);
  assert.equal($('#shareProject').textContent,'Publish');
  assert.equal($('#projectTitle').readOnly,false);
  assert.equal($('#blockLibrary').inert,false);
});

test('homepage stops at ten across page boundaries, full gallery follows every cursor',async()=>{
  const {run,$,context}=fixture();
  const grid=$('#communityGrid');
  grid.replaceChildren=()=>{grid.children=[];};
  grid.append=card=>grid.children.push(card);
  context.document={createElement:()=>({dataset:{}})};
  context.taskArt={image:''};
  context.tasks={image:{color:'pink'}};
  context.escapeHTML=String;
  let all=false;
  $('#taskModal').classList.contains=()=>all;
  const calls=[];
  context.page=async(_, {after})=>{
    const n=Number(after);
    calls.push(n);
    return {items:Array.from({length:7},(_,i)=>({task:'image',title:'Project',username:'Creator',
      id:String(n*7+i).padStart(64,'0')})),next:n<2?String(n+1):''};
  };
  await run('communityRequest=page; loadCommunity()');
  assert.deepEqual(calls,[0,1]);
  assert.equal(grid.children.length,10);
  assert.match(grid.children[0].innerHTML,/@Creator/);
  all=true;
  await run('loadCommunity()');
  assert.equal(grid.children.length,21);
  assert.deepEqual(calls,[0,1,0,1,2]);
});
