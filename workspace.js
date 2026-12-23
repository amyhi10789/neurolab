// Coordinates are relative to a stable world origin, even as the scroll area grows.
const SNAP_DISTANCE = 32;
const GUTTER = 880;
const JOIN = 2; // adjoining outlines share a stroke
const ZOOM_STEPS = [.1, .25, .5, .67, .8, .9, 1, 1.1, 1.25, 1.5, 1.75, 2];
let zoom = 1;
let origin = { x: 0, y: 0 };

// Blocks and saved views use unscaled coordinates. Scroll offsets and the
// canvas origin are in screen pixels, as are pointer and drag preview positions.
function canvasView() {
  const canvas = $('#canvas');
  return { x: (canvas.scrollLeft - origin.x) / zoom, y: (canvas.scrollTop - origin.y) / zoom, zoom };
}

function blockBounds() {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  $$('#networkColumn > .stack').forEach((element, i) => {
    const {x, y, blocks} = state.stacks[i];
    left = Math.min(left, x);
    top = Math.min(top, y - (blocks[0].type === 'train' ? 16 : 0));
    right = Math.max(right, x + element.offsetWidth);
    bottom = Math.max(bottom, y + element.offsetHeight + 9);
  });
  return {left, top, right, bottom};
}

function sizeCanvas(view = canvasView()) {
  const canvas = $('#canvas');
  zoom = view.zoom || 1;
  const bounds = blockBounds();
  const x = view.x * zoom, y = view.y * zoom;
  origin = {
    x: Math.max(GUTTER - Math.min(0, bounds.left * zoom), -x),
    y: Math.max(GUTTER - Math.min(0, bounds.top * zoom), -y)
  };
  const area = $('#canvasArea');
  const width = Math.max(canvas.clientWidth, bounds.right * zoom) + GUTTER;
  const height = Math.max(canvas.clientHeight, bounds.bottom * zoom) + GUTTER;
  area.style.width = `${origin.x + Math.max(width, x + canvas.clientWidth)}px`;
  area.style.height = `${origin.y + Math.max(height, y + canvas.clientHeight)}px`;
  canvas.scrollTo(x + origin.x, y + origin.y);
  // Keep subpixel precision when the browser rounds scroll offsets during a pinch.
  origin = {x: canvas.scrollLeft - x, y: canvas.scrollTop - y};
  const grid = Math.max(11, 22 * zoom);
  area.style.backgroundSize = `${grid}px ${grid}px`;
  area.style.backgroundPosition = `${origin.x}px ${origin.y}px`;
  positionElement($('#networkColumn'), origin);
  $('#networkColumn').style.transform = `scale(${zoom})`;
  $('#zoomReset').textContent = `${Math.round(zoom * 100)}%`;
  $('#zoomOut').disabled = zoom <= ZOOM_STEPS[0];
  $('#zoomIn').disabled = zoom >= ZOOM_STEPS.at(-1);
}

function zoomWorkspace(next, pointer) {
  if (!next || next === zoom) return;
  const canvas = $('#canvas');
  const view = canvasView();
  const rect = canvas.getBoundingClientRect();
  const x = pointer ? pointer.clientX - rect.left : canvas.clientWidth / 2;
  const y = pointer ? pointer.clientY - rect.top : canvas.clientHeight / 2;
  // Keep the same canvas point beneath the cursor, or the center for toolbar actions.
  const shift = 1 / zoom - 1 / next;
  sizeCanvas({x: view.x + x * shift, y: view.y + y * shift, zoom: next});
  if (!pointer) return saveProject();
  clearTimeout(saveProject.timer);
  saveProject.timer = setTimeout(saveProject, 180);
}

function centerWorkspace() {
  const canvas = $('#canvas');
  if (!state.stacks.length) {
    sizeCanvas({x: 0, y: 0, zoom: 1});
  } else {
    const {left, top, right, bottom} = blockBounds();
    const width = canvas.clientWidth;
    const height = Math.max(1, canvas.clientHeight - $('.view-controls').offsetHeight - 20);
    const fit = Math.min((width - 40) / (right - left), (height - 40) / (bottom - top));
    const next = Math.max(.01, Math.min(zoom, Math.floor(fit * 100) / 100));
    // Only shift the center up if the bottom of the stack would reach the controls.
    const centerY = Math.min(canvas.clientHeight / 2, height - 20 - (bottom - top) * next / 2);
    sizeCanvas({
      x: (left + right - width / next) / 2,
      y: (top + bottom) / 2 - centerY / next,
      zoom: next
    });
  }
  saveProject();
}

