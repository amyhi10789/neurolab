/* Customize the coach: click the character to change its hairstyle, hair color, shirt, pants and shoes.
   Works on the .mascot drawing in index.html and adds its own styles and dialog.
   Signed-in students keep their coach on their account (as a hidden entry next to their projects, so no new
   Firestore rules are needed). Guests keep it in this browser only. */
(function () {
  const mascot = document.querySelector('.mascot');
  if (!mascot) return;
  const NS = 'http://www.w3.org/2000/svg';

  // ---- What can be changed -----------------------------------------------------
  // Each color part is found by its original color in the drawing. Names are for screen readers and tooltips.
  const PARTS = [
    {key: 'hair', label: 'Hair color', original: '#453947', find: 'path[fill="#453947"]', colors: [
      ['#453947', 'Original (dark plum)'], ['#1f1b24', 'Black'], ['#7a4b2a', 'Brown'], ['#c9a24a', 'Blonde'], ['#c8562d', 'Ginger'],
      ['#f08cc0', 'Pink'], ['#4a90e2', 'Blue'], ['#8a5cd6', 'Purple'], ['#3fae7a', 'Green'], ['#cfcbd6', 'Silver']]},
    {key: 'shirt', label: 'Shirt', original: '#fffdfa', find: 'path[fill="#fffdfa"]', colors: [
      ['#fffdfa', 'White'], ['#e85d6f', 'Red'], ['#f2994a', 'Orange'], ['#f2c94c', 'Yellow'], ['#4cb782', 'Green'],
      ['#2fb5b0', 'Teal'], ['#4a90e2', 'Blue'], ['#8a5cd6', 'Purple'], ['#f08cc0', 'Pink'], ['#2b2733', 'Black']]},
    {key: 'pants', label: 'Pants', original: '#455487', find: 'path[fill="#455487"]', colors: [
      ['#455487', 'Jeans'], ['#2b2733', 'Black'], ['#b79b6c', 'Khaki'], ['#4a7c59', 'Green'], ['#c0495a', 'Red'],
      ['#7b5cc4', 'Purple'], ['#8fb4e8', 'Light blue'], ['#e8e3dc', 'Cream'], ['#f2994a', 'Orange'], ['#6b6475', 'Gray']]},
    {key: 'shoes', label: 'Shoes', original: '#565363', find: 'path[fill="#565363"]', colors: [
      ['#565363', 'Gray'], ['#fffdfa', 'White'], ['#2b2733', 'Black'], ['#e85d6f', 'Red'], ['#4a90e2', 'Blue'],
      ['#f2c94c', 'Yellow'], ['#4cb782', 'Green'], ['#f08cc0', 'Pink'], ['#8a5cd6', 'Purple'], ['#f2994a', 'Orange']]}
  ];

  // Hairstyles. "front" is the hair drawn over the head; "back" is drawn behind the body (long hair, tails);
  // "extra" sits on top (a bun, hair ties). Everything marked data-buddy-part="hair" takes the hair color.
  const HAIR = 'data-buddy-part="hair"';
  const CAP = 'M15 27Q9 6 37 3Q65 6 59 27L55 24Q55 13 49 12Q42 19 29 17Q21 19 20 26Z';
  const TIE = 'style="fill:#ef8e80;stroke:none"';
  const STYLES = [
    {key: 'short', label: 'Short', front: null, back: '', extra: ''},
    {key: 'long', label: 'Long', front: CAP, extra: '',
      back: `<path ${HAIR} d="M15 27Q9 6 37 3Q65 6 59 27Q62 42 60 58Q58 64 52 62L22 62Q16 64 14 58Q12 42 15 27Z"/>`},
    {key: 'bob', label: 'Bob', front: CAP, extra: '',
      back: `<path ${HAIR} d="M15 27Q9 6 37 3Q65 6 59 27Q63 38 58 46Q50 51 37 49Q24 51 16 46Q11 38 15 27Z"/>`},
    {key: 'pigtails', label: 'Pigtails', front: CAP,
      back: `<path ${HAIR} d="M17 20Q3 22 4 38Q5 52 12 52Q16 50 14 38Q15 30 20 26Z"/>
             <path ${HAIR} d="M57 20Q71 22 70 38Q69 52 62 52Q58 50 60 38Q59 30 54 26Z"/>`,
      extra: `<circle ${TIE} cx="16" cy="22" r="3.2"/><circle ${TIE} cx="58" cy="22" r="3.2"/>`},
    {key: 'ponytail', label: 'Ponytail', front: CAP,
      back: `<path ${HAIR} d="M21 14Q2 10 3 32Q3 50 11 56Q10 44 14 36Q19 28 23 22Z"/>`,
      extra: `<circle ${TIE} cx="18" cy="16" r="3.2"/>`},
    {key: 'bun', label: 'Bun', front: CAP, back: '',
      extra: `<circle ${HAIR} cx="37" cy="3" r="8"/><path d="M30 8Q37 12 44 8" style="fill:none;stroke:#ef8e80;stroke-width:2.4"/>`},
    {key: 'buns', label: 'Space buns', front: CAP, back: '',
      extra: `<circle ${HAIR} cx="19" cy="8" r="7"/><circle ${HAIR} cx="55" cy="8" r="7"/><circle ${TIE} cx="23" cy="14" r="2.6"/><circle ${TIE} cx="51" cy="14" r="2.6"/>`},
    {key: 'curly', label: 'Curly', front: CAP, extra: '',
      back: `<path ${HAIR} d="M13 34Q2 26 10 16Q8 4 22 7Q30 -3 38 3Q46 -3 52 7Q66 4 64 16Q72 26 61 34Z"/>`},
    {key: 'spiky', label: 'Spiky', extra: '',
      front: 'M15 27L9 15L20 17L20 3L30 12L37 -2L44 12L54 3L54 17L65 15L59 27L55 24Q55 13 49 12Q42 19 29 17Q21 19 20 26Z',
      back: ''}
  ];

  // Mark the drawing's parts so they can be recolored (and found again in the preview copy).
  for (const part of PARTS) {
    for (const piece of mascot.querySelectorAll(part.find)) piece.dataset.buddyPart = part.key;
  }
  const front = mascot.querySelector('.buddy-head [data-buddy-part="hair"]');
  const parts = PARTS.filter(part => mascot.querySelector(`[data-buddy-part="${part.key}"]`));
  if (!parts.length || !front || !mascot.querySelector('.buddy')) return;
  front.dataset.bcFront = '';
  STYLES[0].front = front.getAttribute('d');           // the original short hair

  // ---- The current choice, and where it is kept ------------------------------------
  const HEX = /^#[0-9a-f]{6}$/i;
  const DEFAULT = {style: 'short', ...Object.fromEntries(parts.map(part => [part.key, part.original]))};
  const choice = {...DEFAULT};

  function clean(saved) {                                // never trust stored data
    const result = {};
    if (!saved || typeof saved !== 'object') return result;
    if (STYLES.some(style => style.key === saved.style)) result.style = saved.style;
    for (const part of parts) if (typeof saved[part.key] === 'string' && HEX.test(saved[part.key])) result[part.key] = saved[part.key].toLowerCase();
    return result;
  }

  const STORE = 'neurolab.buddy';
  function loadLocal() {
    try { Object.assign(choice, clean(JSON.parse(localStorage.getItem(STORE) || '{}'))); }
    catch { /* Storage can be blocked; the choices then last until the page closes. */ }
  }
  function saveLocal() {
    try { localStorage.setItem(STORE, JSON.stringify(choice)); } catch { /* optional */ }
  }
  loadLocal();

  function isDefault() {
    return Object.keys(DEFAULT).every(key => choice[key] === DEFAULT[key]);
  }

  // Signed-in students: one hidden entry beside their projects ("coach-style"). The projects list ignores it
  // because it has no task, and the existing Firestore rules already let students write their own entries.
  const COACH_ID = 'coach-style';
  const signedIn = () => { try { return typeof account !== 'undefined' && account ? account : null; } catch { return null; } };

  async function readAccount(user) {
    const url = 'https://firestore.googleapis.com/v1/projects/' + encodeURIComponent(firebaseConfig.projectId) +
      '/databases/(default)/documents/users/' + encodeURIComponent(user.uid) + '/projects/' + COACH_ID;
    const response = await fetch(url, {
      headers: {Authorization: 'Bearer ' + await user.getIdToken()},
      cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(15000)
    });
    if (response.status === 404) return null;            // nothing saved yet
    if (!response.ok) throw new Error('Could not read the saved coach.');
    const doc = await response.json();
    return clean(JSON.parse(doc.fields.project.stringValue).coach);
  }

  let knownUser = null, saveTimer = null;
  async function adoptAccount(user) {
    try {
      const saved = await readAccount(user);
      if (signedIn() !== user) return;                   // logged out or switched while loading
      if (saved) {
        Object.assign(choice, DEFAULT, saved);
        paint();
        sync();
      } else if (!isDefault()) {
        flush();                                         // first time: keep the look this device already had
      }
    } catch { /* Keep what's showing. Nothing is written until the student changes something. */ }
  }
  setInterval(() => {                                    // notice when someone signs in
    const user = signedIn();
    if (user === knownUser) return;
    knownUser = user;
    if (user) adoptAccount(user);
    else setStatus('');
  }, 500);

  function setStatus(text) {
    const line = dialog?.querySelector('.bc-status');
    if (line) line.textContent = text;
  }

  function changed() {
    paint();
    sync();
    if (signedIn()) {
      setStatus('Saving…');
      clearTimeout(saveTimer);
      saveTimer = setTimeout(flush, 500);
    } else {
      saveLocal();
      setStatus('Saved on this device. Log in to keep your coach on your account.');
    }
  }

  function flush() {
    clearTimeout(saveTimer);
    if (!signedIn() || typeof writeProject !== 'function') return;
    writeProject('save', {id: COACH_ID, title: 'Coach', coach: {...choice}, updated: Date.now()})
      .then(() => setStatus('Saved to your account.'))
      .catch(() => { saveLocal(); setStatus('Couldn’t reach your account, so this is saved on this device only.'); });
  }

  // ---- Drawing -----------------------------------------------------------------------
  function layers(svg) {
    let back = svg.querySelector('.bc-hair-back');
    if (!back) {
      back = document.createElementNS(NS, 'g');
      back.setAttribute('class', 'bc-hair-back');
      svg.querySelector('.buddy').prepend(back);
    }
    let extra = svg.querySelector('.bc-hair-extra');
    if (!extra) {
      extra = document.createElementNS(NS, 'g');
      extra.setAttribute('class', 'bc-hair-extra');
      svg.querySelector('[data-bc-front]').after(extra);
    }
    return {back, extra};
  }

  function paintInto(svg, look) {
    const style = STYLES.find(item => item.key === look.style) || STYLES[0];
    if (!svg.querySelector('[data-bc-front]')) return;
    const {back, extra} = layers(svg);
    svg.querySelector('[data-bc-front]').setAttribute('d', style.front);
    back.innerHTML = style.back;
    extra.innerHTML = style.extra;
    for (const part of parts) {
      for (const piece of svg.querySelectorAll(`[data-buddy-part="${part.key}"]`)) piece.setAttribute('fill', look[part.key]);
    }
  }

  function paint() {
    // Faces drawn for other people's profiles keep their own look.
    for (const svg of document.querySelectorAll('.mascot:not([data-coach-fixed])')) paintInto(svg, choice);
  }

  // Used by public profiles: a round-ready picture of anyone's coach, or the current student's own.
  window.neurolabCoach = {
    mine: () => ({...choice}),
    face(look) {
      const svg = mascot.cloneNode(true);
      svg.querySelector('.bc-edit')?.remove();
      svg.querySelector('title')?.remove();
      svg.querySelector('.shadow')?.remove();
      for (const attribute of ['role', 'tabindex', 'aria-label', 'aria-haspopup']) svg.removeAttribute(attribute);
      svg.setAttribute('class', 'mascot pp-face');
      svg.setAttribute('aria-hidden', 'true');
      svg.setAttribute('viewBox', '1 -8 72 72');
      svg.removeAttribute('width');
      svg.removeAttribute('height');
      svg.dataset.coachFixed = '';
      paintInto(svg, {...DEFAULT, ...clean(look)});
      return svg;
    }
  };

  // ---- Styles ------------------------------------------------------------------------
  const css = document.createElement('style');
  css.textContent = `
.mascot { overflow: visible }
.mascot[role="button"] { cursor: pointer; transition: transform .15s }
.mascot[role="button"]:hover { transform: translateY(-2px) rotate(-1.5deg) }
.mascot[role="button"]:focus-visible { outline: 3px solid var(--violet); outline-offset: 3px; border-radius: 14px }
.mascot .bc-edit { transform-box: fill-box; transform-origin: center; transition: transform .15s }
.mascot[role="button"]:hover .bc-edit { transform: scale(1.18) }
.mascot .bc-hair-back { transform-origin: 37px 43px; animation: tilt 5s ease-in-out infinite }
#buddyDialog { width: min(540px, 94vw); padding: 22px 24px; color: var(--ink); border: 1px solid var(--line);
  border-radius: 22px; box-shadow: 0 16px 56px #37264124 }
#buddyDialog::backdrop { background: #382d4866 }
#buddyDialog h2 { margin: 0 0 4px; font-size: 20px }
#buddyDialog .bc-intro { margin: 0 0 14px; color: var(--muted); font-size: 13px; line-height: 1.45 }
.bc-body { display: grid; grid-template-columns: 138px 1fr; gap: 18px; align-items: start }
.bc-preview { display: grid; place-items: center; padding: 18px 6px 10px; border-radius: 18px; background: var(--mist) }
.bc-preview .mascot { width: 118px; height: 156px }
.bc-options { display: grid; gap: 11px }
.bc-label { display: block; margin-bottom: 5px; font-size: 13px; font-weight: 900 }
.bc-line { display: flex; flex-wrap: wrap; gap: 5px; align-items: center }
.bc-swatches { display: flex; flex-wrap: wrap; gap: 5px }
.bc-swatch { position: relative; width: 24px; height: 24px; padding: 0; border-radius: 50%; background: var(--c);
  border: 2px solid #ffffff; box-shadow: 0 0 0 1.5px #c9bfd8; cursor: pointer }
.bc-swatch:hover { transform: scale(1.1) }
.bc-swatch[aria-checked="true"], .bc-custom.on { box-shadow: 0 0 0 3px var(--violet) }
.bc-swatch:focus-visible, .bc-custom:focus-within, .bc-pill:focus-visible { outline: 3px solid #bda4ee; outline-offset: 2px }
.bc-custom { display: inline-block; width: 24px; height: 24px; border-radius: 50%; overflow: hidden; cursor: pointer;
  border: 2px solid #ffffff; box-shadow: 0 0 0 1.5px #c9bfd8;
  background: conic-gradient(#e85d6f, #f2c94c, #4cb782, #4a90e2, #8a5cd6, #e85d6f) }
.bc-custom input { width: 100%; height: 100%; opacity: 0; cursor: pointer }
.bc-pill { padding: 4px 10px; border-radius: 999px; border: 1.5px solid #c9bfd8; background: #fff; color: var(--ink);
  font-size: 12px; font-weight: 850; cursor: pointer }
.bc-pill:hover { background: var(--mist) }
.bc-pill[aria-checked="true"] { background: var(--violet); border-color: var(--violet); color: #fff }
.bc-status { min-height: 18px; margin: 12px 0 0; color: var(--muted); font-size: 12px }
.bc-actions { display: flex; flex-wrap: wrap; gap: 8px; justify-content: flex-end; margin-top: 8px }
.bc-actions button { padding: 9px 14px; border-radius: 11px; font-weight: 850; font-size: 13px; background: var(--mist); color: var(--violet) }
.bc-actions .bc-done { background: var(--violet); color: #fff }
@media (max-width: 520px) { .bc-body { grid-template-columns: 1fr } .bc-preview { justify-self: center; width: 100% } }
@media (prefers-reduced-motion: reduce) {
  .mascot[role="button"], .mascot .bc-edit, .bc-swatch { transition: none }
  .mascot[role="button"]:hover, .mascot[role="button"]:hover .bc-edit, .bc-swatch:hover { transform: none }
  .mascot .bc-hair-back { animation: none }
}`;
  document.head.append(css);

  // ---- Make the character a button, with a little pencil so people notice -------------
  mascot.insertAdjacentHTML('beforeend', `<g class="bc-edit" style="stroke:none">
    <circle cx="67" cy="11" r="9" style="fill:#7250ae"/>
    <path d="M63 15.4 63.8 12 69.4 6.4 72.6 9.6 67 15.2Z" style="fill:#ffffff"/></g>`);
  mascot.removeAttribute('aria-hidden');
  mascot.setAttribute('role', 'button');
  mascot.setAttribute('tabindex', '0');
  mascot.setAttribute('aria-label', 'Customize your coach: change its hair, shirt, pants and shoes');
  mascot.setAttribute('aria-haspopup', 'dialog');
  const title = document.createElementNS(NS, 'title');
  title.textContent = 'Click to customize me!';
  mascot.prepend(title);

  // ---- The dialog (built the first time it opens) ----------------------------------------
  let dialog = null;
  const syncers = [];

  // A group of choices where the arrow keys move between them (one tab stop per group).
  function choiceGroup(labelId, labelText, items, makeButton, get, set, extra) {
    const wrap = document.createElement('div');
    wrap.innerHTML = `<span class="bc-label" id="${labelId}">${labelText}</span><div class="bc-line"><div class="bc-swatches" role="radiogroup" aria-labelledby="${labelId}"></div></div>`;
    const group = wrap.querySelector('.bc-swatches');
    const buttons = items.map(item => {
      const button = makeButton(item);
      button.type = 'button';
      button.setAttribute('role', 'radio');
      button.dataset.value = item[0];
      button.addEventListener('click', () => set(item[0]));
      group.append(button);
      return button;
    });
    group.addEventListener('keydown', event => {
      const step = {ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1}[event.key];
      if (!step) return;
      event.preventDefault();
      const next = buttons[(buttons.indexOf(document.activeElement) + step + buttons.length) % buttons.length];
      set(next.dataset.value);
      next.focus();
    });
    const extraSync = extra ? extra(wrap.querySelector('.bc-line'), set) : () => true;
    syncers.push(() => {
      const current = get();
      let matched = false;
      for (const button of buttons) {
        const on = button.dataset.value.toLowerCase() === current.toLowerCase();
        matched = matched || on;
        button.setAttribute('aria-checked', String(on));
      }
      const stop = buttons.find(button => button.getAttribute('aria-checked') === 'true') || buttons[0];
      for (const button of buttons) button.tabIndex = button === stop ? 0 : -1;
      extraSync(matched, current);
    });
    return {wrap, buttons};
  }

  function sync() { for (const run of syncers) run(); }

  function colorRow(part) {
    return choiceGroup(`bc-${part.key}-label`, part.label, part.colors, ([hex, name]) => {
      const swatch = document.createElement('button');
      swatch.className = 'bc-swatch';
      swatch.setAttribute('aria-label', name);
      swatch.title = name;
      swatch.style.setProperty('--c', hex);
      return swatch;
    }, () => choice[part.key], value => { choice[part.key] = value.toLowerCase(); changed(); }, (line, set) => {
      const custom = document.createElement('label');       // any color the student likes
      custom.className = 'bc-custom';
      custom.title = 'Pick any color';
      const input = document.createElement('input');
      input.type = 'color';
      input.setAttribute('aria-label', `Custom ${part.label.toLowerCase()}`);
      input.addEventListener('input', () => set(input.value));
      custom.append(input);
      line.append(custom);
      return (matched, current) => { custom.classList.toggle('on', !matched); input.value = current; };
    });
  }

  function styleRow() {
    return choiceGroup('bc-style-label', 'Hairstyle', STYLES.map(style => [style.key, style.label]), ([, label]) => {
      const pill = document.createElement('button');
      pill.className = 'bc-pill';
      pill.textContent = label;
      return pill;
    }, () => choice.style, value => { choice.style = value; changed(); });
  }

  function buildDialog() {
    dialog = document.createElement('dialog');
    dialog.id = 'buddyDialog';
    dialog.setAttribute('aria-labelledby', 'buddyTitle');
    dialog.innerHTML = `<h2 id="buddyTitle">Customize your coach</h2>
      <p class="bc-intro">Choose a hairstyle and colors for your coach’s outfit.</p>
      <div class="bc-body"><div class="bc-preview"></div><div class="bc-options"></div></div>
      <p class="bc-status" role="status"></p>
      <div class="bc-actions">
        <button type="button" id="bcSurprise">Surprise me</button>
        <button type="button" id="bcReset">Reset</button>
        <button type="button" class="bc-done" id="bcDone">Done</button>
      </div>`;
    // A bigger copy of the coach so changes are easy to see.
    const copy = mascot.cloneNode(true);
    copy.querySelector('.bc-edit')?.remove();
    copy.querySelector('title')?.remove();
    for (const attribute of ['role', 'tabindex', 'aria-label', 'aria-haspopup']) copy.removeAttribute(attribute);
    copy.setAttribute('aria-hidden', 'true');
    dialog.querySelector('.bc-preview').append(copy);
    const options = dialog.querySelector('.bc-options');
    options.append(styleRow().wrap);
    for (const part of parts) options.append(colorRow(part).wrap);
    dialog.querySelector('#bcSurprise').onclick = () => {
      choice.style = STYLES[Math.floor(Math.random() * STYLES.length)].key;
      for (const part of parts) choice[part.key] = part.colors[Math.floor(Math.random() * part.colors.length)][0];
      changed();
    };
    dialog.querySelector('#bcReset').onclick = () => { Object.assign(choice, DEFAULT); changed(); };
    dialog.querySelector('#bcDone').onclick = () => dialog.close();
    dialog.addEventListener('click', event => {            // a click on the dimmed area closes it
      if (event.target !== dialog) return;
      const box = dialog.getBoundingClientRect();
      if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) dialog.close();
    });
    dialog.addEventListener('close', () => { flush(); mascot.focus({preventScroll: true}); });
    document.body.append(dialog);
    paint();
  }

  function openDialog() {
    if (!dialog) buildDialog();
    sync();
    setStatus(signedIn() ? '' : 'Saved on this device. Log in to keep your coach on your account.');
    dialog.showModal();
    dialog.querySelector('.bc-swatches [tabindex="0"]')?.focus();
  }

  mascot.addEventListener('click', openDialog);
  mascot.addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    openDialog();
  });

  paint();
})();