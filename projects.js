// One key per project keeps edits in different projects independent.
const projects = new Map();
const projectPrefix = 'neurolab-project:';
const legacyKey = 'neurolab-project';
const projectKey = id => id === 'legacy' ? legacyKey : projectPrefix + id;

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

function loadProjects() {
  let keys;
  try {
    keys = Object.keys(localStorage);
  } catch {
    return; // The in-memory collection still works if browser storage is disabled.
  }
  for (const key of keys) {
    if (key !== legacyKey && !key.startsWith(projectPrefix)) continue;
    try {
      const saved = JSON.parse(localStorage.getItem(key));
      if (!saved || !Object.hasOwn(tasks, saved.task)) continue;
      const id = key === legacyKey ? 'legacy' : key.slice(projectPrefix.length);
      if (!Array.isArray(saved.stacks) && Array.isArray(saved.blocks)) {
        // Older drafts saved layers separately from the event at the top.
        if (saved.trainEvent !== false) saved.blocks.unshift(createBlock('train'));
        saved.stacks = saved.blocks.length ? [{x: 36, y: 60, blocks: saved.blocks}] : [];
      }
      if (!Array.isArray(saved.stacks)) continue;
      const title = saved.title || saved.project || 'Untitled network';
      projects.set(id, {...saved, id, title, updated: saved.updated || 0});
    } catch {
      // A damaged save should not hide the other projects.
    }
  }
}

function saveProject() {
  if (!state.projectId || $('.app-shell').inert) return;
  clearTimeout(saveProject.timer);
  const title = $('#projectTitle').value.trim() || projects.get(state.projectId)?.title || nextProjectName(state.task);
  const project = {
    ...modelJSON(), id: state.projectId, title, project: title, updated: Date.now(),
    stacks: structuredClone(state.stacks), view: canvasView()
  };
  projects.set(project.id, project);
  try {
    localStorage.setItem(projectKey(project.id), JSON.stringify(project));
    $('#savedState').innerHTML = '<span></span> Saved locally';
  } catch {
    project.sessionOnly = true;
    $('#savedState').textContent = 'Session only';
  }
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
        <small>${project.sessionOnly ? 'Session only' : date}</small>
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

function deleteProject(project) {
  if (!project.sessionOnly) localStorage.removeItem(projectKey(project.id));
  projects.delete(project.id);
  if (state.projectId !== project.id) return;
  // Detach the editor before navigating so autosave can't recreate this project.
  clearTimeout(saveProject.timer);
  state.projectId = null;
  state.stacks = [];
  state.history = [];
  resetResults();
  renderWorkspace({x: 0, y: 0});
  showChooser();
}

function renameProject(project, title) {
  const updated = {...project, title, project: title, updated: Date.now()};
  if (!project.sessionOnly) localStorage.setItem(projectKey(project.id), JSON.stringify(updated));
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
  $('#projectActionForm').addEventListener('submit', event => {
    event.preventDefault();
    try {
      if (input.disabled) deleteProject(project);
      else renameProject(project, input.value.trim());
    } catch {
      error.textContent = 'Couldn’t update this project in browser storage. Please try again.';
      error.hidden = false;
      return;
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
  const page = $('#projectsPage');
  const title = $('#projectTitle');
  title.addEventListener('input', () => {
    $('#savedState').textContent = 'Saving…';
    clearTimeout(saveProject.timer);
    saveProject.timer = setTimeout(saveProject, 350);
  });
  title.addEventListener('change', () => {
    saveProject();
    title.value = projects.get(state.projectId).title;
  });
  window.addEventListener('pagehide', () => {
    if (!page.open) saveProject();
  });
  $$('.profile-button').forEach(button => button.addEventListener('click', () => {
    saveProject();
    renderProjects();
    page.showModal();
    page.scrollTop = 0;
  }));
  $('#projectsBack').addEventListener('click', () => page.close());
  $('#projectsNew').addEventListener('click', () => {
    page.close();
    showChooser();
  });
  function reopen(event) {
    const button = event.target.closest('[data-project-id]');
    if (!button) return;
    const project = projects.get(button.dataset.projectId);
    if (page.open) page.close();
    if (project.id === state.projectId && !$('.app-shell').inert) return;
    toggleLab(false);
    $('#blockLibrary').classList.remove('open');
    selectTask(project.task, project);
  }
  $('#projectGrid').addEventListener('click', reopen);
  $('#resumeProject').addEventListener('click', reopen);
}