function positionElement(element, { x, y }) {
  element.style.left = `${x}px`;
  element.style.top = `${y}px`;
}

function isLayer(block) {
  return block.type !== 'train' && block.type !== 'control';
}

function modelLayers() {
  return state.stacks.flatMap(stack => stack.blocks).filter(isLayer);
}

function createBlock(type) {
  const block = { id: uid(), type };
  if (type === 'control') return {...block, ...state.defaults};
  for (const param of blockCatalog[type].params || []) block[param.key] = param.value;
  return block;
}

function locateBlock(id) {
  for (const stack of state.stacks) {
    const index = stack.blocks.findIndex(block => block.id === id);
    if (index >= 0) return { stack, index };
  }
}

function pushHistory() {
  resetResults();
  state.history.push({ stacks: structuredClone(state.stacks), view: canvasView() });
  if (state.history.length > 30) state.history.shift();
  updateUndo();
}

function updateUndo() { $('#undoButton').disabled = !state.history.length; }

function renderWorkspace(view = canvasView()) {
  const column = $('#networkColumn');
  paintPieces(column, state.stacks.map(({ blocks }) =>
    `<div class="stack">${blocks.map(modelBlockHTML).join('')}</div>`).join(''));
  [...column.children].forEach((element, i) => positionElement(element, state.stacks[i]));
  if (state.community) {
    column.querySelectorAll('input, select, button:not(.help)').forEach(el => el.disabled = true);
  }
  sizeCanvas(view);
  updateSummary();
  updateTrainButtons();
  if (!state.training && !state.hasResults) showSetupHint();
  updateUndo();
}

function commitWorkspace(revealLast = false) {
  state.stacks = state.stacks.filter(stack => stack.blocks.length);
  renderWorkspace();
  if (revealLast) $('#networkColumn').lastElementChild.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  saveProject();
}

function removeBlock(id, count = 1) {
  const { stack, index } = locateBlock(id);
  pushHistory();
  stack.blocks.splice(index, count);
  commitWorkspace();
}

function duplicateBlock(id) {
  const { stack, index } = locateBlock(id);
  addLooseBlock({ ...stack.blocks[index], id: uid() });
}

function moveBlock(id, delta) {
  const { stack, index } = locateBlock(id);
  const target = stack.blocks[index + delta];
  if (!target || !isLayer(target) || !isLayer(stack.blocks[index])) return;
  pushHistory();
  stack.blocks[index + delta] = stack.blocks[index];
  stack.blocks[index] = target;
  commitWorkspace();
}

// Taps and duplicates always create loose pieces with room around their connectors.
function addLooseBlock(block) {
  const view = canvasView();
  const x = view.x + 24;
  const width = block.type === 'linear' ||
    blockCatalog[block.type].params?.some(p => p.key === 'kernel_size' || p.type === 'dimensions') ? 520 : 425;
  let y = view.y + 48;
  const occupied = $$('#networkColumn > .stack').map((el, i) => ({
    x: state.stacks[i].x, y: state.stacks[i].y, w: el.offsetWidth, h: el.offsetHeight
  })).sort((a, b) => a.y - b.y);
  const height = block.type === 'control' ? (state.task === 'image' ? 345 : 280) : 155;
  for (const box of occupied) {
    if (box.x < x + width + 20 && box.x + box.w > x - 20 && box.y < y + height && box.y + box.h > y - 48) {
      y = box.y + box.h + 48;
    }
  }
  pushHistory();
  state.stacks.push({ x, y, blocks: [block] });
  commitWorkspace(true);
}

