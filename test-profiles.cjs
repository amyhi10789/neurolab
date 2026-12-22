const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const script = fs.readFileSync(__dirname + '/profile.js', 'utf8');

function fixture() {
  const nodes = {}, events = {}, calls = [];
  const $ = id => nodes[id] ??= {
    value:'', classList:{toggle(){}}, focus(){}, reset(){},
    showModal(){this.open=true;}, close(){this.open=false;events[id+'close']?.();},
    addEventListener(name, fn){events[id+name]=fn;}
  };
  $('#settingsForm').elements = {firstName:$('first'),lastName:$('last'),birthday:$('birthday'),
    email:$('email'),password:$('password')};
  $('#actionForm').elements = {password:$('password'),repeat:$('repeat')};
  const profile = {firstName:'Test',lastName:'Learner',birthday:'2010-01-01',family:true,ready:false,email:''};
  const context = vm.createContext({
    $, $$: () => [$('#settingsButton')], URLSearchParams, document:{},
    location:{pathname:'/',search:'?account=reset',hash:'#'+'a'.repeat(43)},
    history:{replaceState(){}}, window:{addEventListener(name,fn){events[name]=fn;}},
    setTimeout(){}, clearTimeout(){}, ageOnDate:()=>13,accountMessage:e=>e.message,
    account:{getIdToken:async fresh=>fresh?'recent':'session', email:'sample@example.org'},
    signupRequest:async(action,data)=>{
      calls.push({action,data});
      return action==='profile' ? {...profile} : {message:'Saved'};
    },
    sdk:{reload:async()=>{},EmailAuthProvider:{credential:()=>({})},
      reauthenticateWithCredential:async()=>{events.verified=true;}}
  });
  vm.runInContext(script,context);
  return { $,calls,events,profile,run:code=>vm.runInContext(code,context) };
}

test('the age banner stays until verification and a child cannot edit the recovery address',async()=>{
  const {run,profile,$}=fixture();
  const settings=run('initProfileSettings(()=>({sdk}))');
  await settings.refresh();
  assert.equal($('#emailBanner').hidden,true);
  await $('#bannerAction').onclick();
  assert.equal($('email').disabled,true);
  profile.ready=true;
  await settings.refresh();
  assert.equal($('#emailBanner').hidden,false);
  $('#settingsDialog').close();
  await settings.refresh();
  assert.equal($('#emailBanner').hidden,false);
  await $('#bannerAction').onclick();
  assert.equal($('email').disabled,false);
  assert.match($('#contactCaption').textContent,/personal email/i);
  profile.family=profile.ready=false;
  profile.email='verified@example.org';
  await settings.refresh();
  assert.equal($('#emailBanner').hidden,true);
});

test('profile edit reauthenticates and submits a fresh token without sending the password',async()=>{
  const {run,profile,events,calls,$}=fixture();
  profile.family=false;
  run('initProfileSettings(()=>({sdk}))');
  await events['#settingsButtonclick']();
  $('first').value='Sam';
  $('password').value='sample password';
  await events['#settingsFormsubmit']({preventDefault(){}});
  const edit=calls.find(c=>c.action==='edit');
  assert.ok(events.verified);
  assert.equal(edit.data.firstName,'Sam');
  assert.equal(edit.data.token,'recent');
  assert.ok(!('password' in edit.data));
  assert.equal($('password').value,'');
});

test('opening a reset link does nothing until both passwords match',async()=>{
  const {run,$,calls}=fixture();
  run('initAccountAction()');
  const submit=()=>$('#actionForm').onsubmit({preventDefault(){}});
  assert.equal(calls.length,0);
  $('password').value='test password';
  $('repeat').value='other password';
  await submit();
  assert.equal(calls.length,0);
  $('repeat').value=$('password').value;
  await submit(); await submit();
  assert.equal(calls.length,1);
  assert.equal(calls[0].data.action,'reset');
  assert.equal($('#actionHome').href,'/#/login');
});
