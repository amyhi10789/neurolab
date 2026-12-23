/* Public profiles for NeuroLab.
   - A search bar in the top right corner of every page: anyone can look up a username, signed in or not.
   - A public profile page: picture, bio and published projects.
   - A "Profile" tab in the account menu (between My projects and Account settings) to edit your own.
   Needs: buddy.js (coach faces), training.js (postJSON), projects.js (openCommunity), accounts.js (account).
   Load it after the other scripts: <script src="publicprofile.js?v=1"></script> */
(function () {
  const NS = 'http://www.w3.org/2000/svg';
  const BIO_LIMIT = 160;
  const MIN_SEARCH = 2;
  let counter = 0;

  const esc = text => String(text).replace(/[&<>"']/g, ch => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[ch]));
  const signedIn = () => { try { return typeof account !== 'undefined' && account ? account : null; } catch { return null; } };
  const toast = message => { try { showToast(message); } catch { /* optional */ } };

  async function api(path, body, signal) {
    if (typeof postJSON !== 'function') throw new Error('Profiles are unavailable right now.');
    const response = await postJSON('/profiles/' + path, body, signal || AbortSignal.timeout(20000));
    return response.json();
  }
  async function authed(path, body) {
    const user = signedIn();
    if (!user) throw new Error('Log in to edit your profile.');
    return api(path, {...body, token: await user.getIdToken()});
  }
  const friendly = (err, fallback) =>
    err?.name === 'BackendError' || (err instanceof Error && err.message && !/fetch|network|timeout|timed out|abort|load failed/i.test(err.message))
      ? err.message : fallback;

  // ---- Styles -----------------------------------------------------------------------
  const css = document.createElement('style');
  css.textContent = `
.pp-avatar { display: inline-grid; place-items: center; width: var(--s, 40px); height: var(--s, 40px); border-radius: 50%;
  overflow: hidden; background: #ece6ff; flex: none; vertical-align: middle }
.pp-avatar img, .profile-button .pp-avatar svg, .pp-avatar svg { width: 100%; height: 100%; display: block; object-fit: cover }
.pp-face, .pp-face * { animation: none !important }
.profile-button.has-avatar { padding: 0; overflow: hidden }
.profile-button.has-avatar > svg { display: none }
.profile-button .pp-avatar { --s: 38px }

.pp-search { position: relative; display: flex; align-items: center }
.pp-search > svg { position: absolute; left: 11px; width: 16px; height: 16px; stroke: var(--muted, #7d7490); fill: none;
  stroke-width: 2.4; stroke-linecap: round; pointer-events: none }
.pp-search input { width: 176px; height: 38px; padding: 0 12px 0 33px; border: 1.5px solid var(--line, #e2dcef); border-radius: 999px;
  background: #fff; color: var(--ink, #2b2733); font: inherit; font-size: 13px; font-weight: 700 }
.pp-search input:focus { outline: 3px solid #bda4ee; outline-offset: 1px; border-color: var(--violet, #7250ae) }
.pp-search input::-webkit-search-cancel-button { display: none }
.pp-results { position: absolute; top: calc(100% + 6px); right: 0; z-index: 30; width: 270px; max-height: 330px; overflow: auto; margin: 0;
  padding: 5px; list-style: none; background: #fff; border: 1px solid var(--line, #e2dcef); border-radius: 16px; box-shadow: 0 8px 28px #3726411f }
.pp-results[hidden] { display: none }
.pp-option { display: flex; gap: 10px; align-items: center; padding: 7px 9px; border-radius: 11px; cursor: pointer; font-size: 14px; font-weight: 800; color: var(--ink, #2b2733) }
.pp-option:hover, .pp-option.active { background: var(--mist, #f1ecff) }
.pp-option small { display: block; color: var(--muted, #7d7490); font-size: 12px; font-weight: 600; max-width: 190px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap }
.pp-note { padding: 10px 12px; color: var(--muted, #7d7490); font-size: 13px; line-height: 1.4 }
.pp-search-open { display: none; place-items: center; width: 38px; height: 38px; padding: 0 !important; border-radius: 50%;
  background: var(--mist, #f1ecff); color: var(--violet, #7250ae); flex: none }
.pp-search-open svg { width: 19px; height: 19px; stroke: currentColor; fill: none; stroke-width: 2.4; stroke-linecap: round }
.pp-search-open:hover { background: #e7dcff }
@media (max-width: 960px) { .pp-search { display: none } .pp-search-open { display: grid } }

dialog.pp-dialog { width: min(580px, 94vw); max-height: 90vh; padding: 24px; color: var(--ink, #2b2733); border: 1px solid var(--line, #e2dcef);
  border-radius: 24px; box-shadow: 0 16px 56px #37264124; overflow: auto }
dialog.pp-dialog::backdrop { background: #382d4866 }
dialog.pp-dialog:focus { outline: none }
.pp-close { position: absolute; top: 12px; right: 12px; width: 34px; height: 34px; border-radius: 50%; background: var(--mist, #f1ecff);
  color: var(--violet, #7250ae); font-size: 20px; line-height: 1 }
.pp-dialog h2 { margin: 0; font-size: 22px; overflow-wrap: anywhere }
.pp-dialog h3 { margin: 22px 0 10px; font-size: 15px }
.pp-head { display: flex; gap: 18px; align-items: center; padding-right: 34px }
.pp-head .pp-avatar { --s: 96px; border: 3px solid #fff; box-shadow: 0 0 0 2px #d9cdf3 }
.pp-bio { margin: 6px 0 0; font-size: 15px; line-height: 1.45; overflow-wrap: anywhere; white-space: pre-line }
.pp-muted { color: var(--muted, #7d7490) }
.pp-projects { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 12px }
.pp-card { display: grid; gap: 4px; padding: 0 0 10px; text-align: left; background: #fff; border: 1.5px solid var(--line, #e2dcef); border-radius: 18px; overflow: hidden; cursor: pointer }
.pp-card:hover { border-color: var(--violet, #7250ae); transform: translateY(-2px) }
.pp-card:focus-visible, .pp-pill:focus-visible, .pp-actions button:focus-visible { outline: 3px solid #bda4ee; outline-offset: 2px }
.pp-art { display: grid; place-items: center; padding: 10px }
.pp-art svg { width: 100%; max-height: 80px; height: auto; fill: none }
.pp-card strong { padding: 0 12px; font-size: 14px; overflow-wrap: anywhere }
.pp-card span.pp-sub { padding: 0 12px; color: var(--muted, #7d7490); font-size: 12px; font-weight: 700 }
.pp-empty { padding: 26px 14px; text-align: center; background: var(--mist, #f1ecff); border-radius: 18px; color: var(--muted, #7d7490); font-weight: 700; line-height: 1.5 }
.pp-foot { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; justify-content: space-between; margin-top: 20px; padding-top: 14px; border-top: 1px solid var(--line, #e2dcef) }
.pp-link { background: none; color: var(--muted, #7d7490); font-size: 13px; font-weight: 800; text-decoration: underline; cursor: pointer }
.pp-report-choices { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; font-size: 13px; font-weight: 800 }
.pp-report-choices[hidden] { display: none }
.pp-pill { padding: 5px 11px; border-radius: 999px; border: 1.5px solid #c9bfd8; background: #fff; color: var(--ink, #2b2733); font-size: 12px; font-weight: 850; cursor: pointer }
.pp-pill:hover { background: var(--mist, #f1ecff) }
.pp-pill[aria-checked="true"] { background: var(--violet, #7250ae); border-color: var(--violet, #7250ae); color: #fff }
.pp-form { display: grid; gap: 16px; margin-top: 14px }
.pp-field > span, .pp-field > legend { display: block; margin-bottom: 6px; font-size: 14px; font-weight: 900 }
.pp-field { border: 0; padding: 0; margin: 0; min-width: 0 }
.pp-row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center }
.pp-edit-top { display: flex; gap: 16px; align-items: center; padding-right: 34px }
.pp-edit-top .pp-avatar { --s: 84px; border: 3px solid #fff; box-shadow: 0 0 0 2px #d9cdf3 }
.pp-form textarea { width: 100%; min-height: 76px; padding: 10px 12px; border: 1.5px solid var(--line, #e2dcef); border-radius: 14px; font: inherit; font-size: 14px; resize: vertical; box-sizing: border-box }
.pp-form textarea:focus { outline: 3px solid #bda4ee; outline-offset: 1px; border-color: var(--violet, #7250ae) }
.pp-hint { margin: 5px 0 0; color: var(--muted, #7d7490); font-size: 12px; line-height: 1.4 }
.pp-check { display: flex; gap: 10px; align-items: flex-start; font-size: 14px; font-weight: 800; line-height: 1.35 }
.pp-check input { margin-top: 3px; width: 17px; height: 17px; accent-color: var(--violet, #7250ae) }
.pp-error { margin: 0; color: #b3263e; font-size: 13px; font-weight: 800 }
.pp-error[hidden] { display: none }
.pp-actions { display: flex; flex-wrap: wrap; gap: 8px; justify-content: flex-end }
.pp-actions button { padding: 10px 16px; border-radius: 12px; font-size: 14px; font-weight: 850; background: var(--mist, #f1ecff); color: var(--violet, #7250ae) }
.pp-actions .pp-primary { background: var(--violet, #7250ae); color: #fff }
.pp-actions button:disabled { opacity: .55; cursor: default }
.pp-search-dialog { padding-top: 22px }
.pp-search-dialog .pp-search { display: flex }
.pp-search-dialog .pp-search input { width: 100% }
.pp-search-dialog .pp-results { position: static; width: auto; max-height: 50vh; margin-top: 10px; box-shadow: none }
.community-card .creator { cursor: pointer }
.community-card .creator:hover { text-decoration: underline }
@media (max-width: 480px) { .pp-head, .pp-edit-top { flex-direction: column; text-align: center; align-items: center; padding-right: 0 } }
@media (prefers-reduced-motion: reduce) { .pp-card:hover { transform: none } }`;
  document.head.append(css);

  // ---- Pictures -----------------------------------------------------------------------
  function avatar(profile, size) {
    const box = document.createElement('span');
    box.className = 'pp-avatar';
    if (size) box.style.setProperty('--s', size + 'px');
    if (profile?.avatar === 'photo' && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(profile.photo || '')) {
      const img = document.createElement('img');
      img.alt = '';
      img.src = profile.photo;
      box.append(img);
    } else if (window.neurolabCoach) {
      box.append(window.neurolabCoach.face(profile?.coach || {}));
    } else {
      box.textContent = (profile?.username || '?')[0].toUpperCase();
    }
    return box;
  }

  // ---- Dialog helpers -----------------------------------------------------------------
  function makeDialog(id, label) {
    const dialog = document.createElement('dialog');
    dialog.id = id;
    dialog.className = 'pp-dialog';
    dialog.setAttribute('aria-label', label);
    dialog.addEventListener('click', event => {
      if (event.target !== dialog) return;
      const box = dialog.getBoundingClientRect();
      if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) dialog.close();
    });
    document.body.append(dialog);
    return dialog;
  }
  let opener = null;
  function open(dialog) {
    if (!dialog.open) {
      opener = document.activeElement;
      dialog.showModal();
    }
  }
  function restoreFocus(dialog) {
    dialog.addEventListener('close', () => {
      if (opener?.isConnected && !document.querySelector('dialog.pp-dialog[open]')) opener.focus({preventScroll: true});
    });
  }
  // Content is rebuilt after a dialog opens, which drops focus. Put it back on the close button.
  function settle(dialog) {
    if (dialog.open && (document.activeElement === dialog || !dialog.contains(document.activeElement))) dialog.querySelector('.pp-close')?.focus({preventScroll: true});
  }
  const closeButton = dialog => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'pp-close';
    button.setAttribute('aria-label', 'Close');
    button.textContent = '×';
    button.onclick = () => dialog.close();
    return button;
  };

  // ---- Public profile page ---------------------------------------------------------------
  const view = makeDialog('ppView', 'Profile');
  restoreFocus(view);
  let viewRequest = 0;
  const me = {user: null, name: '', profile: null};

  function projectCard(item) {
    const task = typeof tasks !== 'undefined' ? tasks[item.task] : null;
    if (!task || !/^[a-f0-9]{64}$/.test(item.id)) return null;
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'pp-card';
    card.dataset.publicId = item.id;
    const art = typeof taskArt !== 'undefined' ? taskArt[item.task] || '' : '';
    card.innerHTML = `<span class="pp-art" style="background:${task.color}"><svg viewBox="0 0 170 120" aria-hidden="true">${art}</svg></span>
      <strong>${esc(item.title)}</strong>
      <span class="pp-sub">${Number(item.count) || 0} block${item.count === 1 ? '' : 's'}</span>`;
    return card;
  }

  function showMessage(text, retry) {
    view.replaceChildren(closeButton(view));
    const p = document.createElement('p');
    p.className = 'pp-empty';
    p.textContent = text;
    view.append(p);
    if (retry) {
      const row = document.createElement('div');
      row.className = 'pp-actions';
      row.innerHTML = '<button type="button" class="pp-primary">Try again</button>';
      row.firstChild.onclick = retry;
      view.append(row);
    }
    settle(view);
  }

  function renderProfile(profile) {
    view.replaceChildren(closeButton(view));
    const head = document.createElement('div');
    head.className = 'pp-head';
    head.append(avatar(profile));
    const text = document.createElement('div');
    const name = document.createElement('h2');
    name.textContent = '@' + profile.username;
    view.setAttribute('aria-label', profile.username + '’s profile');
    const bio = document.createElement('p');
    bio.className = 'pp-bio' + (profile.bio ? '' : ' pp-muted');
    bio.textContent = profile.bio || 'This student hasn’t written a bio yet.';
    text.append(name, bio);
    head.append(text);
    const title = document.createElement('h3');
    title.textContent = 'Published projects';
    view.append(head, title);

    const cards = (profile.projects || []).map(projectCard).filter(Boolean);
    if (cards.length) {
      const grid = document.createElement('div');
      grid.className = 'pp-projects';
      grid.append(...cards);
      grid.onclick = event => {
        const card = event.target.closest('[data-public-id]');
        if (card) openProject(card.dataset.publicId);
      };
      view.append(grid);
    } else {
      const empty = document.createElement('p');
      empty.className = 'pp-empty';
      empty.textContent = 'No published projects yet. Check back later!';
      view.append(empty);
    }

    const foot = document.createElement('div');
    foot.className = 'pp-foot';
    if (me.name && me.name.toLowerCase() === profile.username.toLowerCase()) {
      foot.innerHTML = '<span class="pp-muted">This is how others see you.</span><div class="pp-actions"><button type="button" class="pp-primary">Edit my profile</button></div>';
      foot.querySelector('button').onclick = () => { view.close(); openEditor(); };
    } else {
      foot.innerHTML = `<button type="button" class="pp-link">Report this profile</button>
        <div class="pp-report-choices" hidden><span>What’s the problem?</span>
          <button type="button" class="pp-pill" data-reason="picture">Picture</button>
          <button type="button" class="pp-pill" data-reason="bio">Bio</button>
          <button type="button" class="pp-pill" data-reason="other">Something else</button></div>`;
      const choices = foot.querySelector('.pp-report-choices');
      foot.querySelector('.pp-link').onclick = event => { event.currentTarget.hidden = true; choices.hidden = false; choices.querySelector('button').focus(); };
      choices.onclick = async event => {
        const button = event.target.closest('[data-reason]');
        if (!button) return;
        for (const other of choices.querySelectorAll('button')) other.disabled = true;
        try {
          await api('report', {username: profile.username, reason: button.dataset.reason});
          choices.textContent = 'Thanks for telling us.';
        } catch (err) {
          choices.textContent = friendly(err, 'We couldn’t send that. Please try again later.');
        }
      };
    }
    view.append(foot);
    settle(view);
  }

  async function openProfile(username) {
    const request = ++viewRequest;
    const load = async () => {
      showMessage('Loading profile…');
      try {
        const profile = await api('get', {username});
        if (request !== viewRequest) return;
        renderProfile(profile);
      } catch (err) {
        if (request !== viewRequest) return;
        const missing = /couldn.t find/i.test(err?.message || '');
        showMessage(missing ? 'We couldn’t find a profile with that username.' : friendly(err, 'Profiles are unavailable right now.'), missing ? null : load);
      }
    };
    open(view);
    view.setAttribute('aria-label', 'Profile');
    load();
  }

  function closeAll() {
    for (const dialog of document.querySelectorAll('dialog.pp-dialog[open]')) dialog.close();
  }

  function openProject(id) {
    closeAll();
    const projects = document.getElementById('projectsPage');
    if (projects?.open) projects.close();
    if (typeof openCommunity === 'function') openCommunity(id);
  }

  // ---- Search ---------------------------------------------------------------------------------
  const magnifier = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg>';

  function createSearch(onPick) {
    const id = 'pp' + ++counter;
    const form = document.createElement('form');
    form.className = 'pp-search';
    form.setAttribute('role', 'search');
    form.innerHTML = `${magnifier}<input type="search" id="${id}-q" placeholder="Find a user" maxlength="21" autocomplete="off" autocapitalize="none" spellcheck="false"
      aria-label="Search for a user by username" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="${id}-list">
      <ul class="pp-results" id="${id}-list" role="listbox" aria-label="Matching users" hidden></ul>`;
    const input = form.querySelector('input'), list = form.querySelector('ul');
    let items = [], active = -1, timer = 0, controller = null, request = 0;

    const clean = () => input.value.trim().replace(/^@/, '').replace(/[^A-Za-z0-9_]/g, '').slice(0, 20);
    function hide() {
      list.hidden = true;
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
      active = -1;
    }
    function note(text) {
      list.replaceChildren();
      const li = document.createElement('li');
      li.className = 'pp-note';
      li.setAttribute('role', 'presentation');
      li.textContent = text;
      list.append(li);
      list.hidden = false;
      input.setAttribute('aria-expanded', 'true');
      items = [];
    }
    function highlight(index) {
      const options = [...list.querySelectorAll('[role=option]')];
      options.forEach((option, i) => option.classList.toggle('active', i === index));
      active = index;
      if (options[index]) {
        input.setAttribute('aria-activedescendant', options[index].id);
        options[index].scrollIntoView({block: 'nearest'});
      } else input.removeAttribute('aria-activedescendant');
    }
    function show(people) {
      list.replaceChildren();
      items = people;
      people.forEach((person, i) => {
        const li = document.createElement('li');
        li.className = 'pp-option';
        li.id = `${id}-o${i}`;
        li.setAttribute('role', 'option');
        li.dataset.name = person.username;
        const text = document.createElement('span');
        text.textContent = '@' + person.username;
        if (person.bio) {
          const bio = document.createElement('small');
          bio.textContent = person.bio;
          text.append(bio);
        }
        li.append(avatar(person, 32), text);
        list.append(li);
      });
      list.hidden = false;
      input.setAttribute('aria-expanded', 'true');
      highlight(-1);
    }
    async function run() {
      const q = clean();
      const mine = ++request;
      controller?.abort();
      if (q.length < MIN_SEARCH) {
        if (q.length) note('Type at least 2 letters of a username.');
        else hide();
        return;
      }
      note('Searching…');
      controller = new AbortController();
      try {
        const signal = AbortSignal.any ? AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]) : controller.signal;
        const result = await api('search', {q}, signal);
        if (mine !== request) return;
        if (result.items.length) show(result.items);
        else note('No users found. Check the spelling, or ask your friend for their exact username.');
      } catch (err) {
        if (mine !== request) return;
        note(friendly(err, 'Search is unavailable right now. Please try again in a moment.'));
      }
    }
    function pick(name) {
      hide();
      input.value = '';
      onPick(name);
      openProfile(name);
    }
    input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(run, 250); });
    input.addEventListener('focus', () => { if (clean().length >= MIN_SEARCH && list.hidden) run(); });
    input.addEventListener('keydown', event => {
      const options = list.querySelectorAll('[role=option]');
      if (event.key === 'ArrowDown' && options.length) { event.preventDefault(); highlight((active + 1) % options.length); }
      else if (event.key === 'ArrowUp' && options.length) { event.preventDefault(); highlight((active - 1 + options.length) % options.length); }
      else if (event.key === 'Escape' && !list.hidden) { event.preventDefault(); event.stopPropagation(); hide(); }
    });
    form.addEventListener('submit', event => {
      event.preventDefault();
      const q = clean();
      if (active >= 0 && items[active]) return pick(items[active].username);
      if (items.length === 1) return pick(items[0].username);
      if (q.length >= 3) return pick(q);
      run();
    });
    list.addEventListener('pointerdown', event => event.preventDefault());   // keep focus in the box
    list.addEventListener('click', event => {
      const option = event.target.closest('[role=option]');
      if (option) pick(option.dataset.name);
    });
    document.addEventListener('pointerdown', event => { if (!form.contains(event.target)) hide(); }, true);
    return {form, input, reset() { input.value = ''; hide(); }};
  }

  // A full-screen style search for small screens, where the top bar has no room for a box.
  let narrow = null;
  function narrowSearch() {
    if (!narrow) {
      const dialog = makeDialog('ppSearchDialog', 'Find a user');
      dialog.classList.add('pp-search-dialog');
      restoreFocus(dialog);
      const search = createSearch(() => dialog.close());
      dialog.append(closeButton(dialog), search.form);
      dialog.addEventListener('close', () => search.reset());
      narrow = {dialog, search};
    }
    open(narrow.dialog);
    narrow.search.input.focus();
  }

  function ensureSearchBoxes() {
    for (const container of document.querySelectorAll('.account-actions')) {
      if (container.querySelector('.pp-search')) continue;
      const search = createSearch(() => {});
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'pp-search-open';
      button.setAttribute('aria-label', 'Find a user');
      button.title = 'Find a user';
      button.innerHTML = magnifier;
      button.onclick = narrowSearch;
      container.prepend(search.form, button);
    }
  }

  // ---- "Profile" tab in the account menu ------------------------------------------------------
  const tabIcon = '<svg aria-hidden="true" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="11" r="2.4"/><path d="M5.5 17c.8-2 2.2-3 3.5-3s2.7 1 3.5 3M15 9.5h3.5M15 13h3.5"/></svg>';
  function menuButton() {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'profile-edit';
    button.innerHTML = tabIcon + 'Profile';
    return button;
  }
  function ensureMenuTabs() {
    const template = document.getElementById('profileTemplate');
    const targets = [...document.querySelectorAll('.profile-menu')];
    if (template) targets.push(template.content);
    for (const menu of targets) {
      if (menu.querySelector('.profile-edit')) continue;
      const anchor = menu.querySelector('.my-projects');
      if (anchor) anchor.after(menuButton());
      else menu.querySelector('.settings-button')?.before(menuButton());
    }
  }
  document.addEventListener('click', event => {
    if (event.target.closest('.profile-edit')) openEditor();
  });

  // The account button shows your own picture once you have set one up.
  let lastLook = '';
  function paintMenuButtons() {
    const look = me.profile?.saved ? JSON.stringify([me.profile.avatar, me.profile.photo || '', window.neurolabCoach?.mine?.()]) : '';
    if (look === lastLook && (!look || document.querySelector('.profile-button.has-avatar'))) return;
    lastLook = look;
    for (const button of document.querySelectorAll('.profile-button')) {
      button.querySelector('.pp-avatar')?.remove();
      button.classList.toggle('has-avatar', Boolean(look));
      if (look) button.append(avatar({...me.profile, coach: window.neurolabCoach?.mine?.()}, 38));
    }
  }

  // ---- Edit my profile ----------------------------------------------------------------------------
  let editor = null;
  const draft = {avatar: 'coach', photo: '', saved: false};

  function shrinkPhoto(file) {
    return new Promise((resolve, reject) => {
      if (!/^image\//.test(file.type)) return reject(new Error('Please choose a picture file.'));
      if (file.size > 20 * 1024 * 1024) return reject(new Error('That picture is too big. Try a smaller one.'));
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 128;
        const ctx = canvas.getContext('2d');
        const side = Math.min(img.naturalWidth, img.naturalHeight);
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, 128, 128);
        ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, 128, 128);
        URL.revokeObjectURL(url);
        let quality = 0.85, data;
        do { data = canvas.toDataURL('image/jpeg', quality); quality -= 0.1; } while (data.length > 23000 && quality > 0.2);
        data.length > 23000 ? reject(new Error('That picture is too detailed. Try another one.')) : resolve(data);
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('We couldn’t open that picture. Try a JPG or PNG.')); };
      img.src = url;
    });
  }

  function buildEditor() {
    editor = makeDialog('ppEditor', 'Edit your profile');
    restoreFocus(editor);
    editor.innerHTML = `
      <button type="button" class="pp-close" aria-label="Close">×</button>
      <div class="pp-edit-top"><span class="pp-preview"></span><div><h2>Your profile</h2><p class="pp-muted" id="ppEditName"></p></div></div>
      <form class="pp-form" novalidate>
        <fieldset class="pp-field"><legend>Picture</legend>
          <div class="pp-row" role="radiogroup" aria-label="Picture">
            <button type="button" class="pp-pill" role="radio" data-avatar="coach">My coach</button>
            <button type="button" class="pp-pill" role="radio" data-avatar="photo">My photo</button>
            <button type="button" class="pp-pill" id="ppPickPhoto" hidden>Choose a photo…</button>
            <input type="file" id="ppFile" accept="image/*" hidden>
          </div>
          <p class="pp-hint" id="ppPictureHint"></p>
        </fieldset>
        <label class="pp-field"><span>Bio</span>
          <textarea id="ppBio" maxlength="${BIO_LIMIT}" rows="3" placeholder="What do you like to build?"></textarea>
          <p class="pp-hint"><span id="ppCount">0</span>/${BIO_LIMIT}. Leave out your real name, school, address, email and phone number.</p>
        </label>
        <label class="pp-check"><input type="checkbox" id="ppVisible" checked>
          <span>Let people find my profile when they search for my username<br><span class="pp-hint">Anyone can see your picture, bio and published projects. Turn this off to hide your profile.</span></span></label>
        <p class="pp-error" id="ppError" role="alert" hidden></p>
        <div class="pp-actions">
          <button type="button" id="ppViewMine">View my profile</button>
          <button type="button" id="ppCancel">Cancel</button>
          <button type="submit" class="pp-primary" id="ppSave">Save</button>
        </div>
      </form>`;
    const $e = selector => editor.querySelector(selector);
    $e('.pp-close').onclick = () => editor.close();
    $e('#ppCancel').onclick = () => editor.close();
    const bio = $e('#ppBio');
    bio.addEventListener('input', () => { $e('#ppCount').textContent = bio.value.length; });
    for (const pill of editor.querySelectorAll('[data-avatar]')) {
      pill.onclick = () => {
        if (pill.dataset.avatar === 'photo' && !draft.photo) return $e('#ppFile').click();
        draft.avatar = pill.dataset.avatar;
        paintEditor();
      };
    }
    $e('#ppPickPhoto').onclick = () => $e('#ppFile').click();
    $e('#ppFile').onchange = async event => {
      const file = event.target.files[0];
      event.target.value = '';
      if (!file) return;
      try {
        draft.photo = await shrinkPhoto(file);
        draft.avatar = 'photo';
        showError('');
      } catch (err) { showError(err.message); }
      paintEditor();
    };
    $e('#ppViewMine').onclick = () => { editor.close(); if (me.name) openProfile(me.name); };
    $e('form').addEventListener('submit', async event => {
      event.preventDefault();
      const save = $e('#ppSave');
      save.disabled = true;
      save.textContent = 'Saving…';
      showError('');
      try {
        const profile = await authed('save', {
          bio: bio.value, avatar: draft.avatar, photo: draft.avatar === 'photo' ? draft.photo : '',
          visible: $e('#ppVisible').checked
        });
        me.profile = profile;
        me.name = profile.username;
        lastLook = '';
        paintMenuButtons();
        editor.close();
        toast(profile.visible ? 'Profile saved.' : 'Profile saved. It’s hidden from search.');
      } catch (err) {
        showError(friendly(err, 'We couldn’t save that. Please check your connection and try again.'));
      } finally {
        save.disabled = false;
        save.textContent = 'Save';
      }
    });
  }

  function showError(text) {
    const line = editor.querySelector('#ppError');
    line.textContent = text;
    line.hidden = !text;
  }

  function paintEditor() {
    const $e = selector => editor.querySelector(selector);
    const preview = $e('.pp-preview');
    preview.replaceChildren(avatar({avatar: draft.avatar, photo: draft.photo, coach: window.neurolabCoach?.mine?.(), username: me.name}, 84));
    for (const pill of editor.querySelectorAll('[data-avatar]')) pill.setAttribute('aria-checked', String(pill.dataset.avatar === draft.avatar));
    $e('#ppPickPhoto').hidden = !(draft.avatar === 'photo' || draft.photo);
    $e('#ppPickPhoto').textContent = draft.photo ? 'Change photo…' : 'Choose a photo…';
    $e('#ppPictureHint').textContent = draft.avatar === 'photo'
      ? 'Your photo is shrunk to a small square. Pick one that’s okay for anyone to see.'
      : 'Your coach’s face. Click the character in the Training lab to change its look.';
  }

  async function openEditor() {
    if (!signedIn()) return;
    if (!editor) buildEditor();
    const $e = selector => editor.querySelector(selector);
    showError('');
    $e('#ppSave').disabled = true;
    $e('#ppEditName').textContent = me.name ? '@' + me.name : '';
    draft.avatar = me.profile?.avatar || 'coach';
    draft.photo = me.profile?.photo || '';
    $e('#ppBio').value = me.profile?.bio || '';
    $e('#ppCount').textContent = $e('#ppBio').value.length;
    $e('#ppVisible').checked = me.profile ? me.profile.visible !== false : true;
    paintEditor();
    open(editor);
    try {
      const profile = await authed('mine', {});
      me.profile = profile;
      me.name = profile.username;
      $e('#ppEditName').textContent = '@' + profile.username;
      draft.avatar = profile.avatar;
      draft.photo = profile.photo || '';
      $e('#ppBio').value = profile.bio || '';
      $e('#ppCount').textContent = $e('#ppBio').value.length;
      $e('#ppVisible').checked = profile.visible !== false;
      paintEditor();
      $e('#ppSave').disabled = false;
    } catch (err) {
      showError(friendly(err, 'We couldn’t load your profile. Close this and try again.'));
    }
  }

  // ---- Keep everything in step with the page ----------------------------------------------------------
  async function learnWhoIAm(user) {
    try {
      const profile = await authed('mine', {});
      if (signedIn() !== user) return;
      me.profile = profile;
      me.name = profile.username;
      lastLook = '';
      paintMenuButtons();
    } catch { /* The profile tab still works; it will try again when opened. */ }
  }

  setInterval(() => {
    ensureSearchBoxes();
    ensureMenuTabs();
    const user = signedIn();
    if (user !== me.user) {
      me.user = user;
      me.name = '';
      me.profile = null;
      lastLook = 'x';
      paintMenuButtons();
      if (user) learnWhoIAm(user);
    } else paintMenuButtons();
  }, 600);
  ensureSearchBoxes();
  ensureMenuTabs();

  // Clicking a creator's name on a community project opens their profile.
  document.addEventListener('click', event => {
    const creator = event.target.closest('#communityGrid .creator');
    const match = creator && /^@([A-Za-z0-9_]{3,20})$/.exec(creator.textContent.trim());
    if (!match) return;
    event.preventDefault();
    event.stopPropagation();
    openProfile(match[1]);
  }, true);

  window.neurolabProfiles = {open: openProfile, edit: openEditor};
})();