// Targets are measured from live pieces so wrapped parameters don't change the snap distance.
function snapTargets(source, moving) {
  const targets = [];
  const wraps = moving.some(block => block.type === 'control');
  $$('#networkColumn > .stack').forEach((element, i) => {
    const stack = state.stacks[i];
    const length = stack === source?.stack ? source.index : stack.blocks.length;
    if (!length) return;
    // One flat-bottomed control per stack. A dragged suffix no longer belongs to its source.
    if (wraps && stack.blocks.slice(0, length).some(block => block.type === 'control')) return;
    const first = stack.blocks[0];
    if (isLayer(first) || first.type === 'control') {
      targets.push({ stack, index: 0, x: stack.x - (wraps ? CONTROL_INDENT : 0), y: stack.y, element });
    }
    if (moving[0].type === 'train') return;
    for (let index = 1; index <= length; index++) {
      const piece = element.children[index - 1];
      const previous = stack.blocks[index - 1];
      const inset = previous.type === 'control' ? CONTROL_INDENT : piece.offsetLeft;
      targets.push({ stack, index, x: stack.x + inset, y: stack.y + piece.offsetTop + piece.offsetHeight - JOIN, element });
    }
  });
  return targets;
}

function nearestSnap(targets, point, height) {
  let best = null, distance = SNAP_DISTANCE;
  for (const target of targets) {
    const y = target.index ? target.y : target.y - height + JOIN;
    const d = Math.hypot(point.x - target.x, point.y - y);
    if (d <= distance) {
      distance = d;
      best = { ...target, y };
    }
  }
  return best;
}

function updateControlArm(stack) {
  const control = stack.querySelector('.control-block');
  if (control) drawControl(control);
}

// Lay out the placeholder with the real stack so the control arm and any
// following layers make exactly the space needed. Only dropStack edits blocks.
function showSnapPreview(drag, next) {
  const previous = drag.snap;
  if (previous?.element === next?.element && previous?.index === next?.index) return;
  if (previous) {
    drag.placeholders.forEach(piece => {
      outlineObserver.unobserve(piece);
      piece.remove();
    });
    positionElement(previous.element, previous.stack);
    updateControlArm(previous.element);
  }
  drag.snap = next;
  if (!next) return;
  const {element, index} = next;
  if (index === 0) positionElement(element, next);
  const after = element.children[index] || null;
  drag.placeholders = [...drag.ghost.children].map(piece => {
    const placeholder = piece.cloneNode(true);
    placeholder.inert = true;
    placeholder.removeAttribute('data-block-id');
    placeholder.classList.add('snap-preview');
    element.insertBefore(placeholder, after);
    outlineObserver.observe(placeholder);
    return placeholder;
  });
  updateControlArm(element);
}

function dropStack({ source, moving, snap, point }) {
  if (source && snap?.stack === source.stack && snap.index === source.index && snap.index > 0) return;
  pushHistory();
  if (source) source.stack.blocks.splice(source.index);
  if (snap) {
    if (snap.index === 0) Object.assign(snap.stack, {x: snap.x, y: snap.y});
    snap.stack.blocks.splice(snap.index, 0, ...moving);
    if (state.task === 'image') {
      const control = snap.stack.blocks.find(block => block.type === 'control' && block.dataset);
      if (control) updateDatasetDetails(control, moving.includes(control) ? null : moving);
    }
  } else {
    state.stacks.push({ ...point, blocks: moving });
  }
  commitWorkspace();
}

