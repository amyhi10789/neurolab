// Run with node --test tests/test-accounts.cjs. No real passwords or network requests.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const read = file => fs.readFileSync(__dirname + '/../' + file, 'utf8');

test('controls wired before account startup exist in the real page', () => {
  // The mock DOM below would silently create a missing control.
  const html = read('index.html');
  const app = read('app.js');
  const bindings = app.slice(app.indexOf('function bindEvents()'), app.indexOf('async function init()'));
  for (const [, id] of bindings.matchAll(/\$\(['"]#([\w-]+)['"]\)\.(?:addEventListener|onclick)/g)) {
    assert.ok(html.includes('id="' + id + '"'), 'Missing startup control #' + id);
  }
});

async function fixture({hash='', search='', configured=true, restored=false, approved=false, storage=new Map(), withSettings=false}={}) {
  const events = {}, nodes = {}, requests = [];
  const $ = id => nodes[id] ??= {
    value: '', classList: {add(){}, remove(){}, toggle(){}}, focus(){}, reset(){},
    setAttribute(name,value){ this[name]=value; }, removeAttribute(name){ delete this[name]; },
    showModal(){ this.open = true; }, close(){ this.open = false; },
    addEventListener(type, fn){ events[id + type] = fn; }
  };
  $('#accountForm').elements = {guardian:$('guardian'), firstName: $('firstName'), lastName: $('lastName'), birthday: $('birthday'), username: $('username'), email: $('email'), password: $('password')};
  const user = {getIdTokenResult:async()=>({claims:{familyApproved:approved}}),uid:'uid1',email:'test@example.org',getIdToken:async()=>user.token,token:'token'};
  const auth = {currentUser:restored ? user : null};
  const sdk = {
    onAuthStateChanged(_,callback){events.authChange = callback;},
    async signOut(){auth.currentUser=null;events.authChange(null);},

    async signInWithEmailAndPassword(_,address,password){
      events.login=true;
      if(events.firstLogin && !events.provisioned) throw Object.assign(new Error(),{code:'auth/invalid-credential'});
      return {user};
    },
    async updateProfile(user,fields){Object.assign(user,fields);},
    async sendPasswordResetEmail(){events.reset=true;}
  };
  $('#accountPage').hidden = true;
  $('#settingsPage').hidden = true;
  $('#settingsForm').elements = $('#accountForm').elements;
  const location = {hash,pathname:'/',search,reload(){events.logout=true;}};
  const entries=[{hash,state:null}];
  let cursor=0;
  function travel(amount) {
    const item=entries[cursor+amount];
    if(!item)return;
    cursor+=amount;history.state=item.state;location.hash=item.hash;events.popstate();
  }
  const history = {
    replaceState(state,_,path){this.state=state;location.hash=path.includes('#') ? path.slice(path.indexOf('#')) : '';entries[cursor]={hash:location.hash,state};},
    pushState(state,_,path){entries.splice(++cursor);this.replaceState(state,_,path);},
    go:travel,back(){travel(-1);},forward(){travel(1);}
  };
  function navigate(hash) {
    history.pushState({fromLab:true},null,hash);
    events.popstate();
  }
  const context = vm.createContext({
    fakeAuth:async()=>({sdk,auth}), API:'http://localhost',
    initProfileSettings:()=>({refresh(){},hide(){},open(){}}),
    fakeSignup:async(action,data)=>{
      if(action==='profile')return {firstName:'Test',lastName:'Learner',email:user.email};
      (events.mail??=[]).push({action,data});
      if(action==='recover'){events.reset=data.email;return {requested:true};}
      if(action==='username') {
        if(events.taken) throw new Error('This username is already taken. Try another one.');
        return {available:true};
      }
      if(action==='send-link')return {sent:true};
      if(action==='confirm'){
        assert.equal(data.token,'a'.repeat(43));
        if(data.password!=='sample password')throw new Error('Incorrect password');
        events.signup=true;
        user.displayName='MoonCat';
        return {email:user.email};
      }
      if(action==='login'){
        if(events.firstLogin){
          if(data.password!=='sample password')throw new Error('Invalid credentials');
          events.provisioned=true;
        }
        return {email:user.email};
      }
      if (action==='approved') return {approved:!!events.provisioned};
      assert.equal(action,'parent-request');
      return {sent:true};
    },
    $, $$: selector => [$(selector==='.account-button'?'accountButton':selector)], state: {projectId:restored ? null : 'draft1', task:'classification', stacks:[{blocks:[{type:'linear'}]}]},
    window: {sessionStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)}, addEventListener(type, handler){ events[type] = handler; }},
    tasks:{classification:{}}, modelJSON:()=>({task:'classification'}), canvasView:()=>({zoom:1.25}),
    sizeCanvas:view=>{events.view=view;},
    resetResults(){},renderWorkspace(){},toggleLab(){},showToast(){},
    location, history, document:{title:'NeuroLab'}, structuredClone, clearTimeout, AbortSignal, URLSearchParams,
    fetch:async(url, opts)=>{
      requests.push({url,opts});
      const body = {documents:[]};
      return {ok:true,json:async()=>body};
    }
  });
  const run = code => vm.runInContext(code, context);
  const app = read('app.js');
  run('const firebaseConfig = {};\n'+['projects.js','accounts.js'].map(read).join('\n') +
    '\n' + app.slice(app.indexOf('function showChooser('),app.indexOf('function selectTask(')) +
    '\n');
  run('const realSignupRequest=signupRequest; signupRequest=fakeSignup');
  if(configured) run('connectAuth=fakeAuth');
  if(withSettings) run(read('profile.js'));
  await run('initAccounts()');
  const submit = () => events['#accountFormsubmit']({preventDefault(){}});
  for(const key of ['accountButtonclick','.join-buttonclick']){
    const click=events[key];
    events[key]=()=>click({preventDefault(){}});
  }
  return {run,$,requests,submit,events,navigate};
}

test('settings replaces the My Projects dialog on click and browser Forward', async()=>{
  const {run,$,events}=await fixture({restored:true,withSettings:true});
  run('showProjects()');
  assert.equal($('#projectsPage').open,true);
  await events['.settings-buttonclick']();
  assert.equal($('#projectsPage').open,false);
  assert.equal($('#settingsPage').hidden,false);
  assert.equal($('#savedFirst').textContent,'Test');
  $('#settingsBack').onclick();
  assert.equal(run('location.hash'),'#/projects');
  assert.equal($('#settingsPage').hidden,true);
  assert.equal($('#projectsPage').open,true);
  run('history.forward()');
  assert.equal(run('location.hash'),'#/settings');
  assert.equal($('#projectsPage').open,false);
  assert.equal($('#settingsPage').hidden,false);
});

test('workspace account Back returns to the original project after at most one switch',async()=>{
  for (const join of [true,false]) for (const switches of [0,1,2,5]) {
    const {run,$,events}=await fixture();
    run("visitPage('#/project/draft1')");
    $('#projectTitle').value='My model';
    events[join?'.join-buttonclick':'accountButtonclick']();
    for(let i=0;i<switches;i++) $('#accountSwitch').onclick();
    const last=run('location.hash');
    $('#accountCancel').onclick();
    if(switches){
      assert.equal(run('location.hash'),last==='#/join'?'#/login':'#/join');
      $('#accountCancel').onclick();
    }
    assert.equal(run('location.hash'),'#/project/draft1');
    assert.equal($('#accountPage').hidden,true);
    assert.equal($('#projectTitle').value,'My model');
    assert.equal(run('state.stacks[0].blocks[0].type'),'linear');
    assert.equal(events.view.zoom,1.25);
    assert.equal($('#editorBack').hidden,false);
  }
});

test('a confirmation in another tab saves only the intended workspace and account',async()=>{
  const {run,$,events,submit,requests}=await fixture();
  run("visitPage('#/project/draft1')");
  events['.join-buttonclick']();
  $('username').value='MoonCat';
  $('password').value='sample password';
  await submit();
  $('firstName').value='Test';
  $('lastName').value='Learner';
  $('birthday').value='2000-01-01';
  await submit();
  $('email').value='test@example.org';
  await submit();
  const draft=JSON.parse(events.mail.at(-1).data.draft);
  assert.equal(draft.stacks[0].blocks[0].type,'linear');
  assert.equal(draft.view.zoom,1.25);
  const other={uid:'wrong',email:'someone@example.org',displayName:'MoonCat'};
  await events.authChange(other);
  assert.equal(requests.length,0);
  await events.authChange({...other,uid:'verified',email:'test@example.org',getIdToken:async()=>'fresh'});
  await run('writes');
  assert.equal(run('location.hash'),'#/project/draft1');
  assert.equal($('#accountPage').hidden,true);
  assert.match(requests.find(r=>r.opts.method==='PATCH').url,/users\/verified\/projects\/draft1$/);
});

test('link delivery retries an empty response once and keeps a single request ID',async()=>{
  const {run}=await fixture();
  run(`window.crypto={randomUUID:()=> 'same-request'};
    const bodies=[]; setTimeout=fn=>fn();
    fetch=async(url,opts)=>{bodies.push(opts.body);return {ok:true,json:async()=>{
      if(bodies.length===1)throw new SyntaxError('Unexpected end of JSON input');
      return {sent:true};
    }}};`);
  assert.ok((await run("realSignupRequest('send-link',{})")).sent);
  assert.equal(run('bodies.length'),2);
  assert.equal(run('bodies[0]'),run('bodies[1]'));
  assert.equal(run('JSON.parse(bodies[0]).requestId'),'same-request');
  run("fetch=async()=>({status:502,ok:false,json:async()=>{throw new SyntaxError()}})");
  await assert.rejects(run("realSignupRequest('send-link',{})"),/Check your inbox/);
});

test('workspace Back prompts guests before changing history and keeps their blocks', async()=>{
  const {run,$}=await fixture();
  run("visitPage('#/project/draft1'); backFromWorkspace()");
  assert.equal($('#leaveDialog').open,true);
  assert.equal(run('location.hash'),'#/project/draft1');
  assert.ok(!$('.app-shell').inert);
  $('#leaveSignup').onclick();
  assert.equal(run('location.hash'),'#/join');
  run('history.back()');
  assert.equal(run('labRoute()'),'#/project/draft1');
  assert.equal(run('state.stacks[0].blocks[0].type'),'linear');
});

test('signed-in workspace Back returns home without a guest warning', async()=>{
  const {run,$}=await fixture({restored:true});
  run("visitPage('#/project/draft1'); backFromWorkspace()");
  assert.equal(run('location.hash'),'');
  assert.ok(!$('#leaveDialog').open);
});

test('guest save prompt stays over the editor without adding a navigation step', async()=>{
  const {run,$,events}=await fixture();
  run("visitPage('#/project/draft1'); saveProject(); showChooser()");
  const dialog=$('#leaveDialog');
  assert.equal(dialog.open,true);
  assert.equal(run('location.hash'),'#/project/draft1');
  assert.ok(!$('.app-shell').inert);
  dialog.getBoundingClientRect=()=>({left:20,right:200,top:50,bottom:300});
  events['#leaveDialogclick']({target:dialog,clientX:2,clientY:5});
  assert.equal(dialog.open,false);
  assert.equal(run('labRoute()'),'#/project/draft1');
  assert.equal(run('state.stacks[0].blocks[0].type'),'linear');
  run('showChooser()');
  $('#leaveLogin').onclick();
  assert.equal(run('location.hash'),'#/login');
  run('history.back()');
  assert.equal(run('location.hash'),'#/project/draft1');
  assert.ok(!$('.app-shell').inert);
  run('history.back()');
  assert.equal(run('location.hash'),'');
});

test('guest draft, in-app leave choices, browser warning and missing config', async()=>{
  const {run,$,events,requests,submit}=await fixture({configured:false});
  run('saveProject();showChooser()');
  assert.equal($('#leaveDialog').open,true);
  let warned=false;
  events.beforeunload({preventDefault(){warned=true;}});
  assert.ok(warned);
  $('#leaveSignup').onclick();
  $('username').value='MoonCat';
  $('password').value='sample password';
  await submit();
  assert.equal($('#accountTitle').textContent,'About you');
  $('firstName').value='Sample';
  $('lastName').value='Person';
  $('birthday').value='2000-01-01';
  await submit();
  $('email').value='student@example.org';
  await submit();
  assert.match($('#accountError').textContent,/not connected/);
  assert.equal(requests.length,0);
  assert.equal(run('projects.size'),0);
  $('#accountCancel').onclick();
  const dialog=$('#leaveDialog');
  dialog.showModal();
  dialog.getBoundingClientRect=()=>({left:20,right:200,top:50,bottom:300});
  events['#leaveDialogclick']({target:dialog,clientX:90,clientY:90});
  assert.equal(dialog.open,true);
  events['#leaveDialogclick']({target:dialog,clientX:2,clientY:5});
  assert.equal(dialog.open,false);
  assert.equal(run('projects.size'),0);
  assert.equal(run('unsavedWork()'),true);
});

test('signing in after confirmation saves the current draft, refreshes tokens, saves a rename, and signs out',async()=>{
  const {run,$,requests,events,submit}=await fixture();
  run("saveProject(); showChooser();");
  $('#leaveLogin').onclick();
  $('username').value='MoonCat';
  $('password').value='sample password';
  await submit();
  await run('writes');
  assert.ok(events.login);
  const {url,opts}=requests.find(r=>r.opts.method==='PATCH');
  assert.match(url,/users\/uid1\/projects\/draft1$/);
  assert.equal(opts.headers.Authorization,'Bearer token');
  assert.equal(JSON.parse(JSON.parse(opts.body).fields.project.stringValue).stacks.length,1);
  assert.equal(run('unsavedWork()'),false);
  await run("account.token='fresh'; renameProject(projects.get('draft1'),'New name')");
  assert.equal(requests.at(-1).opts.headers.Authorization,'Bearer fresh');
  events['.logout-buttonclick']();
  assert.equal($('#logoutDialog').open,true);
  await events['#logoutFormsubmit']({preventDefault(){}});
  assert.equal(events.logout,true);
  assert.equal(run('account'),null);
});

test('returning user loads a private library, deletes a project, and requests a reset', async()=>{
  const {run,events,requests,submit,$}=await fixture();
  run("state.projectId=null;");
  events.accountButtonclick();
  assert.equal($('#accountNote').hidden,true);
  $('#forgotPassword').onclick();
  $('email').value='parent@example.org';
  await submit();
  assert.equal(events.reset,'parent@example.org');
  assert.equal($('#accountNote').hidden,false);
  run(`const originalFetch=fetch;
    fetch=async (...args)=>{
      const response=await originalFetch(...args);
      if (args[0].endsWith('/projects')) response.json=async()=>({documents:[{
        name:'users/uid1/projects/p1', fields:{project:{stringValue:JSON.stringify({task:'classification',stacks:[],title:'My first model'})}}
      }]});
      return response;
    };`);
  await submit();
  assert.ok(events.login);
  assert.equal(run("projects.get('p1').title"),'My first model');
  await run("deleteProject(projects.get('p1'))");
  assert.equal(requests.at(-1).opts.method,'DELETE');
  assert.equal(run('projects.size'),0);
});

test('restored sessions show the profile and log out across tabs', async()=>{
  const {run,$,events,requests}=await fixture({restored:true});
  assert.equal(run('account.uid'),'uid1');
  assert.equal($('.profile-button').hidden,false);
  assert.equal($('.join-button').hidden,true);
  assert.equal($('accountButton').hidden,true);
  assert.equal(requests.length,1);
  events.authChange(null);
  assert.equal(run('account'),null);
  assert.ok(events.logout);
});

test('login, reset and credentials pages have no signup email hint or progress bar', async()=>{
  const {navigate,$}=await fixture({hash:'#/login'});
  assert.equal($('#emailHint').hidden,true);
  navigate('#/join');
  assert.equal($('#emailHint').hidden,true);
  assert.equal($('email').disabled,true);
  assert.doesNotMatch(read('index.html'),/signupProgress|signupBar|signupStep/);
  for(const path of ['#/login','#/reset']){
    navigate(path);
    assert.equal($('#emailHint').hidden,true);
    assert.equal($('email')['aria-describedby'],undefined);
  }
});

test('Join NeuroLab opens signup directly', async()=>{
  const {events,$,submit}=await fixture();
  events['.join-buttonclick']();
  assert.equal($('#accountTitle').textContent,'Create account');
  assert.equal($('#detailsStep').hidden,true);
  assert.equal($('#usernameStep').hidden,false);
  $('password').value='sample password';
  $('username').value='a!';
  await submit();
  assert.equal($('#accountError').hidden,false);
  assert.ok(!events.signup);
  $('username').value='MoonCat';
  await submit();
  assert.equal($('#accountTitle').textContent,'About you');
  assert.deepEqual(events.mail.map(x=>x.action),['username']);
  assert.equal($('#detailsStep').hidden,false);
  assert.equal($('#credentials').hidden,true);
  assert.ok(!events.signup);
  for(const value of ['', '2005-02-29', '2999-01-01']) {
    $('birthday').value=value;
    await submit();
    assert.equal($('#accountError').hidden,false);
    assert.ok(!events.signup);
  }
  $('#accountCancel').onclick();
  assert.equal($('username').value,'MoonCat');
  assert.equal($('password').value,'sample password');
  await submit();
  assert.equal($('#accountTitle').textContent,'About you');
});

test('at 13 signup sends the profile with the link request and waits for confirmation',async()=>{
  const {events,$,submit,run}=await fixture({hash:'#/join'});
  $('username').value='MoonCat';
  $('password').value='sample password';
  await submit();
  $('firstName').value='Sample';
  $('lastName').value='Person';
  const today=new Date();
  $('birthday').value=(today.getFullYear()-13)+'-01-01';
  await submit();
  assert.equal(run('location.hash'),'#/join/email');
  assert.equal($('#emailHint').hidden,false);
  assert.equal($('#parentOptions').hidden,true);
  assert.deepEqual(events.mail.map(x=>x.action),['username']);
  $('email').value='person@example.org';
  await submit();
  assert.equal(run('location.hash'),'#/join/link');
  assert.match($('#accountNote').textContent,/person@example.org/);
  assert.deepEqual(Object.keys(events.mail[1].data).sort(),['birthday','draft','email','firstName','lastName','password','username']);
  assert.equal(events.mail[1].data.birthday,$('birthday').value);
  run('history.back();history.forward()');
  assert.deepEqual(events.mail.map(m=>m.action),['username','send-link']);
  await submit();
  assert.deepEqual(events.mail.map(m=>m.action),['username','send-link','send-link']);
  assert.ok(!events.login && !events.signup);
});

test('confirmation removes the private link, waits for the original password and signs in',async()=>{
  const {run,events,$,submit}=await fixture({search:'?confirm=1',hash:'#'+'a'.repeat(43)});
  assert.equal(run('location.hash'),'#/confirm');
  assert.equal($('#accountTitle').textContent,'Confirm account');
  assert.equal(events.mail,undefined);
  $('password').value='wrong password';
  await submit();
  assert.equal($('#accountError').hidden,false);
  assert.ok(!events.login);
  $('password').value='sample password';
  await submit();
  await run('writes');
  assert.ok(events.signup && events.login);
  assert.equal($('.profile-name').textContent,'@MoonCat');
  assert.equal($('#accountPage').hidden,true);
  assert.equal($('password').value,'');
});

test('registered email warning preserves the username for login', async()=>{
  const {run,events,$,submit}=await fixture();
  events['.join-buttonclick']();
  $('username').value='MoonCat';
  $('password').value='sample password';
  await submit();
  $('firstName').value='Sample';
  $('lastName').value='Person';
  $('birthday').value='2000-01-01';
  await submit();
  run(`signupRequest=realSignupRequest;
    fetch=async()=>({ok:false,status:409,json:async()=>({detail:'This email is already registered. Try logging in.'})});`);
  $('email').value='existing@example.org';
  const pending = submit();
  assert.equal($('#accountSubmit').textContent,'Sending…');
  assert.equal($('#accountSubmit').disabled,true);
  await pending;
  assert.equal($('#accountSubmit').textContent,'Send confirmation link');
  assert.equal(run('location.hash'),'#/join/email');
  assert.equal($('#accountError').hidden,false);
  assert.match($('#accountError').textContent,/already registered/);
  assert.equal($('#detailsStep').hidden,true);
  assert.equal($('#accountSubmit').disabled,false);
  assert.equal(events.signup,undefined);
  $('#accountSwitch').onclick();
  assert.equal(run('location.hash'),'#/login');
  assert.equal($('username').value,'MoonCat');
  assert.equal($('password').value,'');
});

test('profile dropdown toggles and dismisses on Escape, outside click or selection', async()=>{
  const {run,$,events}=await fixture({restored:true});
  run(`
    document = $('document');
    const trigger = $('.profile-button');
    trigger.setAttribute = (key,value) => trigger[key]=value;
    $('.profile-menu').hidden = true;
    $('#profileTemplate').content = {cloneNode(){}};
    Object.assign($('.account-actions'), {append(){}, querySelector:$, contains:()=>false});
    initProfileMenus();
  `);
  const toggle=events['.profile-buttonclick'];
  const menu=$('.profile-menu');
  toggle();
  assert.equal(menu.hidden,false);
  assert.equal($('.profile-button')['aria-expanded'],'true');
  events['.account-actionskeydown']({key:'Escape',stopPropagation(){}});
  assert.equal(menu.hidden,true);
  toggle();
  events.documentpointerdown({target:{}});
  assert.equal(menu.hidden,true);
  toggle();
  events['.profile-menuclick']({target:{closest:()=>true}});
  assert.equal(menu.hidden,true);
  assert.equal($('.profile-button')['aria-expanded'],'false');
});

test('preview checks sample codes, changes them on resend and never signs up', async()=>{
  const {run,$,events,requests}=await fixture();
  run('openSignupPreview()');
  const next=()=>$('#previewForm').onsubmit({preventDefault(){}});
  const code=()=>$('#sampleCode').textContent.slice(-6);
  next();
  $('#previewCode').value=code();
  const old=code();
  $('#newSample').onclick();
  assert.notEqual(code(),old);
  $('#previewCode').value=old;
  next();
  assert.equal($('#previewError').hidden,false);
  $('#previewCode').value=code();
  next();
  assert.equal($('#previewTitle').textContent,'Check your phone');
  $('#previewCode').value=code();
  next();
  assert.equal($('#previewTitle').textContent,'Parent permission');
  next();
  assert.equal($('#signupPreview').open,false);
  assert.equal(events.signup,undefined);
  assert.equal(requests.length,0);
});

test('under 13 stays a guest across signup routes and tab refresh',async()=>{
  const storage=new Map();
  const {run,$,events,requests,submit}=await fixture({storage});
  run('saveProject();showChooser()');
  $('#leaveSignup').onclick();
  $('password').value='sample password';
  $('username').value='MoonCat';
  await submit();
  assert.equal($('#accountTitle').textContent,'About you');
  $('firstName').value='Example';
  $('lastName').value='Name';
  $('birthday').value=(new Date().getFullYear()-10)+'-01-01';
  await submit();
  assert.equal($('#accountTitle').textContent,'Parent permission needed to continue');
  assert.equal($('#accountSwitch').hidden,true);
  assert.doesNotMatch(read('index.html'),/id="parentLogin"/);
  assert.equal($('#accountSubmit').textContent,'Send approval link');
  assert.equal($('password').value,'sample password');
  assert.equal($('username').disabled,true);
  assert.equal($('email').disabled,true);
  assert.equal($('password').disabled,true);
  $('guardian').value='parent@example.org';
  await submit();
  assert.equal($('#accountTitle').textContent,'Request sent');
  assert.deepEqual(events.mail.map(m=>m.action),['username','parent-request']);
  assert.equal(events.mail.at(-1).data.email,'parent@example.org');
  assert.equal(events.mail.at(-1).data.username,'MoonCat');
  assert.equal(events.mail.at(-1).data.password,'sample password');
  for (const field of Object.values($('#accountForm').elements)) assert.equal(field.value,'');
  await submit();
  assert.equal($('#accountPage').hidden,true);
  assert.equal(run('projects.size'),0);
  assert.equal(events.signup,undefined);
  assert.equal(requests.length,0);
  events.accountButtonclick();
  $('#accountSwitch').onclick();
  assert.equal($('#accountTitle').textContent,'Create account');
  assert.deepEqual([...storage.values()],['1']);
  const after=await fixture({storage});
  after.events['.join-buttonclick']();
  assert.equal(after.$('#accountTitle').textContent,'Create account');
});

test('opening the parent page only reviews, clicking once makes a decision',async()=>{
  for (const decision of ['approve','decline']) {
    const {run,$}=await fixture();
    await run(`location.search='?parent=1';location.hash='#'+'a'.repeat(43);
      const calls=[];
      signupRequest=async (action, data)=>{
        calls.push({action,data});
        return action==='review'?{account:'@MoonCat'}:{approved:data.decision==='approve'};
      };
      initPermissionPage()`);
    assert.equal(run('calls.length'),1);
    assert.equal(run('calls[0].action'),'review');
    assert.equal(run('location.hash'),'');
    assert.match($('#permissionStatus').textContent,/@MoonCat/);
    const button=$('#'+decision+'Account');
    await Promise.all([button.onclick(),button.onclick()]);
    assert.equal(run('calls.length'),2);
    assert.equal(run('calls[1].data.token'),'a'.repeat(43));
    assert.equal(run('calls[1].data.decision'),decision);
    assert.equal($('#permissionReview').hidden,true);
    assert.equal($('#permissionTitle').textContent,decision==='approve'?'Account approved':'Request declined');
  }
});

test('approved child logs in directly using the original credentials',async()=>{
  const storage=new Map([['neurolab.parentRequired','1']]);
  const {run,$,events,submit}=await fixture({hash:'#/login',storage});
  events.firstLogin=true;
  $('username').value='MoonCat';
  $('password').value='wrong password';
  await submit();
  assert.equal(run('account'),null);
  $('password').value='sample password';
  await submit();
  assert.equal(run('account.uid'),'uid1');
  assert.ok(events.provisioned);
  assert.equal(storage.size,0);
  assert.equal(events.signup,undefined);
  await run('writes');
});

test('signup Back and browser Forward preserve safe steps without replaying requests',async()=>{
  const {run,$,events,submit}=await fixture();
  events['.join-buttonclick']();
  $('email').value='student@example.org';
  $('username').value='Pilot';
  $('password').value='sample password';
  await submit();
  $('firstName').value='Sample';
  $('lastName').value='Person';
  $('birthday').value=(new Date().getFullYear()-8)+'-01-01';
  await submit();
  assert.equal(run('location.hash'),'#/join/parent');
  $('#accountCancel').onclick();
  assert.equal(run('location.hash'),'#/join/details');
  run('history.back()');
  assert.equal(run('location.hash'),'#/join');
  run('history.forward();history.forward()');
  assert.equal($('#accountTitle').textContent,'Parent permission needed to continue');
  assert.equal(events.mail.length,1);
});

test('age cutoff uses the exact birthday in local calendar time',async()=>{
  const {run}=await fixture();
  assert.equal(run("ageOnDate('2012-08-12',new Date(2025,7,11))"),12);
  assert.equal(run("ageOnDate('2012-08-12',new Date(2025,7,12))"),13);
  assert.equal(run("ageOnDate('2012-02-29',new Date(2025,1,28))"),12);
  assert.equal(run("ageOnDate('2012-02-29',new Date(2025,2,1))"),13);
});

test('unapproved parent login keeps draft private, reviewed family login can save', async()=>{
  for (const approved of [false,true]) {
    const storage=new Map([['neurolab.parentRequired','1']]);
    const {run,$,requests,submit,events}=await fixture({storage,approved});
    run('saveProject()');
    events.accountButtonclick();
    await submit();
    await run('writes');
    assert.equal(!!run('account'),approved);
    assert.equal(requests.some(r=>r.opts.method==='PATCH'),approved);
    if (!approved) {
      assert.equal(requests.length,0);
      assert.equal($('#accountError').hidden,false);
      assert.equal(run('projects.size'),0);
    }
  }
});

test('a taken username stops signup before personal details',async()=>{
  const {events,$,submit,run}=await fixture({hash:'#/join'});
  $('username').value='MoonCat';
  $('password').value='sample password';
  events.taken=true;
  await submit();
  assert.equal(run('location.hash'),'#/join');
  assert.equal($('#detailsStep').hidden,true);
  assert.match($('#accountError').textContent,/already taken/);
  assert.deepEqual(Object.keys(events.mail[0].data),['username']);
});

test('account Back switches at most once and then goes home',async()=>{
  const {run,$,events}=await fixture();
  events.accountButtonclick();
  assert.equal($('username').disabled,false);
  assert.equal($('email').disabled,true);
  $('#accountSwitch').onclick();
  $('#accountSwitch').onclick();
  $('#accountCancel').onclick();
  assert.equal(run('location.hash'),'#/join');
  $('#accountCancel').onclick();
  assert.equal(run('location.hash'),'');
  assert.equal(run('state.projectId'),null);
  assert.equal(run('projects.size'),0);
});

test('homepage has no navigation shortcuts and workspace Back reflects its source',async()=>{
  const {run,$}=await fixture();
  assert.doesNotMatch(read('index.html'),/chooserBack|resumeProject/);
  run("visitPage('#/project/draft1')");
  assert.equal($('#editorBack').hidden,false);
  run("visitPage('#/projects'); visitPage('#/project/draft1')");
  assert.equal($('#editorBack').hidden,true);
});

test('account URLs load directly and returning home clears credentials and the guest draft',async()=>{
  const {run,$,navigate}=await fixture({hash:'#/login'});
  assert.equal($('#accountPage').hidden,false);
  assert.equal($('#accountTitle').textContent,'Log in');
  $('password').value='example';
  $('#forgotPassword').onclick();
  assert.equal(run('location.hash'),'#/reset');
  $('#accountSwitch').onclick();
  $('#accountSwitch').onclick();
  assert.equal(run('location.hash'),'#/join');
  $('username').value='MoonCat';
  navigate('');
  assert.equal($('#accountPage').hidden,true);
  assert.equal($('password').value,'');
  assert.equal($('username').value,'');
  assert.equal(run('state.projectId'),null);
  assert.equal(run('state.stacks.length'),0);
  assert.equal(run('unsavedWork()'),false);
  navigate('#/join');
  assert.equal($('#accountTitle').textContent,'Create account');
  $('#accountCancel').onclick();
  assert.equal(run('location.hash'),'');
});
