// Account data stays on the server. The banner always reflects the last verified contact.
function initProfileSettings(getConnection) {
  const page = $('#settingsPage'), overview = $('#settingsOverview'), form = $('#settingsForm');
  const fields = $('#settingsFields'), save = $('#saveSettings'), status = $('#settingsStatus');
  const banner = $('#emailBanner');
  const rename = $('#usernameForm');
  rename.hidden = true;
  const { firstName, lastName, birthday, email, password } = form.elements;
  let current, timer, pending, saving = false;

  function showStatus(text, error = false) {
    status.textContent = text;
    status.classList.toggle('has-error', error);
  }

  function updateAge() {
    const years = ageOnDate(birthday.value);
    $('#settingsAge').textContent = years === null ? '' : 'Age ' + years;
  }
  birthday.addEventListener('input', updateAge);

  async function readProfile(user) {
    const profile = await signupRequest('profile', { token: await user.getIdToken() });
    if (user !== account) return;
    current = profile;
    banner.hidden = !!profile.guardianPending || (!profile.ready && !profile.missingGuardian);
    if (!page.hidden && form.hidden && rename.hidden) summarize(profile);
    $('#bannerAction').hidden = false;
    $('#bannerText').textContent = profile.missingGuardian
      ? 'Add a parent or guardian email for password resets.'
      : 'You’re 13 or older! Add your own email to manage your account and get updates.';
    $('#bannerAction').textContent = profile.missingGuardian ? 'Set up recovery' : 'Add my email';
    clearTimeout(timer);
    // A tab can stay open across a birthday. Recheck at midnight and on return.
    if (profile.family) {
      const next = new Date();
      next.setHours(24, 0, 5, 0);
      timer = setTimeout(refresh, Math.min(next.getTime() - Date.now(), profile.missingGuardian || profile.ready || profile.pendingBirthday ? 30000 : Infinity));
    }
    return profile;
  }

  function refresh() {
    if (!account) return;
    if (!pending) {
      pending = readProfile(account).catch(err => {
        if (current?.ready && (err.sessionExpired || err.code === 'auth/user-token-expired')) {
          $('#bannerText').textContent = 'Your account changed. Log out and log in again to refresh your details.';
          $('#bannerAction').hidden = true;
        }
        if (!page.hidden) showStatus(accountMessage(err), true);
        else if (account) {
          clearTimeout(timer);
          timer = setTimeout(refresh, 60000);
        }
      }).finally(() => { pending = null; });
    }
    return pending;
  }

  function fill(profile) {
    firstName.value = profile.firstName;
    lastName.value = profile.lastName;
    birthday.value = profile.birthday;
    updateAge();
    email.value = profile.email;
    email.disabled = $('#contactLabel').hidden = profile.family && !profile.ready && !profile.missingGuardian;
    email.required = !profile.family || profile.missingGuardian;
    $('#contactCaption').textContent = profile.missingGuardian ? 'Parent or guardian email' :
      profile.ready ? 'Your personal email' : 'Email';
    $('#settingsHint').textContent = profile.missingGuardian
      ? 'Ask your guardian to verify this inbox and your birthday.'
      : profile.ready ? 'Use your own email for password resets. It must be different from your parent or guardian’s email.'
      : profile.family ? 'Your guardian receives password resets and approves birthday changes.'
      : 'If you change your email, we’ll send a link to verify it.';
  }

  function displayDate(value) {
    return value ? new Date(value + 'T12:00:00').toLocaleDateString('en-US', {dateStyle:'long'}) : 'Not set';
  }

  function summarize(p) {
    const name = p.username || account.displayName;
    $('#savedUsername').textContent = name || 'Not set';
    $('#settingsUser').textContent = name ? '@' + name : '';
    $('#savedFirst').textContent = p.firstName || 'Not set';
    $('#savedLast').textContent = p.lastName || 'Not set';
    $('#savedBirthday').textContent = displayDate(p.birthday);
    $('#savedAge').textContent = p.birthday ? String(ageOnDate(p.birthday)) : 'Not set';
    $('#savedContactLabel').textContent = p.family ? 'Parent or guardian email' : 'Email';
    $('#savedContact').textContent = p.family ? p.guardianHint || 'Not set' : p.email || 'Not set';
    $('#profileNote').textContent = p.guardianPending
      ? 'Waiting for your guardian to confirm these details. Ask them to open the link within 30 minutes.'
      : p.missingGuardian ? 'Your earlier signup did not save these details. Add them once to set up password recovery.'
      : p.pendingBirthday ? 'Waiting for your guardian to approve your birthday change to ' + displayDate(p.pendingBirthday) + '.'
      : p.pendingEmail ? 'Check ' + p.pendingEmail + ' for a verification link.'
      : p.ready ? 'You can now add your own email for password resets and updates.'
      : p.family ? 'Your guardian receives password reset links.' : '';
    $('#editDetails').textContent = p.guardianPending ? 'Update request' : p.missingGuardian ? 'Set up recovery' : 'Edit details';
    overview.hidden = false;
  }

  function edit(focusEmail = false) {
    if (!current || saving) return;
    form.reset();
    fill(current);
    form.hidden = false;
    overview.hidden = true;
    fields.disabled = save.disabled = false;
    showStatus('');
    (focusEmail && !email.disabled ? email : firstName).focus();
  }

  async function open(focusEmail = false) {
    if (!account || !page.hidden) return;
    // A modal projects list would keep the settings page behind it and inert.
    const projectsPage = $('#projectsPage');
    if (projectsPage.open) projectsPage.close();
    visitPage('#/settings');
    document.title = 'Account settings | NeuroLab';
    page.hidden = false;
    page.scrollTop = 0;
    form.hidden = overview.hidden = true;
    $('#settingsUser').textContent = account.displayName ? '@' + account.displayName : '';
    $('#settingsTitle').focus({preventScroll:true});
    showStatus('Loading…');
    const profile = await refresh();
    if (page.hidden || !profile) return;
    showStatus('');
    summarize(profile);
    if (focusEmail && !profile.guardianPending && (profile.missingGuardian || profile.ready)) edit(true);
  }

  function hide() {
    if (page.hidden) return;
    page.hidden = true;
    rename.hidden = true;
    rename.reset();
    form.reset();
    document.title = 'NeuroLab';
  }

  $('#bannerAction').onclick = () => open(true);
  for (const button of $$('.settings-button')) button.addEventListener('click', () => open());
  $('#editDetails').onclick = () => edit();
  $('#changeUsername').onclick = () => {
    if (!current || saving) return;
    overview.hidden = true;
    rename.hidden = false;
    rename.elements.handle.value = current.username || account.displayName || '';
    rename.elements.handle.focus();
    showStatus('');
  };
  $('#cancelUsername').onclick = () => {
    rename.reset();
    rename.hidden = true;
    showStatus('');
    summarize(current);
  };
  rename.addEventListener('submit', async event => {
    event.preventDefault();
    if (!account || saving) return;
    const user = account;
    const {handle, currentPassword} = rename.elements;
    const username = handle.value.trim();
    saving = handle.disabled = $('#saveUsername').disabled = $('#cancelUsername').disabled = true;
    showStatus('Saving…');
    try {
      const {sdk} = getConnection();
      await sdk.reload(user);
      await sdk.reauthenticateWithCredential(user, sdk.EmailAuthProvider.credential(user.email, currentPassword.value));
      const result = await signupRequest('rename', {username, token:await user.getIdToken(true)});
      if (account !== user) return;
      current.username = result.username;
      for (const label of $$('.profile-name')) label.textContent = '@' + result.username;
      rename.hidden = true;
      summarize(current);
      showStatus('Username saved. Use ' + result.username + ' to log in.');
      if ($('#taskModal').classList.contains('active')) loadCommunity();
      sdk.reload(user).catch(() => {});
    } catch (err) {
      showStatus(accountMessage(err), true);
    } finally {
      currentPassword.value = '';
      saving = handle.disabled = $('#saveUsername').disabled = $('#cancelUsername').disabled = false;
    }
  });
  $('#cancelDetails').onclick = () => {
    form.reset();
    form.hidden = true;
    showStatus('');
    summarize(current);
  };
  $('#settingsBack').onclick = () => goBack(() => {
    hide();
    visitPage(labRoute(), true);
  });
  window.addEventListener('focus', () => {
    if (!saving && (current?.family || current?.pendingEmail || !page.hidden)) refresh();
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (saving || !account) return;
    const user = account;
    const changes = { firstName: firstName.value, lastName: lastName.value, birthday: birthday.value,
      email: email.disabled ? '' : email.value.trim() };
    saving = $('#cancelDetails').disabled = fields.disabled = save.disabled = true;
    showStatus('Saving…');
    try {
      const { sdk } = getConnection();
      await sdk.reload(user);
      await sdk.reauthenticateWithCredential(user, sdk.EmailAuthProvider.credential(user.email, password.value));
      const result = await signupRequest('edit', { ...changes, token: await user.getIdToken(true) });
      const profile = await refresh();
      if (profile && !page.hidden) {
        form.hidden = true;
        summarize(profile);
        showStatus(result.message);
      }
    } catch (err) {
      showStatus(accountMessage(err), true);
    } finally {
      password.value = '';
      saving = $('#cancelDetails').disabled = fields.disabled = save.disabled = false;
    }
  });
  return { refresh, open, hide };
}

