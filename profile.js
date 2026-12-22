// Account data stays on the server. The banner always reflects the last verified contact.
function initProfileSettings(getConnection) {
  const dialog = $('#settingsDialog'), form = $('#settingsForm');
  const fields = $('#settingsFields'), save = $('#saveSettings'), status = $('#settingsStatus');
  const banner = $('#emailBanner');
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
    banner.hidden = !profile.ready && !profile.missingGuardian;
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
      timer = setTimeout(refresh, next.getTime() - Date.now());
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
        if (dialog.open) showStatus(accountMessage(err), true);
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
      : profile.ready ? 'Verify your personal email to take over password recovery from your guardian.'
      : profile.family ? 'Your guardian receives password resets and approves birthday changes.'
      : 'If you change your email, we’ll send a link to verify it.';
  }

  async function open(focusEmail = false) {
    if (!account || dialog.open || saving) return;
    fields.disabled = save.disabled = true;
    form.reset();
    $('#settingsUser').textContent = account.displayName ? '@' + account.displayName : '';
    showStatus('Loading…');
    dialog.showModal();
    const profile = await refresh();
    if (!dialog.open || !profile) return;
    fill(profile);
    fields.disabled = save.disabled = false;
    showStatus('');
    (focusEmail && !email.disabled ? email : firstName).focus();
  }
  $('#bannerAction').onclick = () => open(true);
  for (const button of $$('.settings-button')) button.addEventListener('click', () => open());
  $('#settingsClose').onclick = () => dialog.close();
  dialog.addEventListener('close', () => {
    form.reset();
    if (current?.family && !saving) refresh();
  });
  window.addEventListener('focus', () => {
    if (!dialog.open && !saving && current?.family) refresh();
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (saving || !account) return;
    const user = account;
    const changes = { firstName: firstName.value, lastName: lastName.value, birthday: birthday.value,
      email: email.disabled ? '' : email.value.trim() };
    saving = fields.disabled = save.disabled = true;
    showStatus('Saving…');
    try {
      const { sdk } = getConnection();
      await sdk.reload(user);
      await sdk.reauthenticateWithCredential(user, sdk.EmailAuthProvider.credential(user.email, password.value));
      const result = await signupRequest('edit', { ...changes, token: await user.getIdToken(true) });
      const profile = await refresh();
      if (profile && dialog.open) {
        fill(profile);
        showStatus(result.message);
      }
    } catch (err) {
      showStatus(accountMessage(err), true);
    } finally {
      password.value = '';
      saving = fields.disabled = save.disabled = false;
    }
  });
  return { refresh };
}

function initAccountAction() {
  const token = location.hash.slice(1);
  const action = new URLSearchParams(location.search).get('account');
  history.replaceState(null, '', location.pathname);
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
        $('#actionHome').href = '/#/login';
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
