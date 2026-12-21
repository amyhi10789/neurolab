// Projects live in this Map while the page is open. Guests also get a copy in this browser's
// localStorage (below); logged-in users are saved to their account instead.
const projects = new Map();

// ---- Guest projects saved in this browser ----
const LOCAL_KEY = 'neurolab.guestProjects.v1';
const LOCAL_LIMIT = 40;   // newest projects kept; storage is small but not unlimited

function readLocalProjects() {
  try {
    const list = JSON.parse(localStorage.getItem(LOCAL_KEY) || '[]');
    // Ignore anything damaged or from a different version of the app instead of crashing on it.
    return (Array.isArray(list) ? list : []).filter(p => p && typeof p.id === 'string' && tasks[p.task] &&
      Array.isArray(p.stacks) && p.stacks.every(s => Array.isArray(s.blocks) && s.blocks.every(b => blockCatalog[b.type])));
  } catch {
    return [];
  }
}

function writeLocalProjects(list) {
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(list));
    return true;
  } catch {
    return false;   // private browsing or storage full: the project just stays in memory
  }
}

function saveLocalProject(project) {
  const {sessionOnly, ...clean} = project;
  const list = readLocalProjects().filter(item => item.id !== project.id);
  list.push(clean);
  list.sort((a, b) => b.updated - a.updated);
  return writeLocalProjects(list.slice(0, LOCAL_LIMIT));
}

function removeLocalProject(id) {
  writeLocalProjects(readLocalProjects().filter(item => item.id !== id));
}

// Called once at startup so "Continue …" works after a refresh.
function loadLocalProjects() {
  for (const project of readLocalProjects()) {
    if (!projects.has(project.id)) projects.set(project.id, {...project, sessionOnly: true});
  }
}

function renderLocalProjects() {
  const list = readLocalProjects();
  $('#noLocalProjects').hidden = !!list.length;
  $('#localProjectsNote').textContent = account
    ? 'These projects were saved in this browser as a guest. Open one to move it into your account.'
    : 'These projects are stored only in this browser on this device. Clearing your browser data deletes them. Log in to keep projects in your account.';
  $('#localProjectGrid').innerHTML = list.map(project => {
    const task = tasks[project.task];
    const dataset = task.datasets.find(item => item.id === project.dataset);
    const count = project.stacks.reduce((total, stack) => total + stack.blocks.length, 0);
    const date = project.updated ? new Date(project.updated).toLocaleString(undefined, {
      dateStyle: 'medium', timeStyle: 'short'
    }) : 'Earlier draft';
    const id = escapeHTML(project.id);
    const name = escapeHTML(project.title);
    return `<article class="project-card">
      <button class="project-open" type="button" data-local-open="${id}">
      <span class="project-art" style="background:${task.color}">
        <svg class="task-art" aria-hidden="true" viewBox="0 0 170 120">${taskArt[project.task]}</svg>
      </span>
      <span class="project-details">
        <strong>${name}</strong>
        <span>${task.name}</span>
        <span>${dataset ? dataset.name + ' · ' : ''}${count} ${count === 1 ? 'block' : 'blocks'}</span>
        <small>${date}</small>
      </span>
      </button>
      <div class="project-actions">
        <button type="button" data-local-delete="${id}" aria-label="Delete ${name}">
          <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/></svg>
          Delete
        </button>
      </div>
    </article>`;
  }).join('');
}

function showLocalProjects() {
  saveProject();   // include the latest edits
  renderLocalProjects();
  $('#localProjects').showModal();
}

function deleteLocalProject(id) {
  removeLocalProject(id);
  if (account) return;               // account projects are managed from My projects
  projects.delete(id);
  if (state.projectId !== id) return;
  // Detach the editor first so autosave can't bring the project back.
  clearTimeout(saveProject.timer);
  saveProject.timer = null;
  state.projectId = null;
  state.stacks = [];
  state.history = [];
  resetResults();
  renderWorkspace({x: 0, y: 0});
  if (!$('.app-shell').inert) {      // already on the home page? Then stay there.
    $('#localProjects').close();
    showChooser();
  }
}

function bindLocalProjects() {
  const dialog = $('#localProjects');
  $$('.open-local-projects').forEach(button => button.addEventListener('click', showLocalProjects));
  $('#localProjectsClose').addEventListener('click', () => dialog.close());
  $('#localProjectGrid').addEventListener('click', event => {
    const del = event.target.closest('[data-local-delete]');
    if (del) {
      if (!del.dataset.sure) {   // first click asks, second click deletes
        del.dataset.sure = '1';
        del.lastChild.textContent = ' Click again to delete';
        setTimeout(() => { delete del.dataset.sure; del.lastChild.textContent = ' Delete'; }, 3000);
        return;
      }
      deleteLocalProject(del.dataset.localDelete);
      if (dialog.open) renderLocalProjects();
      updateResumeProject();
      return;
    }
    const open = event.target.closest('[data-local-open]');
    if (!open) return;
    const project = readLocalProjects().find(item => item.id === open.dataset.localOpen);
    if (!project) return;
    dialog.close();
    if (!projects.has(project.id)) projects.set(project.id, {...project, sessionOnly: true});
    if (project.id === state.projectId && !$('.app-shell').inert) return;
    toggleLab(false);
    $('#blockLibrary').classList.remove('open');
    selectTask(project.task, project);
  });
}