function initAccountAction() {
  const token = location.hash.slice(1);
  const action = new URLSearchParams(location.search).get('account');
  // Remove the private fragment but keep the action page distinct. A hash-only
  // link would leave the reset form open because this page has no app router.
  history.replaceState(null, '', location.pathname + location.search);
  const form = $('#actionForm'), submit = $('#actionSubmit'), error = $('#actionError');
  const fields = $('#newPasswordFields'), title = $('#actionTitle'), note = $('#actionNote');
  const actions = {
    reset: ['Choose a new password', 'Reset password', 'Password reset. Log in with your username and new password.'],
    email: ['Verify your email', 'Verify email', 'Your email is verified. Future password resets will go to this address. Log in again with your usual username if asked.'],
    guardian: ['Confirm guardian email', 'Confirm recovery', 'Your email is confirmed for password resets.'],
    birthday: ['Review birthday change', 'Approve change', 'The birthday has been updated.']
  };
  $('#actionPage').hidden = false;
  if (!Object.hasOwn(actions, action) || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
    title.textContent = 'Link unavailable';
    note.textContent = 'Open the latest link from your email.';
    submit.hidden = true;
    return;
  }
  const [heading, label, success] = actions[action];
  document.title = heading + ' | NeuroLab';
  title.textContent = heading;
  submit.textContent = label;
  fields.hidden = fields.disabled = action !== 'reset';
  if (action === 'guardian' || action === 'birthday') {
    note.textContent = 'As the parent or guardian, I confirm the birthday in the email is correct.';
  }
  form.onsubmit = async event => {
    event.preventDefault();
    if (submit.disabled) return;
    const { password, repeat } = form.elements;
    if (action === 'reset' && password.value !== repeat.value) {
      error.textContent = 'The passwords don’t match. Try again.';
      error.hidden = false;
      return;
    }
    error.hidden = true;
    submit.disabled = true;
    try {
      await signupRequest('action', { token, action, password: password.value });
      form.reset();
      submit.hidden = fields.hidden = true;
      title.textContent = 'All set!';
      note.textContent = success;
      if (action === 'reset') {
        $('#actionHome').href = location.pathname + '#/login';
        $('#actionHome').textContent = 'Log in';
      }
    } catch (err) {
      error.hidden = false;
      error.textContent = accountMessage(err);
      submit.disabled = !!err.expired;
      if (err.expired) submit.hidden = fields.hidden = true;
    }
  };
}
