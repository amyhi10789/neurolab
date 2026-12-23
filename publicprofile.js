/* Public profiles for NeuroLab.
   - A search bar in the top right corner of every page: anyone can look up a username or a published project's title, signed in or not.
   - A public profile page: picture, bio and published projects.
   - A "Profile" tab at the top of the account menu to edit your own.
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
.pp-search input { width: 208px; height: 38px; padding: 0 12px 0 33px; border: 1.5px solid var(--line, #e2dcef); border-radius: 999px;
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
.pp-crop { width: min(340px, 94vw) }
.pp-crop-box { position: relative; width: 260px; height: 260px; margin: 14px auto 0; overflow: hidden; border-radius: 16px; background: #2b2733; touch-action: none; cursor: grab; user-select: none }
.pp-crop-box:active { cursor: grabbing }
.pp-crop-box:focus-visible { outline: 3px solid #bda4ee; outline-offset: 2px }
.pp-crop-box img { position: absolute; left: 0; top: 0; max-width: none; transform-origin: 0 0; pointer-events: none; -webkit-user-drag: none }
.pp-crop-ring { position: absolute; inset: 0; border-radius: 50%; box-shadow: 0 0 0 200px #2b273399, inset 0 0 0 2px #fff; pointer-events: none }
.pp-crop-zoom { display: flex; gap: 10px; align-items: center; margin-top: 14px; font-size: 13px; font-weight: 800 }
.pp-crop-zoom input { flex: 1; accent-color: var(--violet, #7250ae) }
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

dialog.pp-page { position: fixed; inset: 0; width: 100%; height: 100%; max-width: none; max-height: none; margin: 0; padding: 0; border: 0;
  border-radius: 0; background: var(--paper, #fffdfa); color: var(--ink, #2b2733); overflow: auto }
dialog.pp-page:not([open]) { display: none }
dialog.pp-page:focus { outline: none }
.pp-bar { position: sticky; top: 0; z-index: 5; display: flex; align-items: center; gap: 14px; padding: 12px 22px;
  background: var(--paper, #fffdfa); border-bottom: 1px solid var(--line, #e2dcef) }
.pp-bar .account-actions { margin-left: auto }
.pp-back { display: inline-flex; gap: 7px; align-items: center; padding: 9px 14px; border-radius: 999px; background: var(--mist, #f1ecff);
  color: var(--violet, #7250ae); font-size: 14px; font-weight: 850 }
.pp-back svg { width: 17px; height: 17px; stroke: currentColor; fill: none; stroke-width: 2.4; stroke-linecap: round; stroke-linejoin: round }
.pp-back:hover { background: #e7dcff }
.pp-back:focus-visible { outline: 3px solid #bda4ee; outline-offset: 2px }
.pp-brand { display: inline-flex; gap: 8px; align-items: center; font-size: 18px; font-weight: 900 }
.pp-brand img { width: 28px; height: 28px }
.pp-main { max-width: 900px; margin: 0 auto; padding: 38px 24px 70px }
.pp-main:focus { outline: none }
.pp-hero { display: flex; gap: 30px; align-items: center }
.pp-hero .pp-avatar { --s: 148px; border: 4px solid #fff; box-shadow: 0 0 0 3px #d9cdf3 }
.pp-name { margin: 0; font-size: 34px; line-height: 1.15; overflow-wrap: anywhere }
.pp-hero .pp-bio { margin: 10px 0 0; font-size: 17px; line-height: 1.5 }
.pp-edit-own { margin-top: 16px; padding: 10px 18px; border-radius: 12px; background: var(--violet, #7250ae); color: #fff; font-size: 14px; font-weight: 850 }
.pp-section-title { margin: 44px 0 16px; padding-top: 24px; border-top: 1px solid var(--line, #e2dcef); font-size: 20px }
.pp-main .pp-projects { grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 16px }
.pp-main .pp-art svg { max-height: 104px }
.pp-main .pp-card strong { font-size: 15px }
.pp-main .pp-empty { padding: 44px 16px; font-size: 16px }
.pp-main .pp-foot { margin-top: 40px }
.pp-section { padding: 8px 10px 4px; color: var(--muted, #7d7490); font-size: 11px; font-weight: 900; letter-spacing: .06em; text-transform: uppercase }
.pp-tile { display: grid; place-items: center; width: 32px; height: 32px; border-radius: 9px; overflow: hidden; flex: none }
.pp-tile svg { width: 120%; height: auto; fill: none }
.pp-option > span:last-child { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap }
@media (max-width: 640px) {
  .pp-bar { padding: 10px 14px } .pp-brand { display: none }
  .pp-main { padding: 26px 16px 56px }
  .pp-hero { flex-direction: column; text-align: center }
  .pp-hero .pp-avatar { --s: 124px } .pp-name { font-size: 28px }
}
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
      if (opener?.isConnected && !document.querySelector('dialog.pp-dialog[open], dialog.pp-page[open]')) opener.focus({preventScroll: true});
    });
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

  // ---- Public profile page: a full window in this tab, with its own place in the Back button ----------
  const view = document.createElement('dialog');
  view.id = 'ppView';
  view.className = 'pp-page';
  view.setAttribute('aria-label', 'Profile');
  view.innerHTML = `<header class="pp-bar">
      <button type="button" class="pp-back"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12H4m7-7-7 7 7 7"/></svg>Back</button>
      <span class="pp-brand"><img src="brain.svg" alt="">NeuroLab</span>
      <div class="account-actions"></div>
    </header>
    <main class="pp-main" tabindex="-1"></main>`;
  document.body.append(view);
  const main = view.querySelector('.pp-main');
  restoreFocus(view);
  let viewRequest = 0, shown = '';
  const me = {user: null, name: '', profile: null};

  // A profile has its own address: https://your-site/username. Back leaves the page the way the browser's Back button does.
  const BASE = location.pathname.replace(/[^/]*$/, '');
  const profilePath = name => BASE + encodeURIComponent(name);
  let closing = false;
  function closeProfile() {
    if (history.state?.ppDirect) {          // the page was opened straight from a /username link, so there is nothing to go back to
      history.replaceState({}, '', BASE);
      view.close();
    } else if (history.state?.ppProfile) {
      closing = true;                       // the step back below must close the page, whatever entry it lands on
      setTimeout(() => { closing = false; }, 1000);
      history.back();
    } else view.close();
  }
  view.addEventListener('close', () => {
    if (location.pathname !== BASE && !history.state?.ppProfile) history.replaceState(history.state, '', BASE + location.hash);
  });
  view.querySelector('.pp-back').onclick = closeProfile;
  view.addEventListener('cancel', event => { event.preventDefault(); closeProfile(); });
  window.addEventListener('popstate', () => {
    const name = history.state?.ppProfile;
    if (closing) { closing = false; view.close(); return; }
    if (name) { if (!view.open || shown.toLowerCase() !== name.toLowerCase()) openProfile(name, true); }
    else if (view.open) view.close();
  });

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

  function settleView() {
    if (!view.open) return;
    const active = document.activeElement;
    if (active === view || !view.contains(active)) view.querySelector('.pp-back').focus({preventScroll: true});
  }

  function showMessage(text, retry) {
    main.replaceChildren();
    const p = document.createElement('p');
    p.className = 'pp-empty';
    p.textContent = text;
    main.append(p);
    if (retry) {
      const row = document.createElement('div');
      row.className = 'pp-actions';
      row.innerHTML = '<button type="button" class="pp-primary">Try again</button>';
      row.firstChild.onclick = retry;
      main.append(row);
    }
    settleView();
  }

  function renderProfile(profile) {
    main.replaceChildren();
    const own = me.name && me.name.toLowerCase() === profile.username.toLowerCase();
    const hero = document.createElement('section');
    hero.className = 'pp-hero';
    hero.append(avatar(profile));
    const text = document.createElement('div');
    const name = document.createElement('h1');
    name.className = 'pp-name';
    name.textContent = '@' + profile.username;
    view.setAttribute('aria-label', profile.username + '’s profile');
    const bio = document.createElement('p');
    bio.className = 'pp-bio' + (profile.bio ? '' : ' pp-muted');
    bio.textContent = profile.bio || 'This student hasn’t written a bio yet.';
    text.append(name, bio);
    if (own) {
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'pp-edit-own';
      edit.textContent = 'Edit my profile';
      edit.onclick = openEditor;
      text.append(edit);
    }
    hero.append(text);

    const cards = (profile.projects || []).map(projectCard).filter(Boolean);
    const heading = document.createElement('h2');
    heading.className = 'pp-section-title';
    heading.textContent = cards.length ? `Published projects (${cards.length})` : 'Published projects';
    main.append(hero, heading);
    if (cards.length) {
      const grid = document.createElement('div');
      grid.className = 'pp-projects';
      grid.append(...cards);
      grid.onclick = event => {
        const card = event.target.closest('[data-public-id]');
        if (card) openProject(card.dataset.publicId);
      };
      main.append(grid);
    } else {
      const empty = document.createElement('p');
      empty.className = 'pp-empty';
      empty.textContent = 'No published projects yet. Check back later!';
      main.append(empty);
    }

    const foot = document.createElement('div');
    foot.className = 'pp-foot';
    if (own) {
      foot.innerHTML = '<span class="pp-muted">This is how other people see your profile.</span>';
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
    main.append(foot);
    settleView();
  }

  async function openProfile(username, fromHistory = false) {
    const request = ++viewRequest;
    shown = username;
    if (!fromHistory) {
      // One history entry per visit, so Back returns to where you were. Searching again from here replaces it.
      const state = {...(history.state || {}), ppProfile: username};
      if (view.open && history.state?.ppProfile) history.replaceState(state, '', profilePath(username));
      else history.pushState(state, '', profilePath(username));
    }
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
    view.setAttribute('aria-label', 'Profile');
    open(view);
    view.scrollTop = 0;
    load();
  }

  function closeAll() {
    for (const dialog of document.querySelectorAll('dialog.pp-dialog[open], dialog.pp-page[open]')) dialog.close();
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
    form.innerHTML = `${magnifier}<input type="search" id="${id}-q" placeholder="Find users or projects" maxlength="40" autocomplete="off" autocapitalize="none" spellcheck="false"
      aria-label="Search for a user by username, or for a published project by title" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="${id}-list">
      <ul class="pp-results" id="${id}-list" role="listbox" aria-label="Matching users and projects" hidden></ul>`;
    const input = form.querySelector('input'), list = form.querySelector('ul');
    let entries = [], active = -1, timer = 0, controller = null, request = 0;

    const query = () => input.value.replace(/\s+/g, ' ').trim().replace(/^@/, '').slice(0, 40);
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
      entries = [];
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
    function heading(text) {
      const li = document.createElement('li');
      li.className = 'pp-section';
      li.setAttribute('role', 'presentation');
      li.textContent = text;
      list.append(li);
    }
    function projectTile(item) {
      const tile = document.createElement('span');
      tile.className = 'pp-tile';
      const task = typeof tasks !== 'undefined' ? tasks[item.task] : null;
      if (task) {
        tile.style.background = task.color;
        tile.innerHTML = `<svg viewBox="0 0 170 120" aria-hidden="true">${typeof taskArt !== 'undefined' ? taskArt[item.task] || '' : ''}</svg>`;
      }
      return tile;
    }
    function show(people, projects) {
      list.replaceChildren();
      entries = [];
      const add = (entry, children, label) => {
        const li = document.createElement('li');
        li.className = 'pp-option';
        li.id = `${id}-o${entries.length}`;
        li.setAttribute('role', 'option');
        li.setAttribute('aria-label', label);
        li.dataset.index = entries.length;
        li.append(...children);
        list.append(li);
        entries.push(entry);
      };
      if (people.length) {
        heading('People');
        for (const person of people) {
          const text = document.createElement('span');
          text.textContent = '@' + person.username;
          if (person.bio) {
            const bio = document.createElement('small');
            bio.textContent = person.bio;
            text.append(bio);
          }
          add({kind: 'person', username: person.username}, [avatar(person, 32), text], 'User ' + person.username);
        }
      }
      if (projects.length) {
        heading('Projects');
        for (const item of projects) {
          if (!/^[a-f0-9]{64}$/.test(item.id)) continue;
          const text = document.createElement('span');
          text.textContent = item.title;
          const by = document.createElement('small');
          by.textContent = (item.username ? 'by @' + item.username + ' · ' : '') + (Number(item.count) || 0) + ' blocks';
          text.append(by);
          add({kind: 'project', id: item.id}, [projectTile(item), text], 'Project ' + item.title);
        }
      }
      list.hidden = false;
      input.setAttribute('aria-expanded', 'true');
      highlight(-1);
    }
    async function run() {
      const q = query();
      const mine = ++request;
      controller?.abort();
      if (q.length < MIN_SEARCH) {
        if (q.length) note('Type at least 2 letters to search.');
        else hide();
        return;
      }
      note('Searching…');
      controller = new AbortController();
      try {
        const signal = AbortSignal.any ? AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]) : controller.signal;
        const result = await api('search', {q}, signal);
        if (mine !== request) return;
        if (result.items.length || result.projects?.length) show(result.items, result.projects || []);
        else note('Nothing found. Check the spelling, or try fewer letters.');
      } catch (err) {
        if (mine !== request) return;
        note(friendly(err, 'Search is unavailable right now. Please try again in a moment.'));
      }
    }
    function pick(entry) {
      hide();
      input.value = '';
      onPick();
      if (entry.kind === 'project') openProject(entry.id);
      else openProfile(entry.username);
    }
    input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(run, 250); });
    input.addEventListener('focus', () => { if (query().length >= MIN_SEARCH && list.hidden) run(); });
    input.addEventListener('keydown', event => {
      const options = list.querySelectorAll('[role=option]');
      if (event.key === 'ArrowDown' && options.length) { event.preventDefault(); highlight((active + 1) % options.length); }
      else if (event.key === 'ArrowUp' && options.length) { event.preventDefault(); highlight((active - 1 + options.length) % options.length); }
      else if (event.key === 'Escape' && !list.hidden) { event.preventDefault(); event.stopPropagation(); hide(); }
    });
    form.addEventListener('submit', event => {
      event.preventDefault();
      const q = query();
      if (active >= 0 && entries[active]) return pick(entries[active]);
      if (entries.length === 1) return pick(entries[0]);
      const exact = entries.find(entry => entry.kind === 'person' && entry.username.toLowerCase() === q.toLowerCase());
      if (exact) return pick(exact);
      if (/^[A-Za-z0-9_]{3,20}$/.test(q) && !entries.length) return pick({kind: 'person', username: q});
      run();
    });
    list.addEventListener('pointerdown', event => event.preventDefault());   // keep focus in the box
    list.addEventListener('click', event => {
      const option = event.target.closest('[role=option]');
      if (option && entries[option.dataset.index]) pick(entries[option.dataset.index]);
    });
    document.addEventListener('pointerdown', event => { if (!form.contains(event.target)) hide(); }, true);
    return {form, input, reset() { input.value = ''; hide(); }};
  }

  // A full-screen style search for small screens, where the top bar has no room for a box.
  let narrow = null;
  function narrowSearch() {
    if (!narrow) {
      const dialog = makeDialog('ppSearchDialog', 'Find users or projects');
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
      button.setAttribute('aria-label', 'Find users or projects');
      button.title = 'Find users or projects';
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
      const anchor = menu.querySelector('.my-projects') || menu.querySelector('.settings-button');
      anchor?.before(menuButton());                   // Profile goes on top, above My projects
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

  function loadPhoto(file) {
    return new Promise((resolve, reject) => {
      if (!/^image\//.test(file.type)) return reject(new Error('Please choose a picture file.'));
      if (file.size > 20 * 1024 * 1024) return reject(new Error('That picture is too big. Try a smaller one.'));
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => resolve({img, url});
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('We couldn’t open that picture. Try a JPG or PNG.')); };
      img.src = url;
    });
  }

  // Draws the chosen square of the picture into a small JPEG that fits in a profile.
  function encodePhoto(img, sx, sy, side) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 128;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, 128, 128);
    ctx.drawImage(img, sx, sy, side, side, 0, 0, 128, 128);
    let quality = 0.85, data;
    do { data = canvas.toDataURL('image/jpeg', quality); quality -= 0.1; } while (data.length > 23000 && quality > 0.2);
    if (data.length > 23000) throw new Error('That picture is too detailed. Try another one.');
    return data;
  }

  // Lets the student drag and zoom the picture to choose which part is shown. Resolves to a data URL, or null if cancelled.
  function cropPhoto(img) {
    return new Promise(resolve => {
      const V = 260, w = img.naturalWidth, h = img.naturalHeight;
      const base = V / Math.min(w, h);                // zoom 1 = the picture just covers the square
      let zoom = 1, x = (V - w * base) / 2, y = (V - h * base) / 2, done = false;
      const dialog = makeDialog('ppCrop', 'Choose which part of your picture is shown');
      dialog.classList.add('pp-crop');
      dialog.innerHTML = `<h2>Crop your picture</h2>
        <p class="pp-muted" style="margin:4px 0 0;font-size:13px">Drag the picture. The circle is what people see.</p>
        <div class="pp-crop-box" tabindex="0" role="group" aria-label="Picture crop. Drag, or use the arrow keys, to move it. Plus and minus zoom."><img alt=""><span class="pp-crop-ring"></span></div>
        <label class="pp-crop-zoom">Zoom <input type="range" min="1" max="4" step="0.01" value="1" aria-label="Zoom"></label>
        <p class="pp-error" role="alert" hidden></p>
        <div class="pp-actions"><button type="button" class="pp-secondary" data-act="cancel">Cancel</button>
          <button type="button" class="pp-primary" data-act="use">Use this crop</button></div>`;
      const box = dialog.querySelector('.pp-crop-box'), pic = box.querySelector('img'), range = dialog.querySelector('input'), err = dialog.querySelector('.pp-error');
      pic.src = img.src;
      const place = () => {
        const scale = base * zoom;
        x = Math.min(0, Math.max(V - w * scale, x));
        y = Math.min(0, Math.max(V - h * scale, y));
        pic.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
      };
      const setZoom = next => {                       // zoom around the middle of the square
        next = Math.min(4, Math.max(1, next));
        const ratio = next / zoom, cx = V / 2, cy = V / 2;
        x = cx - (cx - x) * ratio; y = cy - (cy - y) * ratio;
        zoom = next; range.value = next; place();
      };
      pic.style.width = w + 'px'; pic.style.height = h + 'px';
      place();
      let drag = null;
      box.addEventListener('pointerdown', event => { drag = {id: event.pointerId, px: event.clientX, py: event.clientY, x, y}; box.setPointerCapture(event.pointerId); });
      box.addEventListener('pointermove', event => {
        if (!drag || drag.id !== event.pointerId) return;
        x = drag.x + event.clientX - drag.px; y = drag.y + event.clientY - drag.py; place();
      });
      const stop = event => { if (drag?.id === event.pointerId) drag = null; };
      box.addEventListener('pointerup', stop); box.addEventListener('pointercancel', stop);
      box.addEventListener('wheel', event => { event.preventDefault(); setZoom(zoom * (event.deltaY < 0 ? 1.08 : 1 / 1.08)); }, {passive: false});
      box.addEventListener('keydown', event => {
        const step = {ArrowLeft: [12, 0], ArrowRight: [-12, 0], ArrowUp: [0, 12], ArrowDown: [0, -12]}[event.key];
        if (step) { event.preventDefault(); x += step[0]; y += step[1]; place(); }
        else if (event.key === '+' || event.key === '=') { event.preventDefault(); setZoom(zoom + 0.15); }
        else if (event.key === '-') { event.preventDefault(); setZoom(zoom - 0.15); }
      });
      range.addEventListener('input', () => setZoom(Number(range.value)));
      const finish = value => {
        if (done) return;
        done = true;
        dialog.close();
        dialog.remove();
        resolve(value);
      };
      dialog.addEventListener('close', () => finish(null));
      dialog.querySelector('[data-act="cancel"]').onclick = () => finish(null);
      dialog.querySelector('[data-act="use"]').onclick = () => {
        const scale = base * zoom;
        try { finish(encodePhoto(img, -x / scale, -y / scale, V / scale)); }
        catch (e) { err.textContent = e.message; err.hidden = false; }
      };
      dialog.showModal();
      box.focus();
    });
  }

  // Returns a cropped photo, or null when the student cancels.
  async function choosePhoto(file) {
    const {img, url} = await loadPhoto(file);
    try { return await cropPhoto(img); } finally { URL.revokeObjectURL(url); }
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
        </fieldset>
        <label class="pp-field"><span>Bio</span>
          <textarea id="ppBio" maxlength="${BIO_LIMIT}" rows="3" placeholder="What do you like to build?"></textarea>
          <p class="pp-hint"><span id="ppCount">0</span>/${BIO_LIMIT}. Leave out your real name, school, address, email and phone number.</p>
        </label>
        <label class="pp-check"><input type="checkbox" id="ppVisible" checked>
          <span>Let people find my profile when they search for my username</span></label>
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
        const photo = await choosePhoto(file);
        if (photo) { draft.photo = photo; draft.avatar = 'photo'; }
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

  // A reload keeps the browser's history entry, so a profile that was open comes back.
  // A link to /username (or ?u=username, which the 404 page sends) opens that profile. A reload keeps the history entry too.
  setTimeout(() => {
    if (view.open) return;
    if (history.state?.ppProfile) return openProfile(history.state.ppProfile, true);
    const rest = location.pathname.startsWith(BASE) ? location.pathname.slice(BASE.length) : '';
    const wanted = new URLSearchParams(location.search).get('u') || decodeURIComponent(rest);
    if (/^[A-Za-z0-9_]{3,20}$/.test(wanted)) {
      history.replaceState({ppProfile: wanted, ppDirect: true}, '', profilePath(wanted) + location.hash);
      openProfile(wanted, true);
    }
  }, 900);

  window.neurolabProfiles = {open: openProfile, edit: openEditor};
})();