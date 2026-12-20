// Keep the connector at a fixed distance from the left, even on wrapped blocks.
function pieceOutline(width, height, kind) {
  const card = kind === 'card';
  const radius = card ? 23 : 11;
  const r = Math.min(radius, height / 2);
  const w = width - 1, h = height - 1;
  const socket = card
    ? 'H42 c10 0 6 14 19 14 h23 c13 0 9 -14 19 -14'
    : 'H24 c7 0 4 9 12 9 h17 c8 0 5 -9 12 -9';
  const top = kind === 'hat' ? 'H18 C31 -20 72 -20 85 1' : socket;
  // The underside uses the same curve in reverse so adjacent pieces lock.
  const tab = card
    ? 'H103 c-10 0 -6 14 -19 14 h-23 c-13 0 -9 -14 -19 -14'
    : 'H65 c-7 0 -4 9 -12 9 h-17 c-8 0 -5 -9 -12 -9';
  return `M1 ${r+1} Q1 1 ${r+1} 1 ${top} H${w-r} Q${w} 1 ${w} ${r+1}
    V${h-r} Q${w} ${h} ${w-r} ${h} ${tab} H${r+1} Q1 ${h} 1 ${h-r} Z`;
}

function outlineSVG(kind = 'layer') {
  return `<svg aria-hidden="true" class="outline" data-kind="${kind}"><path/></svg>`;
}

// The C-shaped block surrounds all following layers in its stack.
const CONTROL_INDENT = 22;
const CONTROL_FOOT = 30;
function drawControl(control) {
  const palette = control.classList.contains('palette-block');
  const w = control.offsetWidth - 1, h = control.offsetHeight - 1;
  const bottom = palette ? h + 59 : control.parentElement.offsetHeight - control.offsetTop - 1;
  const floor = bottom - (palette ? 22 : CONTROL_FOOT);
  const left = CONTROL_INDENT;
  const socket = 'c7 0 4 9 12 9 h17 c8 0 5 -9 12 -9';
  const tab = 'c-7 0 -4 9 -12 9 h-17 c-8 0 -5 -9 -12 -9';
  control.querySelector('.outline path').setAttribute('d', `
    M1 12 Q1 1 12 1 H24 ${socket} H${w-11} Q${w} 1 ${w} 12
    V${h-10} Q${w} ${h} ${w-10} ${h} H${left+65} ${tab}
    H${left+10} Q${left} ${h} ${left} ${h+10} V${floor-10}
    Q${left} ${floor} ${left+10} ${floor} H${left+24} ${socket}
    H${w-10} Q${w} ${floor} ${w} ${floor+10}
    V${bottom-10} Q${w} ${bottom} ${w-10} ${bottom}
    H65 ${tab} H12 Q1 ${bottom} 1 ${bottom-11} Z`);
}

const outlineObserver = new ResizeObserver(entries => {
  const controls = new Set();
  for (const {target, contentRect} of entries) {
    const outline = target.querySelector(':scope > .outline');
    if (!outline || !contentRect.width) continue;
    if (outline.dataset.kind === 'control') {
      controls.add(target);
      continue;
    }
    if (target.parentElement.matches('.stack')) {
      const control = target.parentElement.querySelector('.control-block');
      if (control) controls.add(control);
    }
    outline.firstElementChild.setAttribute('d',
      pieceOutline(target.offsetWidth, target.offsetHeight, outline.dataset.kind));
  }
  controls.forEach(drawControl);
});

function paintPieces(root, html) {
  root.querySelectorAll('.outline').forEach(svg => outlineObserver.unobserve(svg.parentElement));
  root.innerHTML = html;
  root.querySelectorAll('.outline').forEach(svg => outlineObserver.observe(svg.parentElement));
}

// Small illustrations for the three task choices.
const face = `<path d="M-9 -2v2m18-2v2M-3 2q3 4 6 0" stroke-width="3"/>
  <path d="M-14 3h2m24 0h2" stroke="#f5869f" stroke-width="3.5"/>`;
const sparkle = '<path fill="#fffdf6" d="M0 -9Q1 -1 7 0Q1 1 0 9Q-1 1 -7 0Q-1 -1 0 -9Z"/>';
const taskArt = {
  classification: `
    <g transform="translate(31 28)">${sparkle}</g>
    <g transform="translate(143 36) scale(.7)">${sparkle}</g>
    <g transform="translate(87 42) rotate(6)">
      <path fill="#ffe48e" d="M-27 11L-8 -22Q0 -35 8 -22L27 11Q33 23 19 23H-19Q-33 23 -27 11Z"/>
      <g transform="translate(0 5)">${face}</g>
    </g>
    <g transform="translate(54 79) rotate(-9)">
      <rect x="-25" y="-25" width="50" height="50" rx="11" fill="#b9e6ff"/>
      ${face}
    </g>
    <g transform="translate(115 80) rotate(9)">
      <circle r="27" fill="#fffaf4"/>${face}
    </g>`,
  regression: `
    <path d="M27 20v81h123" stroke-width="3.5"/>
    <path d="M40 88L140 21" stroke="#6b53aa" stroke-width="4"/>
    <g fill="#fffdf6"><circle cx="49" cy="66" r="7"/><circle cx="71" cy="83" r="7"/>
      <circle cx="84" cy="45" r="7"/><circle cx="109" cy="63" r="7"/></g>
    <g transform="translate(133 29) rotate(9)">
      <path fill="#ffe48e" d="M-6 -19Q0 -31 6 -19L10 -12L20 -11Q31 -10 23 -1L16 7L18 16Q20 28 9 22L0 17L-9 22Q-20 28 -18 16L-16 7L-23 -1Q-31 -10 -20 -11L-10 -12Z"/>
      <g transform="scale(.8)">${face}</g>
    </g>
    <g transform="translate(50 31) scale(.85)">${sparkle}</g>
    <g transform="translate(139 80) scale(.65)">${sparkle}</g>`,
  image: `
    <g transform="translate(85 60) rotate(-8)">
      <rect x="-47" y="-48" width="94" height="99" rx="10" fill="#fffcf6"/>
      <rect x="-37" y="-38" width="74" height="68" rx="5" fill="#bfdeff"/>
      <path d="M-28 30V-16Q-28 -26 -20 -20L-10 -12Q0 -15 10 -12L20 -20Q28 -26 28 -16V30Z" fill="#ffc47d"/>
      <path d="M-5 -12v6M3 -12v6M-22 6l-10 -3m10 8-10 2M22 6l10 -3m-10 8 10 2"/>
      <g transform="translate(0 6)">${face}</g>
      <path d="M-6 40H6"/>
    </g>
    <g transform="translate(20 41)">${sparkle}</g>
    <g transform="translate(148 25)">${sparkle}</g>
    <g transform="translate(155 48) scale(.55)">${sparkle}</g>`
};
