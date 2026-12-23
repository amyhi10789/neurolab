// Drafts stay in memory until the user signs in.
const projects = new Map();

// The URL identifies the page. Drafts and signup fields never enter history.
function visitPage(hash, replace = false) {
  if (location.hash !== hash) {
    const url = hash || location.pathname;
    if (replace) history.replaceState(history.state, '', url);
    else history.pushState({fromLab: true, previous: location.hash}, '', url);
  }
  if (hash.startsWith('#/project/')) $('#editorBack').hidden = history.state?.previous !== '';
}

function labRoute() {
  if (state.community && !$('.app-shell').inert) return '#/community/' + state.community;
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
  if (hash === '#/community') return showChooser(true);
  if (hash.startsWith('#/community/')) {
    if (labRoute() === hash) return;
    return openCommunity(hash.slice('#/community/'.length));
  }
  if (hash.startsWith('#/project/')) {
    if (hash === labRoute()) return visitPage(hash);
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
  const prefix = {classification: 'Classification', regression: 'Regression', image: 'Image classifier', rl: 'Robot'}[task];
  const titles = new Set([...projects.values()].map(project => project.title));
  let number = 1;
  while (titles.has(`${prefix} ${number}`)) number++;
  return `${prefix} ${number}`;
}

// New projects start as "Classification 1", "Image classifier 2" and so on. Anything else was typed by the student.
function hasCustomName(title) {
  return !/^(Classification|Regression|Image classifier|Robot) \d+$/.test(title);
}

function currentProject(view = canvasView()) {
  const title = $('#projectTitle').value.trim() || projects.get(state.projectId)?.title || nextProjectName(state.task);
  return {
    ...modelJSON(), id: state.projectId, title, project: title, updated: Date.now(),
    stacks: structuredClone(state.stacks), view
  };
}

function saveProject() {
  if (state.community || switchingAccount || !state.projectId || $('.app-shell').inert) return;
  clearTimeout(saveProject.timer);
  saveProject.timer = null;
  const status = $('#savedState');
  status.disabled = !!account;
  if (!account) {
    status.textContent = 'Guest · Log in to save';
    return;
  }
  const project = currentProject();
  if (!project.stacks.some(stack => stack.blocks.length) && !hasCustomName(project.title)) {
    // A project with no blocks and its starting name isn't worth keeping, so it never reaches the account
    // or My projects. Giving it a name of its own, or adding a block, makes it a real project.
    status.textContent = 'Add a block or rename it to save';
    status.disabled = true;
    return;
  }
  projects.set(project.id, project);
  status.textContent = 'Saving…';
  writeProject('save', project).then(() => {
    if (state.projectId === project.id && projects.get(project.id) === project)
      status.textContent = 'Saved to account';
  }).catch(err => {
    if (projects.get(project.id) !== project) return;
    project.sessionOnly = true;
    if (state.projectId === project.id) {
      status.textContent = 'Not saved · Retry';
      status.disabled = false;
    }
    showToast(err.message);
  });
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
        <small>${project.sessionOnly ? 'Not saved' : date}</small>
      </span>
      <svg class="arrow" aria-hidden="true" viewBox="0 0 24 24"><path d="M5 12h14m-6-6 6 6-6 6"/></svg>
      </button>
      <div class="project-actions">
        <button type="button" data-publish="${id}">${published.has(project.id) ? 'Published' : 'Publish'}</button>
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
  if (account) {
    // The owner may have published from another tab since this one loaded. If this project is known to be
    // published, the listing must come down first. If it isn't, an unreachable community service shouldn't
    // stop the delete.
    if (communityReady) {
      try { await managePublication(project.id, 'unpublish'); }
      catch (err) { if (published.has(project.id)) throw err; }
    }
    await writeProject('delete', {id: project.id});
  }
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
    $('#deleteWarning').textContent = `This permanently deletes “${project.title}” and removes its community listing. You can’t undo this.`;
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
    renderProjects();
    const current = $$('.project-open').find(button => button.dataset.projectId === project.id);
    (current || $('.project-open') || $('#projectsNew')).focus();
  });
}

