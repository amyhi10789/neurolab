// Firebase manages persistent sign-in. Guest drafts stay in memory.
let account = null;
let switchingAccount = false;
let writes = Promise.resolve();
let pendingWrites = 0;

async function firebaseRequest(url, options) {
  const response = await fetch(url, {
    cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(15000), ...options
  });
  const data = await response.json();
  if (response.ok) return data;
  throw new Error(response.status === 403 ? 'Access denied. Check your account permissions.' : 'Could not reach your saved projects. Please try again.');
}

async function connectAuth() {
  if (!firebaseConfig.apiKey || !firebaseConfig.projectId) throw new Error('Cloud accounts are not connected yet.');
  const [app, sdk] = await Promise.all([
    import('https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js'),
    import('https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js')
  ]);
  const auth = sdk.getAuth(app.initializeApp(firebaseConfig));
  await auth.authStateReady();
  return {auth, sdk};
}

function accountMessage(err) {
  const messages = {
    'auth/email-already-in-use': 'This email is already registered. Try logging in.',
    'auth/invalid-credential': 'Check your email and password and try again.',
    'auth/invalid-email': 'Enter a valid email address.',
    'auth/too-many-requests': 'Please wait a little before trying again.',
    'auth/weak-password': 'Choose a stronger password.'
  };
  if (err.code?.startsWith('auth/')) return messages[err.code] || 'Could not access your account. Please try again.';
  return err instanceof TypeError || err.name === 'TimeoutError' ? 'Connection failed. Please try again.' : err.message;
}

async function cloudRequest(user, suffix = '', options = {}) {
  const token = await user.getIdToken();
  const url = 'https://firestore.googleapis.com/v1/projects/' + encodeURIComponent(firebaseConfig.projectId) +
    '/databases/(default)/documents/users/' + encodeURIComponent(user.uid) + '/projects';
  return firebaseRequest(url + suffix, {...options, headers: {
    Authorization: 'Bearer ' + token, 'Content-Type': 'application/json'
  }});
}

async function cloudProjects(user) {
  const list = [];
  let page = '';
  do {
    const result = await cloudRequest(user, page ? '?pageToken=' + encodeURIComponent(page) : '');
    for (const doc of result.documents || []) {
      try {
        const project = JSON.parse(doc.fields.project.stringValue);
        if (Object.hasOwn(tasks, project.task) && Array.isArray(project.stacks)) {
          list.push({...project, id: doc.name.split('/').pop()});
        }
      } catch { /* Skip an unreadable project without hiding the others. */ }
    }
    page = result.nextPageToken;
  } while (page);
  return list;
}

function writeProject(action, project) {
  const owner = account;
  const suffix = '/' + encodeURIComponent(project.id);
  const options = action === 'delete' ? {method: 'DELETE'} : {
    method: 'PATCH', body: JSON.stringify({fields: {project: {stringValue: JSON.stringify(project)}}})
  };
  pendingWrites++;
  const result = writes.then(() => cloudRequest(owner, suffix, options)).finally(() => pendingWrites--);
  writes = result.catch(() => {});
  return result;
}

function unsavedWork() {
  return pendingWrites > 0 || Boolean(saveProject.timer) || (!account && !!state.projectId) ||
    [...projects.values()].some(project => project.sessionOnly);
}

function initProfileMenus() {
  for (const container of $$('.account-actions')) {
    container.append($('#profileTemplate').content.cloneNode(true));
    const trigger = container.querySelector('.profile-button');
    const menu = container.querySelector('.profile-menu');
    function setOpen(open) {
      menu.hidden = !open;
      trigger.setAttribute('aria-expanded', String(open));
    }
    trigger.addEventListener('click', () => setOpen(menu.hidden));
    container.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || menu.hidden) return;
      event.stopPropagation();
      setOpen(false);
      trigger.focus();
    });
    function dismiss(event) {
      if (!menu.hidden && !container.contains(event.target)) setOpen(false);
    }
    document.addEventListener('pointerdown', dismiss, true);
    document.addEventListener('focusin', dismiss);
    menu.addEventListener('click', event => {
      if (!event.target.closest('button')) return;
      setOpen(false);
      trigger.focus();
    }, true);
  }
}

