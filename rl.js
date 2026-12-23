/* NeuroLab reinforcement learning: two small gridworlds, a policy-gradient trainer that runs in the
   student's browser (TensorFlow.js, through browser-trainer.js), and the robot picture in the Test panel.

   The student builds the policy network. It sees which of the 25 squares the robot is standing on
   (25 inputs, one per square) and scores the 4 moves: up, down, left, right.

   Load this file before app.js. */
const NeuroRL = (() => {
  'use strict';

  const STEP_REWARD = -0.02;      // every move costs a little, so shorter trips score higher
  const GOAL_REWARD = 1, TRAP_REWARD = -1;
  const DEFAULT_EPISODES = 30, DEFAULT_DISCOUNT = 0.97;
  const MOVES = [
    {name: 'up', dr: -1, dc: 0, arrow: '↑'}, {name: 'down', dr: 1, dc: 0, arrow: '↓'},
    {name: 'left', dr: 0, dc: -1, arrow: '←'}, {name: 'right', dr: 0, dc: 1, arrow: '→'}
  ];
  const WORDING = {thing: 'robot', per: '(one score for each move: up, down, left, right)'};
  const INPUTS = 2;               // the robot's row and column, each scaled to between -1 and 1

  const ENVIRONMENTS = {
    gridworld: {
      id: 'gridworld', name: 'Small gridworld', size: 6, start: [0, 0], goal: [5, 5], traps: [],
      walls: [[1, 3], [2, 3], [3, 3], [4, 3], [5, 3]],
      description: 'A 6 × 6 grid with a wall in the way. The robot has to reach the star in the bottom-right corner, but a wall splits the grid and the only gap is at the very top. It starts on a random square. The network is told only the robot’s row and column (two numbers) and scores the four moves: up, down, left and right. A single layer can’t learn a detour, so add hidden layers!'
    },
    traps: {
      id: 'traps', name: 'Gridworld with traps', size: 7, start: [0, 0], goal: [6, 6],
      walls: [], randomTraps: 8,
      traps: [[0, 2], [1, 4], [2, 1], [2, 3], [3, 5], [4, 2], [4, 4], [5, 1]],
      description: 'A 7 × 7 grid with 8 traps. Stepping on a trap ends the game with a big penalty, so the robot has to learn a winding route around them. The network only sees the robot’s row and column, so it needs hidden layers to remember where the traps are. Turn on “Random traps” in the orange block to move the traps every time you train.'
    }
  };
  const DATASETS = Object.values(ENVIRONMENTS).map(({id, name, description}) =>
    ({id, name, description, inputs: INPUTS, outputs: MOVES.length, rl: true}));

  // ---------------------------------------------------------------- the game
  const at = (list, r, c) => list.some(([tr, tc]) => tr === r && tc === c);
  const isGoal = (env, r, c) => env.goal[0] === r && env.goal[1] === c;
  const isTrap = (env, r, c) => at(env.traps, r, c);
  const isWall = (env, r, c) => at(env.walls, r, c);
  const square = (env, r, c) => r * env.size + c;
  const maxSteps = env => env.size * 5;               // a game ends after this many moves
  const observe = (env, r, c) => [2 * r / (env.size - 1) - 1, 2 * c / (env.size - 1) - 1];

  function move(env, r, c, action) {
    const {dr, dc} = MOVES[action];
    let nr = Math.min(env.size - 1, Math.max(0, r + dr)), nc = Math.min(env.size - 1, Math.max(0, c + dc));   // the edge stops the robot
    if (isWall(env, nr, nc)) { nr = r; nc = c; }                                                              // so does a wall
    if (isGoal(env, nr, nc)) return {r: nr, c: nc, reward: GOAL_REWARD, done: true, outcome: 'goal'};
    if (isTrap(env, nr, nc)) return {r: nr, c: nc, reward: TRAP_REWARD, done: true, outcome: 'trap'};
    return {r: nr, c: nc, reward: STEP_REWARD, done: false, outcome: ''};
  }

  function startSquares(env) {
    const squares = [];
    for (let r = 0; r < env.size; r++) for (let c = 0; c < env.size; c++) {
      if (!isGoal(env, r, c) && !isTrap(env, r, c) && !isWall(env, r, c)) squares.push([r, c]);
    }
    return squares;
  }

  // Can the robot get to the star from every free square?
  function solvable(env) {
    const seen = new Set([square(env, ...env.goal)]);
    const queue = [env.goal];
    while (queue.length) {
      const [r, c] = queue.pop();
      for (const {dr, dc} of MOVES) {
        const nr = r + dr, nc = c + dc;
        if (nr < 0 || nc < 0 || nr >= env.size || nc >= env.size) continue;
        if (isTrap(env, nr, nc) || isWall(env, nr, nc) || seen.has(square(env, nr, nc))) continue;
        seen.add(square(env, nr, nc));
        queue.push([nr, nc]);
      }
    }
    return seen.size === startSquares(env).length + 1;
  }

  // The same grid with the traps in new places (every free square can still reach the star).
  function shuffled(env, random) {
    const cells = [];
    for (let r = 0; r < env.size; r++) for (let c = 0; c < env.size; c++) {
      if (!isGoal(env, r, c) && !isWall(env, r, c) && !(r === env.start[0] && c === env.start[1])) cells.push([r, c]);
    }
    for (let attempt = 0; attempt < 200; attempt++) {
      for (let i = cells.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [cells[i], cells[j]] = [cells[j], cells[i]];
      }
      const copy = {...env, traps: cells.slice(0, env.randomTraps)};
      if (solvable(copy)) return copy;
    }
    return env;
  }

  // What the robot does if it always picks its best-scoring move. `probs` holds, for each square of
  // the grid, the chance the policy gives each move.
  function greedyGame(env, probs, start) {
    let [r, c] = start;
    const cells = [[r, c]], moves = [];
    const seen = new Set([square(env, r, c)]);
    let reward = 0, outcome = 'timeout';
    for (let step = 0; step < maxSteps(env); step++) {
      const row = probs[square(env, r, c)];
      const action = row.indexOf(Math.max(...row));
      const next = move(env, r, c, action);
      moves.push({action, chance: row[action]});
      reward += next.reward;
      [r, c] = [next.r, next.c];
      cells.push([r, c]);
      if (next.done) { outcome = next.outcome; break; }
      // The best move depends only on the square, so coming back to a square means going around in circles.
      if (seen.has(square(env, r, c))) { outcome = 'stuck'; break; }
      seen.add(square(env, r, c));
    }
    return {cells, moves, reward, outcome, steps: cells.length - 1};
  }

  function evaluate(env, probs) {
    const starts = startSquares(env);
    let wins = 0, steps = 0;
    for (const start of starts) {
      const game = greedyGame(env, probs, start);
      if (game.outcome === 'goal') { wins++; steps += game.steps; } else steps += maxSteps(env);
    }
    return {success: wins / starts.length, steps: steps / starts.length};
  }

  // ---------------------------------------------------------------- training
  let current = null;       // the most recently trained robot: {env, built, trainable, probs, starts}

  function forget() {
    stopWalk();
    if (!current) return;
    try { current.built.forEach(item => (item.vars || []).forEach(v => v.dispose())); } catch { /* already gone */ }
    current = null;
  }

  function readSettings(spec) {
    const kit = BrowserTrainer.kit;
    const base = kit.validateTraining(spec.training || {}, false);
    const episodes = Math.trunc(Number(spec.training?.episodes ?? DEFAULT_EPISODES));
    const discount = Number(spec.training?.discount ?? DEFAULT_DISCOUNT);
    if (!(episodes >= 1 && episodes <= 200)) throw new kit.ModelProblem('Games per round must be between 1 and 200.');
    if (!(discount >= 0 && discount <= 1)) throw new kit.ModelProblem('Discount must be between 0 and 1.');
    return {...base, episodes, discount, randomTraps: !!spec.training?.random_traps};
  }

  function checkShapes(spec) {
    return BrowserTrainer.checkShapes(spec, [INPUTS], MOVES.length, WORDING);
  }

  /* Same events as the other tasks: {type:'progress'}, {type:'epoch'}, then {type:'done'}.
     Each "round" plays a batch of games with the current network, then nudges the network toward the moves that
     led to more reward (the REINFORCE policy gradient). "loss" in the events is the number of steps the best
     moves need on average and "metric" is how often the robot reaches the goal. */
  async function* train(spec, envId, control) {
    const kit = BrowserTrainer.kit;
    let env = ENVIRONMENTS[envId];
    if (!env) throw new kit.ModelProblem('Pick an environment first.');
    forget();
    BrowserTrainer.forget();
    const tf = await BrowserTrainer.useBackend('table');
    const {epochs, lr, name, decay, momentum, nesterov, episodes, discount, randomTraps} = readSettings(spec);
    if (randomTraps && env.randomTraps) env = shuffled(env, kit.rng((Math.random() * 2 ** 32) >>> 0));   // new traps every time you train
    const {built} = kit.plan(spec.model, [INPUTS], MOVES.length, spec.mode, WORDING);
    const trainable = built.at(-1).isSoftmax ? built.slice(0, -1) : built;     // train on raw scores, like the other tasks
    if (!trainable.length) throw new kit.ModelProblem('Add a layer before the Softmax.');
    built.forEach(item => item.make(tf));
    control.afterBuild?.(built);                                               // test hook
    const run = {env, built, trainable};
    const vars = trainable.flatMap(item => item.vars);
    const optimizer = kit.makeOptimizer(tf, name, lr, vars, {decay, momentum, nesterov});
    const random = kit.rng(7);
    const starts = startSquares(env);
    const started = performance.now();
    let stopped = false, roundsDone = 0, last = {success: 0, steps: maxSteps(env)};
    const everySquare = tf.keep(tf.tensor2d(Array.from({length: env.size * env.size}, (_, i) => observe(env, Math.floor(i / env.size), i % env.size))));
    const table = () => tf.tidy(() => tf.softmax(kit.forwardAll(trainable, everySquare, false)).arraySync());
    try {
      for (let round = 1; round <= epochs; round++) {
        if (control.cancel) return;
        if (control.stop) { stopped = true; break; }
        // 1. Play games. Moves are chosen at random, but good moves are more likely.
        const probs = table();
        const seen = [], taken = [], gains = [];
        let totalReward = 0;
        for (let game = 0; game < episodes; game++) {
          let [r, c] = starts[Math.floor(random() * starts.length)];
          const squares = [], actions = [], rewards = [];
          for (let step = 0; step < maxSteps(env); step++) {
            const row = probs[square(env, r, c)];
            let pick = random(), action = 0;
            while (action < MOVES.length - 1 && pick >= row[action]) pick -= row[action++];
            const next = move(env, r, c, action);
            squares.push(square(env, r, c)); actions.push(action); rewards.push(next.reward);
            [r, c] = [next.r, next.c];
            if (next.done) break;
          }
          let running = 0;                                   // reward that came after each move, discounted
          const returns = new Array(rewards.length);
          for (let i = rewards.length - 1; i >= 0; i--) returns[i] = running = rewards[i] + discount * running;
          seen.push(...squares); taken.push(...actions); gains.push(...returns);
          totalReward += rewards.reduce((a, b) => a + b, 0);
        }
        // 2. Learn: make the moves that earned more than usual more likely.
        const mean = gains.reduce((a, b) => a + b, 0) / gains.length;
        const spread = Math.sqrt(gains.reduce((a, b) => a + (b - mean) ** 2, 0) / gains.length) || 1;
        const cost = tf.tidy(() => {
          const x = tf.gather(everySquare, tf.tensor1d(seen, 'int32'));
          const picked = tf.oneHot(tf.tensor1d(taken, 'int32'), MOVES.length).cast('float32');
          const advantage = tf.tensor1d(gains.map(g => (g - mean) / spread));
          return optimizer.minimize(() => {
            const logp = tf.logSoftmax(kit.forwardAll(trainable, x, true));
            const chosen = logp.mul(picked).sum(1);
            const entropy = logp.exp().mul(logp).sum(1).neg().mean();   // a little extra curiosity
            return chosen.mul(advantage).mean().neg().sub(entropy.mul(0.01));
          });
        });
        const value = cost.dataSync()[0];
        cost.dispose();
        if (!Number.isFinite(value)) throw new kit.ModelProblem('Training diverged (the numbers became NaN). Try a smaller step size.');
        // 3. Check how the best moves do from every starting square.
        last = evaluate(env, table());
        roundsDone = round;
        yield {type: 'epoch', epoch: round, epochs, loss: last.steps, metric: last.success, val_loss: last.steps, val_metric: last.success,
          average_reward: totalReward / episodes};
        await new Promise(resolve => setTimeout(resolve, window.NEUROLAB_RL_ROUND_MS ?? 30));   // slow enough to watch the graph climb, and to press Stop
      }
      run.probs = table();
      run.starts = [env.start, ...starts.filter(([r, c]) => !(r === env.start[0] && c === env.start[1]))];
      run.shuffledTraps = env !== ENVIRONMENTS[envId];
      current = run;
      last = evaluate(env, run.probs);
      yield {type: 'done', rl: true, env: env.id, shuffledTraps: run.shuffledTraps, examples: run.starts, seconds: (performance.now() - started) / 1000,
        loss: last.steps, metric: last.success, stopped, epochs_done: roundsDone, epochs, browser: true};
    } finally {
      optimizer.dispose();
      everySquare.dispose();
      if (current !== run) try { built.forEach(item => (item.vars || []).forEach(v => v.dispose())); } catch { /* already gone */ }
    }
  }

  // ---------------------------------------------------------------- the robot picture
  const CELL = 50, STEP_MS = () => window.NEUROLAB_RL_STEP_MS ?? 380;
  let walkId = 0;
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const center = ([r, c]) => [c * CELL + CELL / 2, r * CELL + CELL / 2];
  const place = ([r, c]) => { const [x, y] = center([r, c]); return `translate(${x}px, ${y}px)`; };

  function gridSVG(env, start, probs, showArrows) {
    const parts = [];
    for (let r = 0; r < env.size; r++) for (let c = 0; c < env.size; c++) {
      const goal = isGoal(env, r, c), trap = isTrap(env, r, c), wall = isWall(env, r, c);
      const fill = goal ? '#d4f3c8' : trap ? '#ffd3d0' : wall ? '#8b819e' : (r + c) % 2 ? '#f3efff' : '#fffdf8';
      parts.push(`<rect class="rl-cell" x="${c * CELL + 1.5}" y="${r * CELL + 1.5}" width="${CELL - 3}" height="${CELL - 3}" rx="8" fill="${fill}"/>`);
      const [x, y] = center([r, c]);
      if (goal) parts.push(`<path class="rl-goal" transform="translate(${x} ${y})" fill="#ffd84a" d="M0 -16L4.6 -5.5L16 -4.3L7.5 3.3L10 14.5L0 8.7L-10 14.5L-7.5 3.3L-16 -4.3L-4.6 -5.5Z"/>`);
      if (trap) parts.push(`<path class="rl-trap" transform="translate(${x} ${y})" fill="#f2796f" d="M-15 12L-9 -8L-4 4L0 -12L4 4L9 -8L15 12Z"/>`);
      if (showArrows && !goal && !trap && !wall) {
        const row = probs[square(env, r, c)], best = row.indexOf(Math.max(...row));
        parts.push(`<text class="rl-arrow" x="${x}" y="${y + 8}" text-anchor="middle" opacity="${(0.3 + 0.7 * row[best]).toFixed(2)}">${MOVES[best].arrow}</text>`);
      }
    }
    const [sx, sy] = center(start);
    parts.push(`<circle class="rl-start" cx="${sx}" cy="${sy}" r="21"/>`);
    parts.push('<g class="rl-trail"></g>');
    parts.push(`<g class="rl-robot" style="transform:${place(start)}">
      <path d="M0 -21V-27" stroke="#2b2438" stroke-width="2.4" stroke-linecap="round"/><circle cy="-29" r="3" fill="#f5869f"/>
      <rect x="-17" y="-20" width="34" height="32" rx="10" fill="#b9e6ff" stroke="#2b2438" stroke-width="2.2"/>
      <path class="rl-eyes" d="M-8 -9v4m16-4v4" stroke="#2b2438" stroke-width="3" stroke-linecap="round"/>
      <path class="rl-mouth" d="M-5 1q5 5 10 0" fill="none" stroke="#2b2438" stroke-width="2.2" stroke-linecap="round"/>
      <path d="M-10 12v5m20-5v5" stroke="#2b2438" stroke-width="3" stroke-linecap="round"/>
    </g>`);
    return `<svg class="rl-grid" viewBox="-2 -34 ${env.size * CELL + 4} ${env.size * CELL + 38}" role="img"
      aria-label="${escapeHTML(env.name)}: a ${env.size} by ${env.size} grid with ${env.traps.length ? env.traps.length + ' traps' : 'no traps'}. The robot starts in row ${start[0] + 1}, column ${start[1] + 1}.">${parts.join('')}</svg>`;
  }

  function render() {
    const host = $('#testFields');
    if (!current || !host) return;
    const start = current.starts[state.example % current.starts.length];
    const arrows = $('#rlArrows')?.checked ?? false;
    stopWalk();
    host.innerHTML = `<div class="rl-stage">
      ${gridSVG(current.env, start, current.probs, arrows)}
      <p class="rl-status" id="rlStatus" aria-live="polite">Press Test to watch the robot go.</p>
      <div class="rl-actions">
        <button type="button" class="rl-replay" id="rlReplay">▶ Watch again</button>
        <label class="rl-toggle"><input type="checkbox" id="rlArrows" ${arrows ? 'checked' : ''}> Show what the robot learned</label>
      </div>
      <p class="rl-legend">Each arrow is the move the robot likes best on that square. Darker means more sure.${current.shuffledTraps ? ' The traps were shuffled for this training run. Train again to shuffle them.' : ''}</p>
    </div>`;
    $('#rlReplay').addEventListener('click', walk);
    $('#rlArrows').addEventListener('change', render);
  }

  function stopWalk() { walkId++; }

  async function walk() {
    if (!current) return;
    render();
    const token = walkId;
    const {env, probs} = current;
    const start = current.starts[state.example % current.starts.length];
    const game = greedyGame(env, probs, start);
    const robot = $('.rl-robot'), trail = $('.rl-trail'), status = $('#rlStatus');
    if (!robot) return;
    status.textContent = 'Here we go…';
    await sleep(250);
    for (let i = 1; i < game.cells.length; i++) {
      if (token !== walkId) return;
      const [x, y] = center(game.cells[i - 1]);
      trail.insertAdjacentHTML('beforeend', `<circle class="rl-dot" cx="${x}" cy="${y}" r="4"/>`);
      robot.style.transform = place(game.cells[i]);
      status.textContent = `Step ${i}: ${MOVES[game.moves[i - 1].action].name}`;
      await sleep(STEP_MS());
    }
    if (token !== walkId) return;
    const reward = game.reward.toFixed(2);
    const words = {
      goal: `Reached the star in ${game.steps} ${game.steps === 1 ? 'step' : 'steps'}! Reward ${reward}.`,
      trap: `Oops, stepped on a trap after ${game.steps} ${game.steps === 1 ? 'step' : 'steps'}. Reward ${reward}.`,
      stuck: `The robot got stuck going in circles. Reward ${reward}. Try training for more rounds.`,
      timeout: `The robot ran out of moves. Reward ${reward}. Try training for more rounds.`
    };
    status.textContent = words[game.outcome];
    status.dataset.outcome = game.outcome;
    robot.classList.add(game.outcome === 'goal' ? 'rl-win' : 'rl-lose');
    say(words[game.outcome]);
    walk.last = game;
  }

  function nextStart() {
    if (!current) return;
    state.example = (state.example + 1) % current.starts.length;
    render();
    walk();
  }

  // ---------------------------------------------------------------- pieces for the rest of the page
  // Small illustration for the task card: the robot, a star, and a trap on a little grid.
  const art = (() => {
    const cells = [];
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
      const trap = r === 1 && c === 1;
      cells.push(`<rect x="${-50 + c * 34}" y="${-50 + r * 34}" width="30" height="30" rx="7" fill="${trap ? '#ffc4bf' : (r + c) % 2 ? '#eee6ff' : '#fffcf6'}"/>`);
    }
    return `<g transform="translate(85 62)">${cells.join('')}
      <path fill="#f2796f" transform="translate(-0 0)" d="M-9 8L-5 -6L-2 2L0 -8L2 2L5 -6L9 8Z"/>
      <path fill="#ffe48e" transform="translate(34 34)" d="M0 -11L3.2 -3.6L11 -2.9L5.2 2.3L7 10L0 6L-7 10L-5.2 2.3L-11 -2.9L-3.2 -3.6Z"/>
      <g transform="translate(-34 -34)"><rect x="-11" y="-10" width="22" height="20" rx="6" fill="#b9e6ff"/>
        <path d="M-5 -4v3m10-3v3M-3 3q3 3 6 0" stroke-width="2.4"/><path d="M0 -10v-5" stroke-width="2.4"/></g>
      <path d="M-24 -34H-4V-2M-4 8V34H17" stroke-dasharray="4 5" stroke-width="2.6" fill="none"/></g>
    <g transform="translate(24 30)"><path fill="#fffdf6" d="M0 -9Q1 -1 7 0Q1 1 0 9Q-1 1 -7 0Q-1 -1 0 -9Z"/></g>
    <g transform="translate(148 24) scale(.65)"><path fill="#fffdf6" d="M0 -9Q1 -1 7 0Q1 1 0 9Q-1 1 -7 0Q-1 -1 0 -9Z"/></g>`;
  })();
  if (typeof taskArt !== 'undefined') taskArt.rl = art;

  const icon = '<svg viewBox="0 0 24 24"><rect x="5" y="8" width="14" height="11" rx="3"/><path d="M12 8V4M9 13h.01M15 13h.01M9 16.5h6"/></svg>';

  // The task chooser has room for four cards in a row; the lab panel shows the robot.
  const style = document.createElement('style');
  style.textContent = `
    @media (min-width: 900px) {
      .task-modal:has(.task-options > :nth-child(4)) { width: min(1180px, 100%); }
      .task-options:has(> :nth-child(4)) { grid-template-columns: repeat(4, 1fr); }
    }
    @media (min-width: 791px) and (max-width: 899px) {
      .task-options:has(> :nth-child(4)) { grid-template-columns: repeat(2, 1fr); }
    }
    #testFields .rl-stage { grid-column: 1 / -1; display: flex; flex-direction: column; align-items: center; gap: 8px; width: 100%; }
    #testFields .rl-grid { width: 100%; max-width: 300px; height: auto; overflow: visible; }
    .rl-arrow { font: 700 22px system-ui, sans-serif; fill: #6b53aa; pointer-events: none; }
    .rl-start { fill: none; stroke: #6b53aa; stroke-width: 2; stroke-dasharray: 3 4; opacity: .55; }
    .rl-dot { fill: #6b53aa; opacity: .35; }
    .rl-robot { transition: transform .32s cubic-bezier(.4, 0, .2, 1); }
    .rl-robot.rl-win { animation: rl-hop .5s ease 2; }
    .rl-robot.rl-lose { animation: rl-shake .4s ease 2; }
    @keyframes rl-hop { 50% { translate: 0 -10px; } }
    @keyframes rl-shake { 25% { translate: -4px 0; } 75% { translate: 4px 0; } }
    @media (prefers-reduced-motion: reduce) { .rl-robot { transition: none; } .rl-robot.rl-win, .rl-robot.rl-lose { animation: none; } }
    .rl-status { margin: 0; min-height: 1.4em; font-weight: 700; text-align: center; }
    .rl-status[data-outcome="goal"] { color: #1f7a3a; }
    .rl-status[data-outcome="trap"], .rl-status[data-outcome="stuck"], .rl-status[data-outcome="timeout"] { color: #b3392f; }
    .rl-actions { display: flex; flex-wrap: wrap; gap: 8px 16px; align-items: center; justify-content: center; }
    #testFields .rl-replay { font: inherit; font-weight: 700; padding: 6px 14px; border-radius: 999px; border: 2px solid var(--ink, #2b2438); background: #fff; cursor: pointer; }
    #testFields label.rl-toggle { color: var(--ink, #2b2438); display: inline-flex; flex-direction: row; gap: 6px; align-items: center; font-size: 14px; font-weight: 600; cursor: pointer; width: auto; }
    #testFields .rl-toggle input { width: auto; margin: 0; }
    .rl-legend { margin: 0; font-size: 12px; color: var(--muted, #6b6480); text-align: center; }
  `;
  document.head.append(style);

  // Words that change for this task (called whenever a project opens).
  function relabel(taskKey) {
    const rl = taskKey === 'rl';
    const title = $('#testInputs h3'), next = $('#nextExample');
    if (title) title.textContent = rl ? 'Watch the robot' : 'Test inputs';
    if (next) next.textContent = rl ? 'New start ↻' : 'Next example ↻';
    const loss = $('#metricGrid div:nth-child(2) span');
    if (loss) loss.textContent = rl ? 'Avg. steps' : 'Final loss';
    const option = $('#chartMetric')?.options[0];
    if (option) option.textContent = rl ? 'Avg. steps' : 'Loss';
    const time = $('#metricGrid div:nth-child(3) span');
    if (time) time.textContent = 'Training time';
  }

  function pythonLines(spec) {
    const t = spec.training, env = ENVIRONMENTS[spec.dataset];
    const extras = [['weight_decay', t.weight_decay], ['momentum', t.momentum], ['nesterov', t.nesterov]]
      .filter(([, value]) => value).map(([key, value]) => `, ${key}=${JSON.stringify(value)}`).join('');
    return ['', `# ${env?.name ?? 'Gridworld'}: ${env?.size ?? 7} x ${env?.size ?? 7} squares, 4 moves (up, down, left, right)`,
      '# Reaching the star gives +1' + (env?.traps.length ? ', a trap gives -1' : '') + ', every move costs 0.02.',
      'import gridworld', `env = gridworld.make(${JSON.stringify(spec.dataset)}${t.random_traps && env?.randomTraps ? ', random_traps=True' : ''})` + (t.random_traps && env?.randomTraps ? '     # new traps every time you train' : ''),
      `optimizer = torch.optim.${t.optimizer}(model.parameters(), lr=${t.learning_rate}${extras})`,
      '', '# When Train is clicked',
      `for round_number in range(${t.epochs}):`,
      '    states, moves, gains = [], [], []',
      `    for game in range(${t.episodes ?? DEFAULT_EPISODES}):          # play some games`,
      '        state, done, rewards = env.reset(), False, []',
      '        while not done:',
      '            scores = model(torch.tensor(state))',
      '            dist = torch.distributions.Categorical(logits=scores)',
      '            move = dist.sample()                      # good moves are more likely',
      '            states.append(state); moves.append(move)',
      '            state, reward, done = env.step(move.item())',
      '            rewards.append(reward)',
      '        returns, total = [], 0',
      '        for reward in reversed(rewards):              # reward that came after each move',
      `            total = reward + ${t.discount ?? DEFAULT_DISCOUNT} * total`,
      '            returns.insert(0, total)',
      '        gains += returns',
      '    gains = torch.tensor(gains)',
      '    advantage = (gains - gains.mean()) / (gains.std() + 1e-8)',
      '    scores = model(torch.tensor(states))',
      '    log_probs = torch.log_softmax(scores, dim=1)',
      '    chosen = log_probs[range(len(moves)), torch.stack(moves)]',
      '    loss = -(chosen * advantage).mean()',
      '    optimizer.zero_grad()', '    loss.backward()', '    optimizer.step()'];
  }

  return {
    ENVIRONMENTS, DATASETS, INPUTS, MOVES, shuffled, solvable, icon, art, WORDING, DEFAULT_EPISODES, DEFAULT_DISCOUNT,
    train, checkShapes, forget, render, walk, nextStart, stopWalk, relabel, pythonLines,
    current: () => current, _internals: {greedyGame, evaluate, startSquares, move}
  };
})();