function bindCanvasDrag() {
  const canvas = $('#canvas');
  const library = $('#blockLibrary');
  const mobileLibrary = $('#mobileLibraryButton');
  let drag = null;
  new ResizeObserver(() => sizeCanvas()).observe(canvas);
  $('#zoomOut').addEventListener('click', () => zoomWorkspace(ZOOM_STEPS.findLast(step => step < zoom)));
  $('#zoomIn').addEventListener('click', () => zoomWorkspace(ZOOM_STEPS.find(step => step > zoom)));
  $('#zoomReset').addEventListener('click', () => zoomWorkspace(1));
  $('#centerWorkspace').addEventListener('click', centerWorkspace);

  function pinch(event, factor) {
    event.preventDefault();
    if (drag || !(factor > 0)) return;
    // Center can fit very large projects below the usual minimum.
    const min = Math.min(zoom, ZOOM_STEPS[0]);
    zoomWorkspace(Math.max(min, Math.min(ZOOM_STEPS.at(-1), zoom * factor)), event);
  }

  // Safari reports cumulative gesture scales. Other browsers send Ctrl+wheel.
  let gestureScale = null;
  canvas.addEventListener('gesturestart', event => {
    event.preventDefault();
    gestureScale = event.scale;
  }, {passive: false});
  canvas.addEventListener('gesturechange', event => {
    if (gestureScale === null) return;
    pinch(event, event.scale / gestureScale);
    gestureScale = event.scale;
  }, {passive: false});
  canvas.addEventListener('gestureend', event => {
    event.preventDefault();
    gestureScale = null;
  }, {passive: false});
  canvas.addEventListener('wheel', event => {
    if (!event.ctrlKey) return;
    if (gestureScale !== null) return event.preventDefault();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? canvas.clientHeight : 1;
    pinch(event, Math.exp(-event.deltaY * unit / 100));
  }, {passive: false});

  function start(event) {
    if (drag || !event.isPrimary || event.button !== 0 || event.target.closest('input, select, label, .help, .layer-menu')) return;
    const piece = event.target.closest('.dataset-block, .piece');
    if (piece && state.community) return;
    const datasetId = piece?.dataset.datasetId;
    const palette = !!piece?.closest('#blockList');
    if (!piece && (event.target !== $('#canvasArea') || event.pointerType === 'touch')) return;
    const rect = piece?.getBoundingClientRect();
    const source = piece && !palette ? locateBlock(piece.closest('[data-block-id]').dataset.blockId) : null;
    drag = {
      id: event.pointerId, startX: event.clientX, startY: event.clientY, view: canvasView(), datasetId,
      pan: !piece, palette, source, piece, active: false,
      dx: rect && event.clientX - rect.left, dy: rect && event.clientY - rect.top
    };
  }

  function lift() {
    const { palette, source, piece, datasetId } = drag;
    drag.active = true;
    canvas.setPointerCapture(drag.id);
    document.body.classList.add('grabbing');
    if (drag.pan) return;
    const ghost = document.createElement('div');
    ghost.className = 'stack drag-ghost';
    ghost.style.transform = `scale(${zoom})`;
    ghost.inert = true;
    document.body.append(ghost);
    drag.ghost = ghost;
    $('#helpPopover').classList.remove('active');
    if (datasetId) {
      // A dataset belongs to a slot, never to the layer stack.
      ghost.innerHTML = datasetHTML(findDataset(datasetId));
      canvas.classList.add('placing-dataset');
    } else {
      drag.moving = palette ? [createBlock(piece.dataset.blockType)] : source.stack.blocks.slice(source.index);
      paintPieces(ghost, drag.moving.map(modelBlockHTML).join(''));
      const tail = ghost.lastElementChild;
      drag.joinHeight = tail.offsetTop + tail.offsetHeight;
      drag.targets = snapTargets(source, drag.moving);
    }
    if (palette) {
      drag.dx *= zoom * ghost.offsetWidth / piece.offsetWidth;
      drag.dy *= zoom * ghost.firstElementChild.offsetHeight / piece.offsetHeight;
      $('#blockLibrary').classList.remove('open');
    } else {
      mobileLibrary.classList.add('delete-ready');
      if (datasetId) piece.classList.add('dragging');
      else {
        drag.home = piece.parentElement;
        drag.lifted = [...drag.home.children].slice(source.index);
        drag.lifted.forEach(block => block.remove());
        updateControlArm(drag.home);
      }
    }
  }

  function preview() {
    const { clientX, clientY, ghost, dx, dy } = drag;
    const rect = canvas.getBoundingClientRect();
    const view = canvasView();
    // Pointer capture keeps sending events to the canvas even over the library.
    const underPointer = document.elementFromPoint(clientX, clientY);
    if (drag.source) {
      const target = underPointer?.closest('#blockLibrary, #mobileLibraryButton');
      drag.deleting = !!target;
      library.classList.toggle('delete-hover', target === library);
      mobileLibrary.classList.toggle('delete-hover', target === mobileLibrary);
      ghost.classList.toggle('deleting', drag.deleting);
    }
    drag.inside = !drag.deleting && clientX >= rect.left && clientX < rect.right && clientY >= rect.top && clientY < rect.bottom;
    if (drag.datasetId) {
      drag.slot?.classList.remove('drop-target');
      drag.slot = underPointer?.closest('.dataset-slot[data-control-id]');
      drag.slot?.classList.add('drop-target');
      ghost.classList.toggle('over-slot', !!drag.slot);
      positionElement(ghost, {x: clientX - dx, y: clientY - dy});
      return;
    }
    drag.point = { x: Math.round((clientX - dx - rect.left) / zoom + view.x), y: Math.round((clientY - dy - rect.top) / zoom + view.y) };
    showSnapPreview(drag, drag.inside ? nearestSnap(drag.targets, drag.point, drag.joinHeight) : null);
    positionElement(ghost, {x: clientX - dx, y: clientY - dy});
  }

  function edgeScroll() {
    if (!drag?.ghost) return;
    if (drag.inside) {
      const rect = canvas.getBoundingClientRect();
      const speed = (p, min, max) => p < min + 24 ? -6 : p > max - 24 ? 6 : 0;
      const x = speed(drag.clientX, rect.left, rect.right);
      const y = speed(drag.clientY, rect.top, rect.bottom);
      // Crossing the edge from the library shouldn't nudge the workspace.
      if (!x && !y) drag.edgeStart = null;
      else if (!drag.edgeStart) drag.edgeStart = performance.now();
      else if (performance.now() - drag.edgeStart > 240) {
        canvas.scrollBy(x, y);
        preview();
      }
    } else drag.edgeStart = null;
    drag.frame = requestAnimationFrame(edgeScroll);
  }

  function move(event) {
    if (event.pointerId !== drag?.id) return;
    const dx = event.clientX - drag.startX, dy = event.clientY - drag.startY;
    if (!drag.active) {
      if (Math.hypot(dx, dy) < 5) return;
      if (drag.palette && event.pointerType === 'touch' && Math.abs(dy) > Math.abs(dx)) {
        drag = null;
        return;
      }
      lift();
      if (!drag.pan) drag.frame = requestAnimationFrame(edgeScroll);
    }
    if (drag.pan) {
      canvas.scrollTo(drag.view.x * zoom + origin.x - dx, drag.view.y * zoom + origin.y - dy);
      return;
    }
    drag.clientX = event.clientX;
    drag.clientY = event.clientY;
    preview();
  }

  function finish(event) {
    if (!drag || (event && event.pointerId !== drag.id)) return;
    if (drag.ghost) {
      if (event?.type === 'pointerup') move(event);
      cancelAnimationFrame(drag.frame);
      const snap = drag.snap;
      showSnapPreview(drag, null);
      if (drag.home) {
        drag.home.append(...drag.lifted);
        updateControlArm(drag.home);
      }
      drag.slot?.classList.remove('drop-target');
      canvas.classList.remove('placing-dataset');
      $$('.dragging').forEach(piece => piece.classList.remove('dragging'));
      paintPieces(drag.ghost, '');
      drag.ghost.remove();
      library.classList.remove('delete-hover');
      mobileLibrary.classList.remove('delete-ready', 'delete-hover');
      if (event?.type === 'pointerup') {
        if (drag.datasetId) {
          const source = drag.source?.stack.blocks[drag.source.index];
          if (drag.slot) {
            const {stack, index} = locateBlock(drag.slot.dataset.controlId);
            placeDataset(drag.datasetId, stack.blocks[index], source);
          } else if (drag.deleting) {
            placeDataset(null, null, source);
          } else if (drag.inside) {
            showToast('Drop the dataset into the slot on “Train model on”.');
          }
        } else if (drag.deleting) removeBlock(drag.moving[0].id, drag.moving.length);
        else if (drag.inside) dropStack({...drag, snap});
      }
    }
    if (canvas.hasPointerCapture(drag.id)) canvas.releasePointerCapture(drag.id);
    document.body.classList.remove('grabbing');
    drag = null;
  }

  $('#blockList').addEventListener('pointerdown', start);
  canvas.addEventListener('pointerdown', start);
  document.addEventListener('pointermove', move);
  document.addEventListener('pointerup', finish);
  document.addEventListener('pointercancel', finish);
  window.addEventListener('blur', () => finish());
  document.addEventListener('keydown', event => {
    if (!drag) return;
    if (event.key === 'Escape') finish();
    else if (drag.active) event.stopImmediatePropagation();
  }, true);
}