function ageOnDate(value, today = new Date()) {
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.toISOString().slice(0, 10) !== value) return null;
  const beforeBirthday = today.getMonth() + 1 < month ||
    (today.getMonth() + 1 === month && today.getDate() < day);
  const age = today.getFullYear() - year - Number(beforeBirthday);
  return age >= 0 && age <= 125 ? age : null;
}

async function signupRequest(action, data) {
  const response = await fetch(API + '/signup/' + action, {
    method: 'POST', headers: {'Content-Type':'application/json'},
    cache: 'no-store', body: JSON.stringify(data), signal: AbortSignal.timeout(30000)
  });
  const result = await response.json();
  if (!response.ok) {
    const message = response.status === 404 ? 'Restart the NeuroLab server to enable email verification.'
      : typeof result.detail === 'string' ? result.detail : 'Please check the email and try again.';
    const err = new Error(message);
    err.conflict = response.status === 409;
    err.expired = response.status === 410;
    throw err;
  }
  return result;
}

async function initAccounts() {
  const accountPage = $('#accountPage');
  const logoutDialog = $('#logoutDialog');
  const form = $('#accountForm');
  const submit = $('#accountSubmit');
  const toggle = $('#accountSwitch');
  const error = $('#accountError');
  const leave = $('#leaveDialog');
  const page = $('#projectsPage');
  const username = form.elements.username;
  const {firstName, lastName, birthday, email: emailField, password} = form.elements;
  const {guardian, code} = form.elements;
  const resend = $('#resendCode');
  let challenge, ticket, verifiedEmail, codeEmail, sent;
  function clearSignup() {
    challenge = ticket = verifiedEmail = codeEmail = null;
    guardian.value = code.value = '';
    for (const field of [firstName, lastName, birthday, emailField, username, password]) field.value = '';
  }
  const parentKey = 'neurolab.parentRequired';
  let needsParent;
  try { needsParent = window.sessionStorage.getItem(parentKey); }
  catch { /* Tab storage is optional. */ }
  function setParentRequest(value) {
    needsParent = value;
    try {
      if (value) window.sessionStorage.setItem(parentKey, value);
      else window.sessionStorage.removeItem(parentKey);
    } catch { /* Keep the restriction in memory when tab storage is blocked. */ }
  }
  let mode, connection, connecting, returnFocus;
  const routes = {'#/login': 'login', '#/join': 'signup', '#/reset': 'reset',
    '#/join/code':'verify', '#/join/details':'details', '#/join/parent':'parent', '#/join/sent':'sent'};
  const initialLabRoute = location.hash.startsWith('#/project/') || location.hash === '#/projects';
  let pendingRoute;

  function showAccountPage(action) {
    const hash = Object.keys(routes).find(key => routes[key] === action);
    if (accountPage.hidden) returnFocus = document.activeElement;
    if (pendingRoute === undefined) visitPage(hash);
    document.title = $('#accountTitle').textContent + ' | NeuroLab';
    accountPage.hidden = false;
    accountPage.scrollTop = 0;
  }

  function leaveAccountPage() {
    if (accountPage.hidden) return;
    clearSignup();
    form.reset();
    accountPage.hidden = true;
    document.title = 'NeuroLab';
    if (routes[location.hash]) visitPage(labRoute(), true);
    returnFocus?.focus?.({preventScroll:true});
    returnFocus = null;
  }

  function readRoute() {
    if (submit.disabled) {
      pendingRoute = location.hash;
      return;
    }
    if (leave.open) leave.close();
    if ($('#projectDialog').open) $('#projectDialog').close();
    let action = routes[location.hash];
    if (!action) {
      leaveAccountPage();
      restoreLabPage(location.hash);
      return;
    }
    if (account) return visitPage(labRoute(), true);
    if ((action === 'verify' && (!challenge || emailField.value.trim() !== codeEmail)) ||
        (['details','parent'].includes(action) && (!ticket || emailField.value.trim() !== verifiedEmail)) ||
        (action === 'parent' && (ageOnDate(birthday.value) ?? 13) >= 13) ||
        (action === 'sent' && !sent)) {
      action = 'signup';
      visitPage('#/join', true);
    }
    display(action);
  }

  window.addEventListener('popstate', readRoute);
  for (const selector of ['.account-button', '.join-button']) {
    for (const link of $$(selector)) link.addEventListener('click', event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      if (selector === '.join-button') beginSignup();
      else display('login');
    });
  }

  function beginSignup() {
    clearSignup();
    sent = false;
    display('signup');
  }

  function showAccount(user) {
    account = user;
    for (const label of $$('.profile-name')) {
      label.textContent = user.displayName ? '@' + user.displayName : '';
      label.hidden = !user.displayName;
    }
    for (const button of $$('.join-button')) button.hidden = true;
    for (const button of $$('.profile-button')) button.hidden = false;
    for (const button of $$('.account-button')) button.hidden = true;
  }

  async function loadLibrary(user) {
    if (needsParent) {
      // Keep older family logins working and recognize setup in a second tab.
      let approved = false;
      try {
        const result = await user.getIdTokenResult(true);
        approved = result.claims.familyApproved === true;
        if (!approved) {
          const status = await signupRequest('approved', {token: await user.getIdToken()});
          approved = status.approved === true;
          if (approved) setParentRequest(null);
        }
      } catch { /* Fail closed when approval cannot be checked. */ }
      if (!approved) {
        await connection.sdk.signOut(connection.auth);
        display('login');
        error.textContent = 'Ask your parent or guardian to approve your account before logging in.';
        error.hidden = false;
        return;
      }
    }
    leaveAccountPage();
    showAccount(user);
    if (state.projectId) saveProject();
    for (const project of projects.values()) {
      if (!project.sessionOnly) continue;
      const saved = {...project};
      delete saved.sessionOnly;
      try {
        await writeProject('save', saved);
        if (projects.get(saved.id) === project) projects.set(saved.id, saved);
      } catch { showToast('Could not save your draft. Please try again.'); }
    }
    try {
      const saved = await cloudProjects(user);
      if (account !== user) return;
      for (const project of saved) {
        if (!projects.has(project.id)) projects.set(project.id, project);
      }
      if (page.open) renderProjects();
      updateResumeProject();
    } catch (err) {
      showToast('Could not load your projects. Refresh to try again.');
    }
  }

  function clearSession() {
    switchingAccount = true;
    clearTimeout(saveProject.timer);
    saveProject.timer = null;
    account = null;
    state.projectId = null;
    projects.clear();
    state.abort?.abort();
    location.reload();
  }

  let restoring = false;
  async function startAuth() {
    connection = await connectAuth();
    const {auth, sdk} = connection;
    restoring = true;
    sdk.onAuthStateChanged(auth, user => {
      if (restoring || switchingAccount || submit.disabled) return;
      if (account && user?.uid !== account.uid) clearSession();
      else if (!account && user && !state.projectId) {
        loadLibrary(user);
      }
    });
    try { if (auth.currentUser) await loadLibrary(auth.currentUser); }
    finally { restoring = false; }
  }
  window.addEventListener('beforeunload', event => {
    if (!unsavedWork()) return;
    event.preventDefault();
    event.returnValue = true;
  });

  function display(action) {
    mode = action;
    const signup = mode === 'signup', reset = mode === 'reset';
    const details = mode === 'details', parent = mode === 'parent';
    const verifying = mode === 'verify', sent = mode === 'sent';
    const credentials = signup || reset || mode === 'login';
    $('#signupProgress').hidden = !signup && !details && !verifying;
    $('#signupStep').textContent = details ? 'Step 2 of 2' : 'Step 1 of 2';
    $('#signupBar').max = 2;
    $('#signupBar').value = details ? 2 : 1;
    error.hidden = true;
    if (mode === 'login' || sent) password.value = '';
    const titles = {
      verify: 'Check your email', sent: 'Request sent', details: 'About you', parent: 'Parent permission needed',
      signup: 'Create account', reset: 'Send reset email', login: 'Log in'
    };
    $('#accountTitle').textContent = titles[mode];
    submit.textContent = parent ? 'Send approval link' : sent ? 'Continue as guest'
      : verifying ? 'Next' : details ? 'Create account' : signup ? 'Continue' : titles[mode];
    const notes = {
      parent: 'Enter your parent or guardian’s email. We’ll send them a link to approve your account.',
      sent: 'We’ll email you when your parent or guardian approves. Then log in with the email and password you already chose.',
      verify: ticket ? 'Your email is verified. Choose Next to continue.' :
        'Enter the six-digit code sent to ' + emailField.value.trim() + '. It expires in 10 minutes.'
    };
    $('#accountNote').hidden = !notes[mode];
    $('#accountNote').textContent = notes[mode] || '';
    $('#codeStep').hidden = code.disabled = !verifying || !!ticket;
    guardian.disabled = !parent;
    $('#detailsStep').hidden = firstName.disabled = lastName.disabled = birthday.disabled = !details;
    $('#usernameStep').hidden = username.disabled = !signup;
    $('#emailHint').hidden = !signup;
    if (signup) emailField.setAttribute('aria-describedby', 'emailHint');
    else emailField.removeAttribute('aria-describedby');
    $('#credentials').hidden = emailField.disabled = !credentials;
    $('#parentOptions').hidden = !parent;
    toggle.hidden = parent || details || verifying;
    $('#forgotPassword').hidden = mode !== 'login';
    $('#passwordHint').hidden = !signup;
    $('#passwordLabel').hidden = password.disabled = !credentials || reset;
    password.autocomplete = signup || details || verifying || parent ? 'new-password' : 'current-password';
    password.minLength = signup || details ? 12 : 1;
    toggle.textContent = sent ? 'Log in' : signup || reset ? 'Back to log in' : 'Create account';
    showAccountPage(action);
    if (details) firstName.focus();
    else if (parent) guardian.focus();
    else if (sent) submit.focus();
    else if (verifying) (ticket ? submit : code).focus();
    else emailField.focus();
  }

  for (const button of $$('.logout-button')) {
    button.addEventListener('click', () => {
      $('#logoutNote').textContent = 'Log out of ' + account.email + '?';
      $('#logoutError').hidden = true;
      logoutDialog.showModal();
    });
  }
  $('#cancelLogout').onclick = () => logoutDialog.close();
  logoutDialog.addEventListener('cancel', event => {
    if (switchingAccount) event.preventDefault();
  });
  $('#logoutForm').addEventListener('submit', async event => {
    event.preventDefault();
    if (switchingAccount || !account) return;
    if (!page.open) saveProject();
    switchingAccount = true;
    $('#confirmLogout').disabled = $('#cancelLogout').disabled = true;
    try {
      await writes;
      if (unsavedWork() && !confirm('Some changes haven’t reached the cloud. Log out and lose them?')) return;
      await connection.sdk.signOut(connection.auth);
      clearSession();
    } catch (err) {
      $('#logoutError').textContent = accountMessage(err);
      $('#logoutError').hidden = false;
    } finally {
      if (account) switchingAccount = false;
      $('#confirmLogout').disabled = $('#cancelLogout').disabled = false;
    }
  });
  $('#parentLogin').onclick = () => { clearSignup(); display('login'); };
  $('#savedState').onclick = () => account ? saveProject() : display('login');
  $('#leaveLogin').onclick = () => { leave.close(); display('login'); };
  $('#leaveSignup').onclick = () => { leave.close(); beginSignup(); };
  leave.addEventListener('click', event => {
    if (event.target !== leave) return;
    const rect = leave.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right ||
        event.clientY < rect.top || event.clientY > rect.bottom) leave.close();
  });
  $('#forgotPassword').onclick = () => display('reset');
  toggle.onclick = () => {
    if (mode === 'login') beginSignup();
    else if (mode === 'details' || mode === 'verify') display('signup');
    else {
      const email = emailField.value;
      clearSignup();
      emailField.value = email;
      display('login');
    }
  };
  $('#accountCancel').onclick = () => goBack(leaveAccountPage);
  accountPage.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !submit.disabled) $('#accountCancel').onclick();
  });

  function busy(value) {
    submit.disabled = toggle.disabled = $('#accountCancel').disabled = resend.disabled =
      $('#parentLogin').disabled = $('#forgotPassword').disabled = value;
    for (const field of [emailField, username, password, code, guardian, firstName, lastName, birthday]) {
      field.readOnly = value;
    }
    if (!value && pendingRoute !== undefined) {
      pendingRoute = undefined;
      readRoute();
    }
  }

  async function sendCode() {
    if (submit.disabled) return;
    busy(true);
    error.hidden = true;
    const previousText = submit.textContent;
    if (mode === 'signup') submit.textContent = 'Continuing…';
    try {
      const result = await signupRequest('send', {email: emailField.value.trim(), username: username.value});
      challenge = result.challenge;
      codeEmail = emailField.value.trim();
      ticket = verifiedEmail = null;
      code.value = '';
      display('verify');
    } catch (err) {
      if (err.conflict) {
        challenge = ticket = verifiedEmail = null;
        code.value = '';
        display('signup');
      } else submit.textContent = previousText;
      error.textContent = accountMessage(err);
      error.hidden = false;
    } finally {
      busy(false);
    }
  }
  resend.onclick = sendCode;
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled) return;
    if (mode === 'sent') return leaveAccountPage();
    if (mode === 'signup') {
      if (!/^[A-Za-z0-9_]{3,20}$/.test(username.value)) {
        error.textContent = 'Choose 3 to 20 letters, numbers or underscores.';
        error.hidden = false;
        return;
      }
      if (ticket && verifiedEmail === emailField.value.trim()) display('details');
      else if (challenge && codeEmail === emailField.value.trim()) display('verify');
      else await sendCode();
      return;
    }
    if (mode === 'details') {
      const age = ageOnDate(birthday.value);
      if (age === null) {
        error.textContent = 'Enter a valid date of birth.';
        error.hidden = false;
        return;
      }
      if (age < 13) {
        setParentRequest('1');
        display('parent');
        return;
      }
      if (!firstName.value.trim() || !lastName.value.trim()) {
        error.textContent = 'Enter your first and last name.';
        error.hidden = false;
        return;
      }
    }
    error.hidden = true;
    busy(true);
    try {
      if (mode === 'verify') {
        if (ticket) return display('details');
        const result = await signupRequest('check', {challenge, code: code.value});
        ticket = result.ticket;
        verifiedEmail = emailField.value.trim();
        code.value = '';
        display('details');
        return;
      }
      if (mode === 'parent') {
        submit.textContent = 'Sending…';
        await signupRequest('parent-request', {ticket, email: guardian.value.trim(),
          username: username.value, password: password.value});
        sent = true;
        clearSignup();
        display('sent');
        return;
      }
      if (connecting) await connecting;
      if (account) return;
      if (!connection) await startAuth();
      if (account) return;
      const {auth, sdk} = connection;
      const email = form.elements.email.value.trim();
      if (mode === 'reset') {
        await sdk.sendPasswordResetEmail(auth, email);
        display('login');
        $('#accountNote').hidden = false;
        $('#accountNote').textContent = 'If your account exists, check your email for a reset link.';
        return;
      }
      if (mode === 'details') {
        if (!ticket || verifiedEmail !== email) throw new Error('Verify your email again.');
        await signupRequest('register', {ticket, email, username: username.value, password: password.value});
        ticket = verifiedEmail = null;
      }
      const login = () => sdk.signInWithEmailAndPassword(auth, email, password.value);
      let result;
      try { result = await login(); }
      catch (err) {
        if (mode !== 'login' || !['auth/invalid-credential', 'auth/user-not-found'].includes(err.code)) throw err;
        const status = await signupRequest('first-login', {email, password: password.value});
        if (!status.ready) throw err;
        result = await login();
      }
      if (mode === 'details') setParentRequest(null);
      await loadLibrary(result.user);
    } catch (err) {
      if (mode === 'parent') submit.textContent = 'Send approval link';
      if (err.expired) beginSignup();
      else if (mode === 'details' || (mode === 'parent' && err.conflict)) display('signup');
      error.textContent = accountMessage(err);
      error.hidden = false;
    } finally {
      busy(false);
    }
  });

  if (routes[location.hash]) readRoute();
  if (window.location?.search === '?signupPreview=1') openSignupPreview();

  try {
    connecting = startAuth();
    await connecting;
  } catch (err) {
    showToast(accountMessage(err));
  } finally {
    connecting = null;
    if (initialLabRoute && !routes[location.hash]) restoreLabPage(location.hash);
  }
}