// The URL identifies the page. Drafts and signup fields never enter history.
function visitPage(hash, replace = false) {
  if (location.hash === hash) return;
  const url = hash || location.pathname;
  if (replace) history.replaceState(history.state, '', url);
  else history.pushState({fromLab: true}, '', url);
}

function labRoute() {
  return state.projectId && !$('.app-shell').inert ? '#/project/' + state.projectId : '';
}

function goBack(fallback) {
  if (history.state?.fromLab) history.back();
  else fallback();
}

function showProjects() {
  const page = $('#projectsPage');
  if (page.open || !account) return;
  saveProject();
  renderProjects();
  page.showModal();
  page.scrollTop = 0;
  visitPage('#/projects');
}

function restoreLabPage(hash) {
  const page = $('#projectsPage');
  if (hash === '#/projects' && account) return showProjects();
  if (page.open) page.close();
  if (hash.startsWith('#/project/')) {
    const project = projects.get(hash.slice('#/project/'.length));
    if (project) {
      if (labRoute() !== hash) {
        saveProject();
        selectTask(project.task, project);
      }
      return;
    }
  }
  visitPage('', true);
  showChooser(true);
}

function recentProjects() {
  return [...projects.values()].sort((a, b) => b.updated - a.updated);
}

function nextProjectName(task) {
  const prefix = {classification: 'Classification', regression: 'Regression', image: 'Image classifier'}[task];
  const titles = new Set([...projects.values()].map(project => project.title));
  let number = 1;
  while (titles.has(`${prefix} ${number}`)) number++;
  return `${prefix} ${number}`;
}

function saveProject() {
  if (switchingAccount || !state.projectId || $('.app-shell').inert) return;
  clearTimeout(saveProject.timer);
  saveProject.timer = null;
  const title = $('#projectTitle').value.trim() || projects.get(state.projectId)?.title || nextProjectName(state.task);
  const project = {
    ...modelJSON(), id: state.projectId, title, project: title, updated: Date.now(),
    stacks: structuredClone(state.stacks), view: canvasView()
  };
  projects.set(project.id, project);
  const status = $('#savedState');
  status.disabled = !!account;
  if (account) {
    $('#savedState').textContent = 'Saving…';
    writeProject('save', project).then(() => {
      if (state.projectId === project.id && projects.get(project.id) === project)
        $('#savedState').textContent = 'Saved to account';
    }).catch(err => {
      if (projects.get(project.id) !== project) return;
      project.sessionOnly = true;
      if (state.projectId === project.id) {
        status.textContent = 'Not saved · Retry';
        status.disabled = false;
      }
      showToast(err.message);
    });
    return;
  }
  project.sessionOnly = true;   // not in an account
  // Guests keep a copy in this browser. Empty new projects aren't worth storing.
  const empty = !project.stacks.some(stack => stack.blocks.length);
  const stored = (!empty || readLocalProjects().some(item => item.id === project.id)) && saveLocalProject(project);
  status.textContent = stored ? 'Saved in this browser · Log in' : 'Guest · Log in to save';
}

function renderProjects() {
  const list = recentProjects();
  $('#noProjects').hidden = !!list.length;
  $('#projectGrid').innerHTML = list.map(project => {
    const task = tasks[project.task];
    const dataset = task.datasets.find(item => item.id === project.dataset);
    const count = project.stacks.reduce((total, stack) => total + stack.blocks.length, 0);
    const date = project.updated ? new Date(project.updated).toLocaleString(undefined, {
      dateStyle: 'medium', timeStyle: 'short'
    }) : 'Earlier draft';
    const id = escapeHTML(project.id);
    const name = escapeHTML(project.title);
    return `<article class="project-card">
      <button class="project-open" type="button" data-project-id="${id}">
      <span class="project-art" style="background:${task.color}">
        <svg class="task-art" aria-hidden="true" viewBox="0 0 170 120">${taskArt[project.task]}</svg>
      </span>
      <span class="project-details">
        <strong>${name}</strong>
        <span>${task.name}</span>
        <span>${dataset ? dataset.name + ' · ' : ''}${count} ${count === 1 ? 'block' : 'blocks'}</span>
        <small>${project.sessionOnly ? 'Saved in this browser only' : date}</small>
      </span>
      <svg class="arrow" aria-hidden="true" viewBox="0 0 24 24"><path d="M5 12h14m-6-6 6 6-6 6"/></svg>
      </button>
      <div class="project-actions">
        <button type="button" data-rename="${id}" aria-label="Rename ${name}">
          <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m4 16 12-12a3 3 0 0 1 4 4L8 20l-5 1Z M14 6l4 4"/></svg>
          Rename
        </button>
        <button type="button" data-delete="${id}" aria-label="Delete ${name}">
          <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/></svg>
          Delete
        </button>
      </div>
    </article>`;
  }).join('');
}