function bindProjectEvents() {
  bindProjectActions();
  const page = $('#projectsPage');
  const title = $('#projectTitle');
  title.addEventListener('input', () => {
    if (account) $('#savedState').textContent = 'Saving…';
    clearTimeout(saveProject.timer);
    saveProject.timer = setTimeout(saveProject, 350);
  });
  title.addEventListener('change', () => {
    saveProject();
    title.value = projects.get(state.projectId)?.title || title.value.trim() || nextProjectName(state.task);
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
}

// Public copies never have a private projectId. This keeps all autosave paths
// (including sign-in and history navigation) separate from community browsing.
let communityReady = false;
let published = new Map();
let galleryRequest = 0;
let sharingRequest = 0;

async function communityRequest(path, data = {}, user = null) {
  if (user) data.token = await user.getIdToken();
  const response = await postJSON('/community/' + path, data, AbortSignal.timeout(20000));
  return response.json();
}

async function refreshSharing() {
  if (!communityReady || !account) return;
  const user = account, request = ++sharingRequest;
  updateSharing();
  try {
    const items = await communityRequest('mine', {}, user);
    if (user !== account || request !== sharingRequest) return;
    published = new Map(Object.entries(items));
    updateSharing();
    if ($('#projectsPage').open) renderProjects();
  } catch { /* Keep private projects available if sharing is offline. */ }
}

function updateSharing() {
  const viewing = !!state.community;
  const button = $('#shareProject');
  button.hidden = !account;
  button.textContent = viewing ? 'Remix' : published.has(state.projectId) ? 'Published' : 'Publish';
  $('#projectTitle').readOnly = viewing;
  $('.app-shell').classList.toggle('community-view', viewing);
  $('#blockLibrary').inert = viewing;
  $('#modeToggle').inert = viewing;
  if (viewing) {
    $('#editorBack').hidden = false;
    $('#savedState').disabled = true;
    $('#savedState').textContent = state.creator ? '@' + state.creator + ' / View only' : account ? 'Community · View only' : 'View only · Log in to remix';
  }
}

const HOME_PROJECT_LIMIT = 10;
function galleryArrows() {
  const grid = $('#communityGrid');
  $('#prevCommunity').disabled = grid.scrollLeft < 2;
  $('#moreCommunity').disabled = grid.scrollLeft + grid.clientWidth >= grid.scrollWidth - 2;
}

function moveGallery(direction) {
  const grid = $('#communityGrid');
  const card = grid.firstElementChild;
  if (!card) return;
  const step = card.getBoundingClientRect().width + 16;
  const distance = step * Math.max(1, Math.floor((grid.clientWidth + 16) / step));
  grid.scrollBy({left:direction * distance, behavior:matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'});
}

function appendCommunityCards(grid, items, limit) {
  for (const item of items) {
    const task = tasks[item.task];
    if (!task || !/^[a-f0-9]{64}$/.test(item.id)) continue;
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'community-card';
    card.dataset.publicId = item.id;
    card.title = item.title;
    card.innerHTML = `<span class="project-art" style="background:${task.color}">
      <svg class="task-art" aria-hidden="true" viewBox="0 0 170 120">${taskArt[item.task]}</svg></span>
      <strong>${escapeHTML(item.title)}</strong>
      <span class="creator">${item.username ? '@' + escapeHTML(item.username) : 'NeuroLab member'}</span>`;
    grid.append(card);
    if (grid.children.length >= limit) break;
  }
}

async function loadCommunity() {
  const request = ++galleryRequest;
  const grid = $('#communityGrid'), status = $('#communityStatus'), retry = $('#retryCommunity');
  const limit = $('#taskModal').classList.contains('all-projects') ? Infinity : HOME_PROJECT_LIMIT;
  grid.replaceChildren();
  grid.scrollLeft = 0;
  retry.hidden = true;
  galleryArrows();
  status.textContent = 'Loading projects…';
  let after = '';
  try {
    do {
      const page = await communityRequest('list', {after});
      if (request !== galleryRequest) return;
      appendCommunityCards(grid, page.items, limit);
      after = page.next;
      galleryArrows();
    } while (after && grid.children.length < limit);
    status.textContent = grid.children.length ? '' : 'Published projects will appear here.';
  } catch {
    if (request !== galleryRequest) return;
    status.textContent = 'Community projects are unavailable right now.';
    retry.hidden = false;
    retry.onclick = loadCommunity;
  }
}
async function openCommunity(id) {
  const route = '#/community/' + id;
  visitPage(route);
  try {
    const project = await communityRequest('open', {id});
    if (location.hash !== route || labRoute() === route) return;
    saveProject();
    selectTask(project.task, project, id);
    centerWorkspace();
  } catch {
    if (location.hash !== route) return;
    visitPage('', true);
    showChooser(true);
    showToast('Could not open this community project.');
  }
}

function remixCommunity() {
  if (!account || !state.community || switchingAccount) return;
  const title = ('Remix of ' + $('#projectTitle').value).slice(0,100);
  const copy = {...currentProject(), title, id:uid()};
  selectTask(copy.task, copy);
  showToast('Your remix is ready to edit.');
}

async function managePublication(source, action) {
  const user = account;
  if (!user || switchingAccount) throw new Error('Log in first.');
  await writes;
  if (account !== user || (action === 'publish' && projects.get(source)?.sessionOnly))
    throw new Error('Save your changes first.');
  const result = await communityRequest('manage', {source, action}, user);
  if (account !== user) return;
  sharingRequest++;
  if (result.id) published.set(source, result.id);
  else published.delete(source);
  updateSharing();
  if ($('#projectsPage').open) renderProjects();
}

function bindCommunity() {
  communityReady = true;
  const grid = $('#communityGrid');
  grid.addEventListener('scroll', galleryArrows, {passive:true});
  window.addEventListener('resize', galleryArrows);
  $('#prevCommunity').onclick = () => moveGallery(-1);
  $('#moreCommunity').onclick = () => moveGallery(1);
  $('#viewCommunity').onclick = () => {
    visitPage('#/community');
    showChooser(true);
    $('#communityTitle').focus({preventScroll:true});
  };
  $('#communityBack').onclick = () => {
    if (history.state?.previous === '') return history.back();
    visitPage('', true);
    showChooser(true);
  };
  const dialog = $('#publishDialog'), confirm = $('#publishConfirm'), remove = $('#unpublish');
  const error = $('#publishError');
  let source;
  async function open(id) {
    if (!account || !projects.has(id) || switchingAccount) return;
    source = id;
    $('#publishName').textContent = projects.get(id).title;
    error.hidden = true;
    function showOptions() {
      const existing = published.has(id);
      $('#publishTitle').textContent = existing ? 'Manage published project' : 'Publish to the community?';
      confirm.textContent = existing ? 'Update publication' : 'Publish';
      remove.hidden = !existing;
    }
    showOptions();
    dialog.showModal();
    await refreshSharing();
    if (dialog.open && source === id && !confirm.disabled) showOptions();
  }
  async function submit(action) {
    if (confirm.disabled) return;
    confirm.disabled = remove.disabled = $('#publishCancel').disabled = true;
    try {
      await managePublication(source, action);
      dialog.close();
      showToast(action === 'publish' ? 'Published to the community.' : 'Removed from the community.');
    } catch (err) {
      error.hidden = false;
      error.textContent = err instanceof BackendError ? err.message : 'Could not update the publication. Please try again.';
    } finally {
      confirm.disabled = remove.disabled = $('#publishCancel').disabled = false;
    }
  }
  dialog.oncancel = event => { if (confirm.disabled) event.preventDefault(); };
  $('#publishCancel').onclick = () => dialog.close();
  confirm.onclick = () => submit('publish');
  remove.onclick = () => submit('unpublish');
  $('#shareProject').onclick = () => {
    if (state.community) return remixCommunity();
    saveProject();
    open(state.projectId);
  };
  $('#projectGrid').addEventListener('click', event => {
    const button = event.target.closest('[data-publish]');
    if (button) open(button.dataset.publish);
  });
  $('#communityGrid').onclick = event => {
    const button = event.target.closest('[data-public-id]');
    if (button) openCommunity(button.dataset.publicId);
  };
  // Keep help buttons and pan/zoom active while blocking all editing gestures.
  const column = $('#networkColumn');
  for (const type of ['contextmenu','keydown','click','change','input']) {
    column.addEventListener(type, event => {
      if (!state.community || event.target.closest('.help') || event.key === 'Tab') return;
      event.preventDefault();
      event.stopImmediatePropagation();
    }, true);
  }
}