// UI rehearsal only. It has no access to sign-up callbacks or provider credentials.
function openSignupPreview() {
  const dialog = $('#signupPreview');
  const input = $('#previewCode');
  const error = $('#previewError');
  const screens = [
    ['Parent or guardian setup', 'This walkthrough uses sample contact details. No messages are sent and no account is created.', 'Try email verification'],
    ['Check your email', 'Enter the sample code for parent@example.com.', 'Verify email'],
    ['Check your phone', 'Enter the sample code for the phone ending in 0100.', 'Verify phone'],
    ['Parent permission', 'The sample contacts are verified. A parent still needs to review how data is used and give permission before a child profile can be created.', 'Finish preview']
  ];
  let step = 0, sample;
  function nextSample() {
    sample = step === 1 ? (sample === '234567' ? '456789' : '234567') : (sample === '654321' ? '876543' : '654321');
    $('#sampleCode').textContent = 'Sample code: ' + sample;
    input.value = '';
    error.hidden = true;
    input.focus();
  }
  function render() {
    const [title, note, action] = screens[step];
    $('#previewTitle').textContent = title;
    $('#previewNote').textContent = note;
    $('#previewNext').textContent = action;
    $('#previewBack').hidden = step === 0;
    error.hidden = true;
    $('#previewEntry').hidden = input.disabled = step !== 1 && step !== 2;
    if (input.disabled) $('#previewTitle').focus();
    else nextSample();
  }
  $('#exitPreview').onclick = () => dialog.close();
  $('#newSample').onclick = nextSample;
  $('#previewBack').onclick = () => { step--; render(); };
  $('#previewForm').onsubmit = event => {
    event.preventDefault();
    if (!input.disabled && input.value !== sample) {
      error.textContent = 'Try the sample code shown above.';
      error.hidden = false;
      input.focus();
      return;
    }
    if (step === screens.length - 1) return dialog.close();
    step++;
    render();
  };
  dialog.addEventListener('close', () => {
    input.value = '';
    history.replaceState(null, '', location.pathname);
  });
  dialog.showModal();
  render();
}