async function deleteProject(project) {
  if (account) await writeProject('delete', {id: project.id});
  removeLocalProject(project.id);
  projects.delete(project.id);
  if (state.projectId !== project.id) return;
  // Detach the editor before navigating so autosave can't recreate this project.
  clearTimeout(saveProject.timer);
  saveProject.timer = null;
  state.projectId = null;
  state.stacks = [];
  state.history = [];
  resetResults();
  renderWorkspace({x: 0, y: 0});
  showChooser();
}

async function renameProject(project, title) {
  const updated = {...project, title, project: title, updated: Date.now()};
  if (account) {
    delete updated.sessionOnly;
    await writeProject('save', updated);
  }
  projects.set(project.id, updated);
  if (state.projectId === project.id) $('#projectTitle').value = title;
}

function bindProjectActions() {
  const dialog = $('#projectDialog');
  const input = $('#renameInput');
  const confirm = $('#confirmProjectAction');
  const error = $('#projectError');
  let project;
  $('#projectGrid').addEventListener('click', event => {
    const button = event.target.closest('[data-rename], [data-delete]');
    if (!button) return;
    const deleting = button.hasAttribute('data-delete');
    project = projects.get(button.dataset.delete ?? button.dataset.rename);
    $('#projectActionTitle').textContent = deleting ? 'Delete project?' : 'Rename project';
    $('#deleteWarning').hidden = !deleting;
    $('#deleteWarning').textContent = `This permanently deletes “${project.title}” and all its blocks. You can’t undo this.`;
    $('#renameLabel').hidden = deleting;
    input.disabled = deleting;
    input.value = project.title;
    input.setCustomValidity('');
    error.hidden = true;
    confirm.classList.toggle('danger', deleting);
    confirm.textContent = deleting ? 'Delete project' : 'Save name';
    dialog.showModal();
    if (!deleting) {
      input.focus();
      input.select();
    }
  });
  input.addEventListener('input', () => input.setCustomValidity(input.value.trim() ? '' : 'Enter a project name.'));
  $('#cancelProjectAction').addEventListener('click', () => dialog.close());
  $('#projectActionForm').addEventListener('submit', async event => {
    event.preventDefault();
    if (confirm.disabled) return;
    confirm.disabled = true;
    try {
      if (input.disabled) await deleteProject(project);
      else await renameProject(project, input.value.trim());
    } catch {
      error.textContent = 'Couldn’t update this project. Please try again.';
      error.hidden = false;
      return;
    } finally {
      confirm.disabled = false;
    }
    dialog.close();
    updateResumeProject();
    renderProjects();
    const current = $$('.project-open').find(button => button.dataset.projectId === project.id);
    (current || $('.project-open') || $('#projectsNew')).focus();
  });
}

function bindProjectEvents() {
  bindProjectActions();
  bindLocalProjects();
  const page = $('#projectsPage');
  const title = $('#projectTitle');
  title.addEventListener('input', () => {
    if (account) $('#savedState').textContent = 'Saving…';
    clearTimeout(saveProject.timer);
    saveProject.timer = setTimeout(saveProject, 350);
  });
  title.addEventListener('change', () => {
    saveProject();
    title.value = projects.get(state.projectId).title;
  });
  $$('.my-projects').forEach(button => button.addEventListener('click', showProjects));
  const back = () => goBack(() => { page.close(); visitPage(labRoute(), true); });
  $('#projectsBack').addEventListener('click', back);
  page.addEventListener('cancel', event => { event.preventDefault(); back(); });
  $('#projectsNew').addEventListener('click', () => {
    page.close();
    showChooser();
  });
  function reopen(event) {
    const button = event.target.closest('[data-project-id]');
    if (!button) return;
    const project = projects.get(button.dataset.projectId);
    if (page.open) page.close();
    if (project.id === state.projectId && !$('.app-shell').inert) return visitPage(labRoute());
    toggleLab(false);
    $('#blockLibrary').classList.remove('open');
    selectTask(project.task, project);
  }
  $('#projectGrid').addEventListener('click', reopen);
  $('#resumeProject').addEventListener('click', reopen);
}