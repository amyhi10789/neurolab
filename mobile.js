/* NeuroLab on phones: the "more" menu in the workspace's top bar.
   On a phone the top bar keeps only the essentials (back, project name, blocks, Train & test, your picture) and
   everything else lives in this menu. The menu just presses the same buttons that the bar has on a computer,
   so nothing else in the app needs to know about it. Load after app.js. */
(() => {
  'use strict';
  const topbar = document.querySelector('.topbar');
  if (!topbar) return;

  const icons = {
    more: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r=".6"/><circle cx="12" cy="12" r=".6"/><circle cx="19" cy="12" r=".6"/></svg>',
    plus: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
    reset: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4v6h6M20 20v-6h-6"/><path d="M19 9a8 8 0 0 0-13-3L4 10m16 4-2 4a8 8 0 0 1-13-3"/></svg>',
    search: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg>',
    join: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21v-1a8 6 0 0 1 16 0v1"/></svg>'
  };

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'icon-button mobile-more';
  button.id = 'mobileMore';
  button.setAttribute('aria-label', 'More');
  button.setAttribute('aria-haspopup', 'menu');
  button.setAttribute('aria-expanded', 'false');
  button.innerHTML = icons.more.replace(/r="\.6"/g, 'r="1.4" fill="currentColor"');
  topbar.append(button);

  const menu = document.createElement('div');
  menu.className = 'mobile-more-menu';
  menu.id = 'mobileMoreMenu';
  menu.setAttribute('role', 'menu');
  menu.hidden = true;
  document.body.append(menu);

  const $ = selector => document.querySelector(selector);
  const visible = element => element && !element.hidden;

  function item(label, icon, run) {
    const node = document.createElement(typeof run === 'string' ? 'a' : 'button');
    if (typeof run === 'string') node.href = run; else node.type = 'button';
    node.setAttribute('role', 'menuitem');
    node.innerHTML = icon + '<span></span>';
    node.lastChild.textContent = label;
    node.addEventListener('click', () => { close(); if (typeof run === 'function') run(); });
    return node;
  }

  function build() {
    menu.replaceChildren();
    menu.append(item('New project', icons.plus, () => $('#newProjectButton')?.click()));
    const mode = document.createElement('div');
    mode.className = 'mm-mode';
    mode.setAttribute('role', 'group');
    mode.setAttribute('aria-label', 'Model mode');
    for (const [id, label] of [['#modeSimple', 'Simple'], ['#modeAdvanced', 'Advanced']]) {
      const original = $(id);
      const choice = document.createElement('button');
      choice.type = 'button';
      choice.textContent = label;
      choice.setAttribute('aria-pressed', original?.getAttribute('aria-pressed') ?? 'false');
      choice.addEventListener('click', () => { close(); original?.click(); });
      mode.append(choice);
    }
    const help = document.createElement('button');
    help.type = 'button';
    help.className = 'mm-help';
    help.textContent = '?';
    help.setAttribute('aria-label', 'What is the difference between Simple and Advanced?');
    help.addEventListener('click', () => { close(); $('#modeHelp')?.click(); });
    mode.append(help);
    menu.append(mode, item('Reset workspace', icons.reset, () => $('#resetButton')?.click()));
    menu.append(document.createElement('hr'));
    menu.append(item('Find users or projects', icons.search, () => document.querySelector('.pp-search-open')?.click()));
    const join = $('.topbar .join-button'), login = $('.topbar .account-button');
    if (visible(join)) menu.append(item('Join NeuroLab', icons.join, join.getAttribute('href') || '#/join'));
    if (visible(login)) menu.append(item('Log in', icons.join, login.getAttribute('href') || '#/login'));
  }

  function open() {
    build();
    menu.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    menu.querySelector('button, a')?.focus({preventScroll: true});
  }
  function close(refocus) {
    if (menu.hidden) return;
    menu.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    if (refocus) button.focus({preventScroll: true});
  }

  button.addEventListener('click', () => (menu.hidden ? open() : close(true)));
  document.addEventListener('pointerdown', event => { if (!menu.hidden && !menu.contains(event.target) && !button.contains(event.target)) close(); }, true);
  document.addEventListener('keydown', event => { if (event.key === 'Escape' && !menu.hidden) { event.preventDefault(); close(true); } });
  window.addEventListener('resize', () => { if (window.innerWidth > 720) close(); });
})();