async function initPermissionPage() {
  $('#permissionPage').hidden = false;
  document.title = 'Parent permission | NeuroLab';
  const token = location.hash.slice(1);
  history.replaceState(null, '', location.pathname + location.search);
  const review = $('#permissionReview'), status = $('#permissionStatus');
  const approve = $('#approveAccount'), decline = $('#declineAccount');
  const error = $('#permissionError');
  function finish(title, note) {
    $('#permissionTitle').textContent = title;
    document.title = title + ' | NeuroLab';
    status.textContent = note;
    review.hidden = true;
    $('#permissionHome').hidden = false;
  }
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
    return finish('Link needed', 'Open the private link in your NeuroLab email to review the request.');
  }
  try {
    const result = await signupRequest('review', {token});
    status.textContent = 'Your child wants to join NeuroLab with ' + result.account + '.';
    review.hidden = false;
  } catch (err) {
    return finish('Request unavailable', accountMessage(err));
  }
  async function decide(decision) {
    if (approve.disabled) return;
    approve.disabled = decline.disabled = true;
    error.hidden = true;
    try {
      const result = await signupRequest('decision', {token, decision});
      if (result.approved) finish('Account approved', 'Your child can now log in with their original email and password. We emailed you both.');
      else finish('Request declined', 'No account was created. Your child can still build as a guest.');
    } catch (err) {
      if (err.expired) return finish('Request unavailable', accountMessage(err));
      error.textContent = accountMessage(err);
      error.hidden = false;
      approve.disabled = decline.disabled = false;
    }
  }
  approve.onclick = () => decide('approve');
  decline.onclick = () => decide('decline');
}
