// Firebase manages persistent sign-in. Guest drafts stay in memory.
let account = null;
let switchingAccount = false;
let writes = Promise.resolve();
let pendingWrites = 0;

async function firebaseRequest(url, options) {
  const response = await fetch(url, {
    cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(15000), ...options
  });
  if (response.ok) {
    if (response.status === 204) return {};
    try { return await response.json(); }
    catch { throw new Error('Could not confirm your saved projects. Please try again.'); }
  }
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
  return { auth, sdk };
}

function accountMessage(err) {
  const messages = {
    'auth/email-already-in-use': 'This email is already registered. Try logging in.',
    'auth/invalid-credential': 'Check your username and password and try again.',
    'auth/invalid-email': 'Enter a valid email address.',
    'auth/user-token-expired': 'Your account changed. Log in again to continue.',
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
  return firebaseRequest(url + suffix, {
    ...options, headers: {
      Authorization: 'Bearer ' + token, 'Content-Type': 'application/json'
    }
  });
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
          list.push({ ...project, id: doc.name.split('/').pop() });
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
  const options = action === 'delete' ? { method: 'DELETE' } : {
    method: 'PATCH', body: JSON.stringify({ fields: { project: { stringValue: JSON.stringify(project) } } })
  };
  pendingWrites++;
  const result = writes.then(() => cloudRequest(owner, suffix, options)).finally(() => pendingWrites--);
  writes = result.catch(() => { });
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
  // A cold start or interrupted proxy connection can return an empty response.
  // Only retry link delivery with a request ID the server can recognize.
  const requestId = action === 'send-link' && window.crypto?.randomUUID?.();
  const body = JSON.stringify(requestId ? {...data, requestId} : data);
  const send = () => fetch(API + '/signup/' + action, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    cache: 'no-store', body, signal: AbortSignal.timeout(120000)
  });
  let response, result;
  for (let attempt = 0; attempt < 2; attempt++) {
    try { response = await send(); }
    catch (err) {
      if (!requestId || attempt || err.name !== 'TypeError') throw err;
      await new Promise(resolve => setTimeout(resolve, 1200));
      continue;
    }
    try { result = await response.json(); } catch { result = null; }
    if (result || !requestId || attempt || (!response.ok && response.status < 500)) break;
    await new Promise(resolve => setTimeout(resolve, 1200));
  }
  if (!response.ok || !result || typeof result !== 'object' || Array.isArray(result) ||
      (action === 'send-link' && result.sent !== true)) {
    const message = response.status === 404 ? 'Restart the NeuroLab server to enable account services.'
      : typeof result?.detail === 'string' ? result.detail
      : action === 'send-link' ? 'We couldn’t confirm delivery. Check your inbox first. If there’s no link, try again in a minute.'
      : 'The account service didn’t respond. Please try again in a moment.';
    const err = new Error(message);
    err.sessionExpired = response.status === 401;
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
  const { firstName, lastName, birthday, email: emailField, password } = form.elements;
  const { guardian } = form.elements;
  let checkedName, sent, linkEmail, confirmationToken;
  let pendingDraft, workspaceView;
  if (location.search === '?confirm=1') {
    confirmationToken = location.hash.slice(1);
    // Keep the one-time token out of later navigation and history entries.
    history.replaceState(null, '', location.pathname + '#/confirm');
  }
  function clearSignup() {
    checkedName = linkEmail = confirmationToken = null;
    guardian.value = '';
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
  const settings = initProfileSettings(() => connection);
  const routes = {
    '#/login': 'login', '#/join': 'signup', '#/reset': 'reset',
    '#/join/details': 'details', '#/join/parent': 'parent', '#/join/sent': 'sent',
    '#/join/email': 'email', '#/join/link': 'link', '#/confirm': 'confirm'
  };
  const initialLabRoute = location.hash === '#/community' || location.hash.startsWith('#/community/') || location.hash.startsWith('#/project/') || location.hash === '#/projects';
  let pendingRoute;

  function showAccountPage(action) {
    const hash = Object.keys(routes).find(key => routes[key] === action);
    if (accountPage.hidden) {
      returnFocus = document.activeElement;
      workspaceView = labRoute() ? canvasView() : null;
    }
    if (pendingRoute === undefined && hash !== location.hash) {
      const depth = routes[location.hash] ? history.state?.accountDepth || 0 : 0;
      history.pushState({fromLab:true, previous:location.hash, accountDepth:depth + 1}, '', hash);
    }
    document.title = $('#accountTitle').textContent + ' | NeuroLab';
    accountPage.hidden = false;
    accountPage.scrollTop = 0;
  }

  function leaveAccountPage() {
    if (accountPage.hidden) return;
    clearSignup();
    form.reset();
    accountPage.hidden = true;
    if (workspaceView && labRoute()) sizeCanvas(workspaceView);
    workspaceView = null;
    document.title = 'NeuroLab';
    if (routes[location.hash]) {
      if (history.state?.accountDepth && labRoute()) history.go(-history.state.accountDepth);
      else visitPage(labRoute(), true);
    }
    returnFocus?.focus?.({ preventScroll: true });
    returnFocus = null;
  }

  function readRoute() {
    if (submit.disabled) {
      pendingRoute = location.hash;
      return;
    }
    if (leave.open) leave.close();
    if ($('#projectDialog').open) $('#projectDialog').close();
    if (location.hash === '#/settings' && account) return settings.open();
    settings.hide();
    let action = routes[location.hash];
    if (!action) {
      leaveAccountPage();
      restoreLabPage(location.hash);
      return;
    }
    if (account) return visitPage(labRoute(), true);
    if (action === 'confirm' && !/^[A-Za-z0-9_-]{43}$/.test(confirmationToken || '')) {
      visitPage('#/login', true);
      display('login');
      error.textContent = 'Open the confirmation link in your email to finish signing up.';
      error.hidden = false;
      return;
    }
    const age = ageOnDate(birthday.value);
    if ((['details', 'parent', 'email', 'link'].includes(action) &&
      (checkedName !== username.value || password.value.length < 12)) ||
      (['parent', 'email', 'link'].includes(action) &&
        (age === null || !firstName.value.trim() || !lastName.value.trim() ||
          (age < 13) !== (action === 'parent'))) ||
      (action === 'link' && (!linkEmail || linkEmail !== emailField.value.trim())) ||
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
          const status = await signupRequest('approved', { token: await user.getIdToken() });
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
    pendingDraft = null;
    leaveAccountPage();
    showAccount(user);
    refreshSharing();
    settings.refresh();
    if (state.projectId) saveProject();
    for (const project of projects.values()) {
      if (!project.sessionOnly) continue;
      const saved = { ...project };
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
    const { auth, sdk } = connection;
    restoring = true;
    sdk.onAuthStateChanged(auth, user => {
      if (restoring || switchingAccount || submit.disabled) return;
      if (account && user?.uid !== account.uid) clearSession();
      else if (!account && user && (!state.projectId ||
        (pendingDraft?.id === state.projectId && pendingDraft.email === user.email?.toLowerCase() &&
          pendingDraft.username === user.displayName?.toLowerCase()))) {
        return loadLibrary(user);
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
    const sent = mode === 'sent';
    const login = mode === 'login', confirm = mode === 'confirm';
    const email = mode === 'email', link = mode === 'link';
    const showEmail = email || reset;
    const showPassword = signup || login || confirm;
    error.hidden = true;
    if (login || sent || confirm) password.value = '';
    const titles = {
      sent: 'Request sent', details: 'About you', parent: 'Parent permission needed to continue',
      signup: 'Create account', reset: 'Reset password', login: 'Log in',
      email: 'Your email', link: 'Check your email', confirm: 'Confirm account'
    };
    $('#accountTitle').textContent = titles[mode];
    const actions = {
      reset: 'Send reset link',
      signup: 'Next', details: 'Continue', email: 'Send confirmation link', link: 'Resend link',
      parent: 'Send approval link', sent: 'Continue as guest',
      confirm: 'Confirm and log in'
    };
    submit.textContent = actions[mode] || titles[mode];
    const notes = {
      reset: 'Enter your email, or your parent or guardian’s email if they manage your account.',
      parent: 'We’ll email your parent or guardian a link to review and approve your account.',
      link: 'We sent a link to ' + linkEmail + '. Open it within 24 hours to confirm your account and log in.',
      confirm: 'Enter the password you chose when you signed up.',
      sent: 'Once your parent or guardian approves, log in with the username and password you chose.'
    };
    $('#accountNote').hidden = !notes[mode];
    $('#accountNote').textContent = notes[mode] || '';
    guardian.disabled = !parent;
    $('#detailsStep').hidden = firstName.disabled = lastName.disabled = birthday.disabled = !details;
    $('#usernameStep').hidden = username.disabled = !signup && !login;
    $('#usernameHint').hidden = !signup;
    $('#emailLabel').hidden = emailField.disabled = !showEmail;
    emailField.autocomplete = 'email';
    $('#emailHint').hidden = !email;
    if (email) emailField.setAttribute('aria-describedby', 'emailHint');
    else emailField.removeAttribute('aria-describedby');
    $('#credentials').hidden = !showEmail && !showPassword;
    $('#parentOptions').hidden = !parent;
    toggle.hidden = parent || details;
    $('#forgotPassword').hidden = mode !== 'login';
    $('#passwordHint').hidden = !signup;
    $('#passwordLabel').hidden = password.disabled = !showPassword;
    password.autocomplete = signup ? 'new-password' : 'current-password';
    password.minLength = signup ? 12 : 1;
    toggle.textContent = login ? 'Create account' : 'Log in';
    showAccountPage(action);
    if (details) firstName.focus();
    else if (signup || login) username.focus();
    else if (parent) guardian.focus();
    else if (confirm) password.focus();
    else if (sent || link) submit.focus();
    else emailField.focus();
  }

  for (const button of $$('.logout-button')) {
    button.addEventListener('click', () => {
      $('#logoutNote').textContent = account.displayName ? 'Log out of @' + account.displayName + '?' : 'Log out?';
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
    else {
      const name = username.value;
      clearSignup();
      username.value = name;
      display('login');
    }
  };
  $('#accountCancel').onclick = () => {
    if (!['signup', 'login'].includes(mode)) return goBack(leaveAccountPage);
    const previous = history.state?.previous;
    const other = mode === 'signup' ? '#/login' : '#/join';
    if (previous === other) {
      clearSignup();
      history.replaceState({ fromLab: true, accountDepth: history.state.accountDepth }, '', other);
      return display(routes[other]);
    }
    if (history.state?.accountDepth) return history.go(-history.state.accountDepth);
    if (previous === '' || previous === labRoute()) return history.back();
    const destination = labRoute();
    visitPage(destination, true);
    leaveAccountPage();
    restoreLabPage(destination);
  };
  accountPage.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !submit.disabled) $('#accountCancel').onclick();
  });

  function busy(value) {
    submit.disabled = toggle.disabled = $('#accountCancel').disabled =
      $('#forgotPassword').disabled = value;
    for (const field of [emailField, username, password, guardian, firstName, lastName, birthday]) {
      field.readOnly = value;
    }
    if (!value && pendingRoute !== undefined) {
      pendingRoute = undefined;
      readRoute();
    }
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled) return;
    if (mode === 'sent') return leaveAccountPage();
    error.hidden = true;
    const email = emailField.value.trim();
    const age = ageOnDate(birthday.value);
    if (mode === 'signup') {
      if (!/^[A-Za-z0-9_]{3,20}$/.test(username.value) || password.value.length < 12) {
        error.textContent = 'Choose a valid username and a password with at least 12 characters.';
        error.hidden = false;
        return;
      }
      busy(true);
      submit.textContent = 'Continuing…';
      try {
        await signupRequest('username', { username: username.value });
        checkedName = username.value;
        display('details');
      } catch (err) {
        submit.textContent = 'Next';
        error.textContent = accountMessage(err);
        error.hidden = false;
      } finally {
        busy(false);
      }
      return;
    }
    if (mode === 'details') {
      if (age === null || !firstName.value.trim() || !lastName.value.trim()) {
        error.textContent = age === null ? 'Enter a valid date of birth.' : 'Enter your first and last name.';
        error.hidden = false;
        return;
      }
      if (age < 13) setParentRequest('1');
      return display(age < 13 ? 'parent' : 'email');
    }
    const previousText = submit.textContent;
    busy(true);
    try {
      if (mode === 'reset') {
        submit.textContent = 'Sending…';
        await signupRequest('recover', { email });
        display('login');
        $('#accountNote').hidden = false;
        $('#accountNote').textContent = 'If that email is linked to an account, look for “Reset your NeuroLab password” in the inbox or spam folder. Use the newest link within 30 minutes.';
        return;
      }
      const details = { firstName: firstName.value.trim(), lastName: lastName.value.trim(), birthday: birthday.value };
      if (mode === 'parent') {
        if (age === null || age >= 13) return display('details');
        submit.textContent = 'Sending…';
        await signupRequest('parent-request', {
          email: guardian.value.trim(), username: username.value, password: password.value, ...details
        });
        sent = true;
        clearSignup();
        display('sent');
        return;
      }
      if (connecting) await connecting;
      if (account) return;
      if (!connection) await startAuth();
      if (account) return;
      const { auth, sdk } = connection;
      if (mode === 'email' || mode === 'link') {
        if (age === null || age < 13) return display('details');
        submit.textContent = 'Sending…';
        const draft = workspaceView && !state.community && labRoute() ? currentProject(workspaceView) : null;
        await signupRequest('send-link', { email, username: username.value, password: password.value, ...details,
          ...(draft && {draft:JSON.stringify(draft)}) });
        pendingDraft = draft && {id:draft.id, email:email.toLowerCase(), username:username.value.toLowerCase()};
        linkEmail = email;
        display('link');
        return;
      }
      if (mode === 'confirm') {
        submit.textContent = 'Continuing…';
        const result = await signupRequest('confirm', { token: confirmationToken, password: password.value });
        confirmationToken = null;
        setParentRequest(null);
        const chosenPassword = password.value;
        visitPage('#/login', true);
        display('login');
        const session = await sdk.signInWithEmailAndPassword(auth, result.email, chosenPassword);
        await loadLibrary(session.user);
        return;
      }
      submit.textContent = 'Logging in…';
      const login = await signupRequest('login', { username: username.value, password: password.value });
      const session = await sdk.signInWithEmailAndPassword(auth, login.email, password.value);
      await loadLibrary(session.user);
    } catch (err) {
      submit.textContent = previousText;
      if (err.conflict && /username/i.test(err.message) && ['email', 'link', 'parent'].includes(mode)) {
        display('signup');
      } else if (err.expired && mode === 'confirm') {
        confirmationToken = null;
        display('login');
      }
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
    if (location.hash === '#/settings') readRoute();
    else if (initialLabRoute && !routes[location.hash]) restoreLabPage(location.hash);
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
    const result = await signupRequest('review', { token });
    status.textContent = 'Your child wants to join NeuroLab as ' + result.account + '.';
    review.hidden = false;
  } catch (err) {
    return finish('Request unavailable', accountMessage(err));
  }
  async function decide(decision) {
    if (approve.disabled) return;
    approve.disabled = decline.disabled = true;
    error.hidden = true;
    try {
      const result = await signupRequest('decision', { token, decision });
      if (result.approved) finish('Account approved', 'Your child can now log in with the username and password they chose.');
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
