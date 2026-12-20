// Coordinates are relative to a stable world origin, even as the scroll area grows.
const SNAP_DISTANCE = 26;
const GUTTER = 880;
const JOIN = 2; // adjoining outlines share a stroke
let origin = { x: 0, y: 0 };

function canvasView() {
  const canvas = $('#canvas');
  return { x: canvas.scrollLeft - origin.x, y: canvas.scrollTop - origin.y };
}

function sizeCanvas(view = canvasView()) {
  const canvas = $('#canvas');
  let left = 0, top = 0, right = canvas.clientWidth, bottom = canvas.clientHeight;
  $$('#networkColumn > .stack').forEach((element, i) => {
    const { x, y } = state.stacks[i];
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x + element.offsetWidth);
    bottom = Math.max(bottom, y + element.offsetHeight);
  });
  // Grow in whole grid increments so the dots stay aligned when moving left or up.
  origin = { x: GUTTER - Math.floor(left / 22) * 22, y: GUTTER - Math.floor(top / 22) * 22 };
  const area = $('#canvasArea');
  area.style.width = `${origin.x + right + GUTTER}px`;
  area.style.height = `${origin.y + bottom + GUTTER}px`;
  positionElement($('#networkColumn'), origin);
  canvas.scrollTo(view.x + origin.x, view.y + origin.y);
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
  sizeCanvas(view);
  const count = modelLayers().length;
  $('#modelSummary').textContent = `${count} ${count === 1 ? 'layer' : 'layers'} · Simulated training`;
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
  let y = view.y + 48;
  const occupied = $$('#networkColumn > .stack').map((el, i) => ({
    x: state.stacks[i].x, y: state.stacks[i].y, w: el.offsetWidth, h: el.offsetHeight
  })).sort((a, b) => a.y - b.y);
  for (const box of occupied) {
    if (box.x < x + 445 && box.x + box.w > x - 20 && box.y < y + (block.type === 'control' ? 280 : 155) && box.y + box.h > y - 48) {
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
    const first = stack.blocks[0];
    if (isLayer(first) || (first.type === 'control' && moving.length === 1 && moving[0].type === 'train')) {
      targets.push({ stack, index: 0, x: stack.x - (wraps ? CONTROL_INDENT : 0), y: stack.y, element: element.firstElementChild });
    }
    if (moving[0].type === 'train') return;
    for (let index = 1; index <= length; index++) {
      const piece = element.children[index - 1];
      const previous = stack.blocks[index - 1];
      if (index < length && stack.blocks[index].type === 'control') continue;
      if (wraps && previous.type !== 'train') continue;
      const inset = previous.type === 'control' ? CONTROL_INDENT : piece.offsetLeft;
      targets.push({ stack, index, x: stack.x + inset, y: stack.y + piece.offsetTop + piece.offsetHeight - JOIN, element: piece });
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

function dropStack({ source, moving, snap, point }) {
  if (source && snap?.stack === source.stack && snap.index === source.index && snap.index > 0) return;
  pushHistory();
  if (source) source.stack.blocks.splice(source.index);
  if (snap) {
    if (snap.index === 0) Object.assign(snap.stack, {x: snap.x, y: snap.y});
    snap.stack.blocks.splice(snap.index, 0, ...moving);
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

  function start(event) {
    if (drag || !event.isPrimary || event.button !== 0 || event.target.closest('input, select, label, .help, .layer-menu, button.train-chip')) return;
    const piece = event.target.closest('.piece');
    const palette = piece?.dataset.blockType;
    if (!piece && (event.target !== $('#canvasArea') || event.pointerType === 'touch')) return;
    const rect = piece?.getBoundingClientRect();
    const source = piece && !palette ? locateBlock(piece.dataset.blockId) : null;
    drag = {
      id: event.pointerId, startX: event.clientX, startY: event.clientY, view: canvasView(),
      pan: !piece, palette, source, piece, active: false,
      dx: rect && event.clientX - rect.left, dy: rect && event.clientY - rect.top
    };
  }

  function lift() {
    const { palette, source, piece } = drag;
    drag.active = true;
    canvas.setPointerCapture(drag.id);
    document.body.classList.add('grabbing');
    if (drag.pan) return;
    const moving = palette ? [createBlock(palette)] : source.stack.blocks.slice(source.index);
    const ghost = document.createElement('div');
    ghost.className = 'stack drag-ghost';
    ghost.inert = true;
    document.body.append(ghost);
    paintPieces(ghost, moving.map(modelBlockHTML).join(''));
    const tail = ghost.lastElementChild;
    drag.joinHeight = tail.offsetTop + tail.offsetHeight;
    if (palette) {
      drag.dx *= ghost.offsetWidth / piece.offsetWidth;
      drag.dy *= ghost.firstElementChild.offsetHeight / piece.offsetHeight;
      $('#blockLibrary').classList.remove('open');
    } else {
      const label = `Drop to delete ${moving.length} ${moving.length === 1 ? 'block' : 'blocks'}`;
      $('.library-panel').dataset.dropLabel = mobileLibrary.dataset.dropLabel = label;
      mobileLibrary.classList.add('delete-ready');
      $('#helpPopover').classList.remove('active');
      for (let el = piece; el; el = el.nextElementSibling) el.classList.add('dragging');
    }
    Object.assign(drag, { ghost, moving, targets: snapTargets(source, moving) });
  }

  function preview() {
    const { clientX, clientY, ghost, dx, dy } = drag;
    const rect = canvas.getBoundingClientRect();
    const view = canvasView();
    // Pointer capture keeps sending events to the canvas even over the library.
    if (drag.source) {
      const target = document.elementFromPoint(clientX, clientY)?.closest('#blockLibrary, #mobileLibraryButton');
      drag.deleting = !!target;
      library.classList.toggle('delete-hover', target === library);
      mobileLibrary.classList.toggle('delete-hover', target === mobileLibrary);
      ghost.classList.toggle('deleting', drag.deleting);
    }
    drag.inside = !drag.deleting && clientX >= rect.left && clientX < rect.right && clientY >= rect.top && clientY < rect.bottom;
    drag.point = { x: Math.round(clientX - dx - rect.left + view.x), y: Math.round(clientY - dy - rect.top + view.y) };
    drag.snap?.element.classList.remove('snap-target');
    drag.snap = drag.inside ? nearestSnap(drag.targets, drag.point, drag.joinHeight) : null;
    drag.snap?.element.classList.add('snap-target');
    ghost.classList.toggle('snapped', !!drag.snap);
    const pos = drag.snap || drag.point;
    positionElement(ghost, { x: pos.x + rect.left - view.x, y: pos.y + rect.top - view.y });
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
      canvas.scrollTo(drag.view.x + origin.x - dx, drag.view.y + origin.y - dy);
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
      drag.snap?.element.classList.remove('snap-target');
      $$('.dragging').forEach(piece => piece.classList.remove('dragging'));
      paintPieces(drag.ghost, '');
      drag.ghost.remove();
      library.classList.remove('delete-hover');
      mobileLibrary.classList.remove('delete-ready', 'delete-hover');
      if (event?.type === 'pointerup') {
        if (drag.deleting) removeBlock(drag.moving[0].id, drag.moving.length);
        else if (drag.inside) dropStack(drag);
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
