/* NeuroLab reinforcement learning: three small environments (a gridworld, a gridworld with traps, and
   tic-tac-toe), a policy-gradient trainer that runs in the student's browser (TensorFlow.js, through
   browser-trainer.js), and the pictures in the Test panel.

   The student builds the policy network. In the gridworlds the map is different in every game (new walls,
   traps, start and star), so the network has to learn a general rule, not one map. It sees 14 numbers:
   which way the star is and, for each neighbouring square, whether it is blocked, a trap, or already visited.
   In tic-tac-toe it sees the 9 squares of the board and scores the 9 places it could play.

   Load this file before app.js. */
const NeuroRL = (() => {
  'use strict';

  const STEP_REWARD = -0.02;      // every gridworld move costs a little, so shorter trips score higher
  const GOAL_REWARD = 1, TRAP_REWARD = -1;
  const DEFAULT_EPISODES = 40, DEFAULT_DISCOUNT = 0.97;
  const MOVES = [
    {name: 'up', dr: -1, dc: 0, arrow: '↑'}, {name: 'down', dr: 1, dc: 0, arrow: '↓'},
    {name: 'left', dr: 0, dc: -1, arrow: '←'}, {name: 'right', dr: 0, dc: 1, arrow: '→'}
  ];
  const GRID_WORDING = {thing: 'robot', per: '(one score for each move: up, down, left, right)'};
  const TTT_WORDING = {thing: 'robot', per: '(one score for each square of the board)'};

  const ENVIRONMENTS = {
    gridworld: {
      id: 'gridworld', kind: 'grid', name: 'Small gridworld', size: 6, walls: 8, traps: 0, evalGames: 60,
      inputs: 14, outputs: 4, wording: GRID_WORDING,
      inputWords: 'inputs (which way the star is, and what is around the robot)', outputWords: '4 moves (up, down, left, right)',
      description: 'A 6 × 6 grid. In every game the walls, the star and the robot’s starting square are in new places, so the robot can’t memorize a map. It has to learn a general rule for finding the star. The network gets 14 numbers: how far the star is up/down and left/right, and for each of the 4 neighbouring squares whether it is blocked by a wall or the edge, whether it is a trap, and whether the robot has already been there. It scores the 4 moves. Try one layer first, then add hidden layers!'
    },
    traps: {
      id: 'traps', kind: 'grid', name: 'Gridworld with traps', size: 6, walls: 3, traps: 5, evalGames: 60,
      inputs: 14, outputs: 4, wording: GRID_WORDING,
      inputWords: 'inputs (which way the star is, and what is around the robot)', outputWords: '4 moves (up, down, left, right)',
      description: 'A 6 × 6 grid with 3 walls and 5 traps. Every game has a new layout, so the robot must learn a general rule. Stepping on a trap ends the game with a big penalty. The network gets 14 numbers: how far the star is up/down and left/right, and for each of the 4 neighbouring squares whether it is blocked by a wall or the edge, whether it is a trap, and whether the robot has already been there. It scores the 4 moves.'
    },
    tictactoe: {
      id: 'tictactoe', kind: 'ttt', name: 'Tic-tac-toe', evalGames: 100,
      inputs: 9, outputs: 9, wording: TTT_WORDING,
      inputWords: 'inputs (the 9 squares: 1 = yours, −1 = theirs, 0 = empty)', outputWords: '9 places to play (one for each square)',
      description: 'The robot plays X against a computer player. The computer takes a winning move when it sees one, and otherwise plays a random square. Sometimes the robot goes first and sometimes the computer does. The network sees the 9 squares (1 for the robot’s pieces, −1 for the computer’s, 0 for empty) and gives a score to each of the 9 places to play. Squares that are already taken are ignored. Winning gives +1, losing −1 and a draw 0.'
    }
  };
  const DATASETS = Object.values(ENVIRONMENTS).map(({id, name, description, inputs, outputs, inputWords, outputWords}) =>
    ({id, name, description, inputs, outputs, inputWords, outputWords, rl: true}));

  // ---------------------------------------------------------------- gridworld games
  const maxSteps = map => map.size * 5;                // a game ends after this many moves
  const inside = (map, r, c) => r >= 0 && c >= 0 && r < map.size && c < map.size;
  const sq = (map, r, c) => r * map.size + c;

  function reachable(map) {
    const seen = new Uint8Array(map.size * map.size);
    const stack = [map.start];
    seen[sq(map, ...map.start)] = 1;
    while (stack.length) {
      const [r, c] = stack.pop();
      if (r === map.goal[0] && c === map.goal[1]) return true;
      for (const {dr, dc} of MOVES) {
        const nr = r + dr, nc = c + dc;
        if (!inside(map, nr, nc) || map.wall[sq(map, nr, nc)] || map.trap[sq(map, nr, nc)] || seen[sq(map, nr, nc)]) continue;
        seen[sq(map, nr, nc)] = 1;
        stack.push([nr, nc]);
      }
    }
    return false;
  }

  // A new random map: star and start square far enough apart, walls and traps in new places, and always a safe way through.
  function makeMap(env, random) {
    const n = env.size, cells = [];
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) cells.push([r, c]);
    for (let attempt = 0; attempt < 500; attempt++) {
      for (let i = cells.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [cells[i], cells[j]] = [cells[j], cells[i]];
      }
      const goal = cells[0], start = cells[1];
      if (Math.abs(goal[0] - start[0]) + Math.abs(goal[1] - start[1]) < 3) continue;
      const map = {size: n, goal, start, wall: new Uint8Array(n * n), trap: new Uint8Array(n * n), walls: [], traps: []};
      cells.slice(2, 2 + env.walls).forEach(([r, c]) => { map.wall[sq(map, r, c)] = 1; map.walls.push([r, c]); });
      cells.slice(2 + env.walls, 2 + env.walls + env.traps).forEach(([r, c]) => { map.trap[sq(map, r, c)] = 1; map.traps.push([r, c]); });
      if (reachable(map)) return map;
    }
    return {size: n, goal: [n - 1, n - 1], start: [0, 0], wall: new Uint8Array(n * n), trap: new Uint8Array(n * n), walls: [], traps: []};
  }

  function gridGame(env, random, map = makeMap(env, random)) {
    const [r, c] = map.start;
    return {kind: 'grid', env, map, r, c, steps: 0, done: false, outcome: '', reward: 0, cells: [[r, c]], moves: [], seen: new Set([sq(map, r, c)])};
  }

  // The 14 numbers the network sees: how far the star is (2), then for each of the 4 neighbouring squares (up, down,
  // left, right) whether it is blocked by a wall or the edge, whether it is a trap, and whether the robot was already there.
  function gridObserve(g) {
    const {map, r, c} = g, span = map.size - 1;
    const blocked = [], trap = [], visited = [];
    for (const {dr, dc} of MOVES) {
      const nr = r + dr, nc = c + dc, here = inside(map, nr, nc);
      blocked.push(!here || map.wall[sq(map, nr, nc)] ? 1 : 0);
      trap.push(here && map.trap[sq(map, nr, nc)] ? 1 : 0);
      visited.push(here && g.seen.has(sq(map, nr, nc)) ? 1 : 0);
    }
    return [(map.goal[0] - r) / span, (map.goal[1] - c) / span, ...blocked, ...trap, ...visited];
  }

  function gridStep(g, action, chance = 1) {
    const {map} = g, {dr, dc} = MOVES[action];
    let nr = g.r + dr, nc = g.c + dc;
    if (!inside(map, nr, nc) || map.wall[sq(map, nr, nc)]) { nr = g.r; nc = g.c; }     // an edge or a wall stops the robot
    g.r = nr; g.c = nc; g.steps++;
    g.cells.push([nr, nc]);
    g.moves.push({action, chance});
    let reward = STEP_REWARD;
    if (nr === map.goal[0] && nc === map.goal[1]) { reward = GOAL_REWARD; g.done = true; g.outcome = 'goal'; }
    else if (map.trap[sq(map, nr, nc)]) { reward = TRAP_REWARD; g.done = true; g.outcome = 'trap'; }
    else if (g.steps >= maxSteps(map)) { g.done = true; g.outcome = 'timeout'; }
    g.seen.add(sq(map, nr, nc));
    g.reward += reward;
    return reward;
  }

  // ---------------------------------------------------------------- tic-tac-toe games
  const LINES = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];
  const winnerOf = board => { for (const [a, b, c] of LINES) if (board[a] && board[a] === board[b] && board[a] === board[c]) return board[a]; return 0; };
  const emptyCells = board => board.flatMap((v, i) => v ? [] : [i]);

  // The computer: wins if it can, and otherwise plays a random square.
  function opponentCell(board, random) {
    const empty = emptyCells(board);
    for (const who of [-1]) {
      for (const cell of empty) {
        const copy = board.slice(); copy[cell] = who;
        if (winnerOf(copy) === who) return cell;
      }
    }
    return empty[Math.floor(random() * empty.length)];
  }

  function tttGame(env, random) {
    const g = {kind: 'ttt', env, random, board: new Array(9).fill(0), steps: 0, done: false, outcome: '', reward: 0, log: []};
    if (random() < 0.5) {                               // sometimes the computer goes first
      const cell = opponentCell(g.board, random);
      g.board[cell] = -1;
      g.log.push({who: 'them', cell});
    }
    return g;
  }

  const tttObserve = g => g.board.slice();
  const tttMask = g => g.board.map(v => (v ? 0 : 1));

  function tttStep(g, action, chances) {
    g.board[action] = 1; g.steps++;
    g.log.push({who: 'robot', cell: action, chances});
    if (winnerOf(g.board) === 1) { g.done = true; g.outcome = 'win'; g.reward = 1; return 1; }
    if (!emptyCells(g.board).length) { g.done = true; g.outcome = 'draw'; return 0; }
    const cell = opponentCell(g.board, g.random);
    g.board[cell] = -1;
    g.log.push({who: 'them', cell});
    if (winnerOf(g.board) === -1) { g.done = true; g.outcome = 'loss'; g.reward = -1; return -1; }
    if (!emptyCells(g.board).length) { g.done = true; g.outcome = 'draw'; return 0; }
    return 0;
  }

  const newGame = (env, random) => env.kind === 'ttt' ? tttGame(env, random) : gridGame(env, random);
  const observe = g => g.kind === 'ttt' ? tttObserve(g) : gridObserve(g);
  const maskOf = g => g.kind === 'ttt' ? tttMask(g) : null;
  const stepGame = (g, action, row) => g.kind === 'ttt' ? tttStep(g, action, row) : gridStep(g, action, row[action]);
  const isWin = g => g.outcome === 'goal' || g.outcome === 'win';

  // ---------------------------------------------------------------- playing with a network
  const BLOCKED = -1e9;

  function makeForward(tf, kit, trainable) {
    return (obs, masks) => tf.tidy(() => {
      let scores = kit.forwardAll(trainable, tf.tensor2d(obs), false);
      if (masks) scores = scores.add(tf.tensor2d(masks.map(row => row.map(ok => (ok ? 0 : BLOCKED)))));
      return tf.softmax(scores).arraySync();
    });
  }

  const greedy = row => Math.max(0, row.indexOf(Math.max(...row)));
  const sampler = random => row => {
    let pick = random(), action = 0;
    while (action < row.length - 1 && pick >= row[action]) pick -= row[action++];
    return action;
  };

  // Plays every game at the same time, one move at a time, so the network is asked once per move for all games together.
  function playAll(forward, games, choose, record) {
    let live = games.filter(g => !g.done);
    while (live.length) {
      const obs = live.map(observe), masks = live[0].kind === 'ttt' ? live.map(maskOf) : null;
      const probs = forward(obs, masks);
      live.forEach((g, i) => {
        const action = choose(probs[i]);
        const reward = stepGame(g, action, probs[i]);
        record?.(g, obs[i], masks?.[i], action, reward);
      });
      live = live.filter(g => !g.done);
    }
  }

  function evaluate(env, forward, seeds, kit) {
    const games = seeds.map(seed => { const g = newGame(env, kit.rng(seed)); g.watch = true; return g; });
    playAll(forward, games, greedy);
    const wins = games.filter(isWin).length;
    const steps = games.reduce((total, g) => total + (isWin(g) || env.kind === 'ttt' ? g.steps : maxSteps(g.map)), 0);
    return {success: wins / games.length, steps: steps / games.length};
  }

  // ---------------------------------------------------------------- training
  let current = null;       // the most recently trained robot: {env, built, trainable, forward, seeds}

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
    return {...base, episodes, discount};
  }

  function checkShapes(spec) {
    const env = ENVIRONMENTS[spec.dataset];
    if (!env) return {ok: false, message: 'Pick an environment first.'};
    return BrowserTrainer.checkShapes(spec, [env.inputs], env.outputs, env.wording);
  }

  /* Same events as the other tasks: {type:'epoch'}, then {type:'done'}. Each "round" plays a batch of games with
     the current network, then nudges the network toward the moves that led to more reward (the REINFORCE policy
     gradient). "loss" in the events is the average number of moves per game and "metric" is how often the robot
     reaches the star (or wins at tic-tac-toe), checked on 60 or 100 games the robot has not trained on. */
  async function* train(spec, envId, control) {
    const kit = BrowserTrainer.kit;
    const env = ENVIRONMENTS[envId];
    if (!env) throw new kit.ModelProblem('Pick an environment first.');
    forget();
    BrowserTrainer.forget();
    const tf = await BrowserTrainer.useBackend('table');
    const {epochs, lr, name, decay, momentum, nesterov, episodes, discount} = readSettings(spec);
    const {built} = kit.plan(spec.model, [env.inputs], env.outputs, spec.mode, env.wording);
    const trainable = built.at(-1).isSoftmax ? built.slice(0, -1) : built;     // train on raw scores, like the other tasks
    if (!trainable.length) throw new kit.ModelProblem('Add a layer before the Softmax.');
    built.forEach(item => item.make(tf));
    control.afterBuild?.(built);                                               // test hook
    const forward = makeForward(tf, kit, trainable);
    const seeds = Array.from({length: env.evalGames}, (_, i) => 5000 + i);     // the same test games every round
    const run = {env, built, trainable, forward, seeds, tf};
    const vars = trainable.flatMap(item => item.vars);
    const optimizer = kit.makeOptimizer(tf, name, lr, vars, {decay, momentum, nesterov});
    const random = kit.rng((Math.random() * 2 ** 32) >>> 0);
    const choose = sampler(random);
    const started = performance.now();
    let stopped = false, roundsDone = 0, last = {success: 0, steps: 0};
    try {
      for (let round = 1; round <= epochs; round++) {
        if (control.cancel) return;
        if (control.stop) { stopped = true; break; }
        // 1. Play games on new maps. Moves are chosen at random, but good moves are more likely.
        const games = Array.from({length: episodes}, () => newGame(env, random));
        const obs = [], masks = [], taken = [], tape = new Map(games.map(g => [g, []]));
        const order = [];
        playAll(forward, games, choose, (g, o, m, action, reward) => {
          obs.push(o); if (m) masks.push(m); taken.push(action); order.push(g); tape.get(g).push(reward);
        });
        // The reward that came after each move, discounted.
        const returns = new Map();
        for (const [g, rewards] of tape) {
          const out = new Array(rewards.length);
          let running = 0;
          for (let i = rewards.length - 1; i >= 0; i--) out[i] = running = rewards[i] + discount * running;
          returns.set(g, out);
        }
        const used = new Map(), gains = order.map(g => { const k = used.get(g) ?? 0; used.set(g, k + 1); return returns.get(g)[k]; });
        const totalReward = games.reduce((a, g) => a + g.reward, 0);
        // 2. Learn: make the moves that earned more than usual more likely.
        const mean = gains.reduce((a, b) => a + b, 0) / gains.length;
        const spread = Math.sqrt(gains.reduce((a, b) => a + (b - mean) ** 2, 0) / gains.length) || 1;
        const cost = tf.tidy(() => {
          const x = tf.tensor2d(obs);
          const blocked = masks.length ? tf.tensor2d(masks.map(row => row.map(ok => (ok ? 0 : BLOCKED)))) : null;
          const picked = tf.oneHot(tf.tensor1d(taken, 'int32'), env.outputs).cast('float32');
          const advantage = tf.tensor1d(gains.map(g => (g - mean) / spread));
          return optimizer.minimize(() => {
            let scores = kit.forwardAll(trainable, x, true);
            if (blocked) scores = scores.add(blocked);
            const logp = tf.logSoftmax(scores);
            const chosen = logp.mul(picked).sum(1);
            const entropy = logp.exp().mul(logp.maximum(-30)).sum(1).neg().mean();   // a little extra curiosity
            return chosen.mul(advantage).mean().neg().sub(entropy.mul(0.01));
          });
        });
        const value = cost.dataSync()[0];
        cost.dispose();
        if (!Number.isFinite(value)) throw new kit.ModelProblem('Training diverged (the numbers became NaN). Try a smaller step size.');
        // 3. Check the best moves on test games.
        last = evaluate(env, forward, seeds, kit);
        roundsDone = round;
        yield {type: 'epoch', epoch: round, epochs, loss: last.steps, metric: last.success, val_loss: last.steps, val_metric: last.success,
          average_reward: totalReward / episodes};
        await new Promise(resolve => setTimeout(resolve, window.NEUROLAB_RL_ROUND_MS ?? 30));   // slow enough to watch the graph climb, and to press Stop
      }
      current = run;
      last = evaluate(env, forward, seeds, kit);
      yield {type: 'done', rl: true, env: env.id, examples: seeds, seconds: (performance.now() - started) / 1000,
        loss: last.steps, metric: last.success, stopped, epochs_done: roundsDone, epochs, browser: true};
    } finally {
      optimizer.dispose();
      if (current !== run) try { built.forEach(item => (item.vars || []).forEach(v => v.dispose())); } catch { /* already gone */ }
    }
  }

  // ---------------------------------------------------------------- the pictures
  const CELL = 50, STEP_MS = () => window.NEUROLAB_RL_STEP_MS ?? 380;
  let walkId = 0, playing = null;
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const center = ([r, c]) => [c * CELL + CELL / 2, r * CELL + CELL / 2];
  const place = ([r, c]) => { const [x, y] = center([r, c]); return `translate(${x}px, ${y}px)`; };

  // The robot's chance of each move on every free square of this map.
  function mapArrows(map) {
    const spots = [];
    for (let r = 0; r < map.size; r++) for (let c = 0; c < map.size; c++) {
      if ((r === map.goal[0] && c === map.goal[1]) || map.wall[sq(map, r, c)] || map.trap[sq(map, r, c)]) continue;
      const g = gridGame(current.env, null, map);
      g.r = r; g.c = c;
      spots.push({r, c, g});
    }
    const probs = current.forward(spots.map(s => gridObserve(s.g)), null);
    return spots.map((s, i) => ({r: s.r, c: s.c, row: probs[i]}));
  }

  function gridSVG(g, arrows) {
    const {map, env} = g, parts = [];
    for (let r = 0; r < map.size; r++) for (let c = 0; c < map.size; c++) {
      const goal = r === map.goal[0] && c === map.goal[1], trap = map.trap[sq(map, r, c)], wall = map.wall[sq(map, r, c)];
      const fill = goal ? '#d4f3c8' : trap ? '#ffd3d0' : wall ? '#8b819e' : (r + c) % 2 ? '#f3efff' : '#fffdf8';
      parts.push(`<rect class="rl-cell" x="${c * CELL + 1.5}" y="${r * CELL + 1.5}" width="${CELL - 3}" height="${CELL - 3}" rx="8" fill="${fill}"/>`);
      const [x, y] = center([r, c]);
      if (goal) parts.push(`<path class="rl-goal" transform="translate(${x} ${y})" fill="#ffd84a" d="M0 -16L4.6 -5.5L16 -4.3L7.5 3.3L10 14.5L0 8.7L-10 14.5L-7.5 3.3L-16 -4.3L-4.6 -5.5Z"/>`);
      if (trap) parts.push(`<path class="rl-trap" transform="translate(${x} ${y})" fill="#f2796f" d="M-15 12L-9 -8L-4 4L0 -12L4 4L9 -8L15 12Z"/>`);
    }
    for (const {r, c, row} of arrows || []) {
      const best = row.indexOf(Math.max(...row)), [x, y] = center([r, c]);
      parts.push(`<text class="rl-arrow" x="${x}" y="${y + 8}" text-anchor="middle" opacity="${(0.3 + 0.7 * row[best]).toFixed(2)}">${MOVES[best].arrow}</text>`);
    }
    const [sx, sy] = center(map.start);
    parts.push(`<circle class="rl-start" cx="${sx}" cy="${sy}" r="21"/>`);
    parts.push('<g class="rl-trail"></g>');
    parts.push(`<g class="rl-robot" style="transform:${place(map.start)}">
      <path d="M0 -21V-27" stroke="#2b2438" stroke-width="2.4" stroke-linecap="round"/><circle cy="-29" r="3" fill="#f5869f"/>
      <rect x="-17" y="-20" width="34" height="32" rx="10" fill="#b9e6ff" stroke="#2b2438" stroke-width="2.2"/>
      <path class="rl-eyes" d="M-8 -9v4m16-4v4" stroke="#2b2438" stroke-width="3" stroke-linecap="round"/>
      <path class="rl-mouth" d="M-5 1q5 5 10 0" fill="none" stroke="#2b2438" stroke-width="2.2" stroke-linecap="round"/>
      <path d="M-10 12v5m20-5v5" stroke="#2b2438" stroke-width="3" stroke-linecap="round"/>
    </g>`);
    const things = [map.walls.length && `${map.walls.length} walls`, map.traps.length && `${map.traps.length} traps`].filter(Boolean).join(' and ') || 'no walls or traps';
    return `<svg class="rl-grid" viewBox="-2 -34 ${map.size * CELL + 4} ${map.size * CELL + 38}" role="img"
      aria-label="${escapeHTML(env.name)}: a ${map.size} by ${map.size} grid with ${things}. The robot starts in row ${map.start[0] + 1}, column ${map.start[1] + 1}. The star is in row ${map.goal[0] + 1}, column ${map.goal[1] + 1}.">${parts.join('')}</svg>`;
  }

  // ---- tic-tac-toe board
  const BOARD = 240, TILE = BOARD / 3;
  const tileCenter = cell => [(cell % 3) * TILE + TILE / 2, Math.floor(cell / 3) * TILE + TILE / 2];
  const markSVG = (who, cell) => {
    const [x, y] = tileCenter(cell);
    return who === 'robot'
      ? `<path class="ttt-x" d="M${x - 20} ${y - 20}L${x + 20} ${y + 20}M${x + 20} ${y - 20}L${x - 20} ${y + 20}"/>`
      : `<circle class="ttt-o" cx="${x}" cy="${y}" r="22"/>`;
  };

  function boardSVG(log, chances, clickable) {
    const parts = [];
    for (let cell = 0; cell < 9; cell++) {
      const [x, y] = tileCenter(cell);
      parts.push(`<rect class="ttt-tile${clickable ? ' ttt-click' : ''}" data-cell="${cell}" x="${x - TILE / 2 + 3}" y="${y - TILE / 2 + 3}" width="${TILE - 6}" height="${TILE - 6}" rx="12"/>`);
    }
    for (const {who, cell} of log) parts.push(markSVG(who, cell));
    (chances || []).forEach((chance, cell) => {
      if (!(chance > 0.0005)) return;
      const [x, y] = tileCenter(cell);
      parts.push(`<text class="ttt-chance" x="${x}" y="${y + 6}" text-anchor="middle" opacity="${(0.35 + 0.65 * chance).toFixed(2)}">${Math.round(chance * 100)}%</text>`);
    });
    const board = new Array(9).fill('empty');
    for (const {who, cell} of log) board[cell] = who === 'robot' ? 'X (the robot)' : 'O';
    return `<svg class="ttt-board" viewBox="0 0 ${BOARD} ${BOARD}" role="${clickable ? 'group' : 'img'}"
      aria-label="Tic-tac-toe board, squares 1 to 9 left to right, top to bottom: ${board.map((v, i) => `${i + 1} ${v}`).join(', ')}.">${parts.join('')}</svg>`;
  }

  function render() {
    const host = $('#testFields');
    if (!current || !host) return;
    stopWalk();
    playing = null;
    const env = current.env;
    const title = $('#testInputs h3'), next = $('#nextExample');
    if (title) title.textContent = env.kind === 'ttt' ? 'Watch a game' : 'Watch the robot';
    if (next) next.textContent = 'New game ↻';
    const showing = $('#rlArrows')?.checked ?? false;
    const seed = current.seeds[state.example % current.seeds.length];
    if (env.kind === 'ttt') {
      host.innerHTML = `<div class="rl-stage">
        <div class="ttt-holder" id="tttHolder">${boardSVG([], null, false)}</div>
        <p class="rl-status" id="rlStatus" aria-live="polite">Press Test to watch the robot play X.</p>
        <div class="rl-actions">
          <button type="button" class="rl-replay" id="rlReplay">▶ Watch again</button>
          <button type="button" class="rl-replay" id="rlPlay">🎮 Play against it</button>
          <label class="rl-toggle"><input type="checkbox" id="rlArrows" ${showing ? 'checked' : ''}> Show what the robot likes</label>
        </div>
        <p class="rl-legend">The robot is X. Watching, it plays a computer player; “Play against it” puts you, as O, against the robot itself. With the box checked, each % is how much the robot likes playing on that square.</p>
      </div>`;
      $('#rlPlay').addEventListener('click', startPlay);
    } else {
      const g = gridGame(env, kitRandom(seed));
      host.innerHTML = `<div class="rl-stage">
        ${gridSVG(g, showing ? mapArrows(g.map) : null)}
        <p class="rl-status" id="rlStatus" aria-live="polite">Press Test to watch the robot go.</p>
        <div class="rl-actions">
          <button type="button" class="rl-replay" id="rlReplay">▶ Watch again</button>
          <label class="rl-toggle"><input type="checkbox" id="rlArrows" ${showing ? 'checked' : ''}> Show what the robot learned</label>
        </div>
        <p class="rl-legend">Every game has a new map the robot never trained on. Each arrow is the move the robot likes best on that square. Darker means more sure.</p>
      </div>`;
    }
    $('#rlReplay').addEventListener('click', walk);
    $('#rlArrows').addEventListener('change', () => { if (current.env.kind === 'ttt') walk(); else render(); });
  }

  const kitRandom = seed => BrowserTrainer.kit.rng(seed);
  function stopWalk() { walkId++; }

  // One game from the current seed, always the same one for the same seed.
  function replayGame() {
    const env = current.env, seed = current.seeds[state.example % current.seeds.length];
    const g = newGame(env, kitRandom(seed));
    g.watch = true;
    playAll(current.forward, [g], greedy);
    return g;
  }

  async function walk() {
    if (!current) return;
    if (current.env.kind === 'ttt') return watchTicTacToe();
    render();
    const token = walkId;
    const game = replayGame();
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
    const reward = game.reward.toFixed(2), n = game.steps, steps = `${n} ${n === 1 ? 'step' : 'steps'}`;
    const words = {
      goal: `Reached the star in ${steps}! Reward ${reward}.`,
      trap: `Oops, stepped on a trap after ${steps}. Reward ${reward}.`,
      timeout: `The robot ran out of moves. Reward ${reward}. Try training for more rounds, or add a layer.`
    };
    const text = words[game.outcome] || words.timeout;
    status.textContent = text;
    status.dataset.outcome = game.outcome;
    robot.classList.add(game.outcome === 'goal' ? 'rl-win' : 'rl-lose');
    say(text);
  }

  const RESULT_WORDS = {win: 'The robot won!', loss: 'The computer won this one.', draw: 'It’s a draw.'};

  async function watchTicTacToe() {
    render();
    const token = walkId;
    const game = replayGame();
    const holder = $('#tttHolder'), status = $('#rlStatus');
    const showChances = $('#rlArrows')?.checked;
    if (!holder) return;
    const shown = [];
    status.textContent = 'Here we go…';
    await sleep(250);
    for (const entry of game.log) {
      if (token !== walkId) return;
      if (entry.who === 'robot' && showChances) {
        holder.innerHTML = boardSVG(shown, entry.chances, false);
        status.textContent = 'The robot is thinking…';
        await sleep(STEP_MS() * 2);
        if (token !== walkId) return;
      }
      shown.push(entry);
      holder.innerHTML = boardSVG(shown, null, false);
      status.textContent = entry.who === 'robot' ? `The robot plays square ${entry.cell + 1}.` : `The computer plays square ${entry.cell + 1}.`;
      await sleep(STEP_MS());
    }
    if (token !== walkId) return;
    const text = RESULT_WORDS[game.outcome];
    status.textContent = text;
    status.dataset.outcome = game.outcome === 'win' ? 'goal' : game.outcome === 'loss' ? 'trap' : 'draw';
    say(text);
  }

  // Play against the network: you are O, and the robot always picks the square it likes best.
  function startPlay() {
    if (!current) return;
    walkId++;
    const game = tttGame(current.env, Math.random);
    game.board.fill(0); game.log = [];                       // an empty board: you are O, the robot is X
    playing = {game, log: []};
    if (Math.random() < 0.5) robotReply();                   // sometimes the robot goes first, sometimes you do
    paintPlay();
  }

  function robotReply() {
    const g = playing.game;
    const row = current.forward([tttObserve(g)], [tttMask(g)])[0];
    const cell = greedy(row);
    g.board[cell] = 1; g.steps++;
    playing.log.push({who: 'robot', cell});
    return cell;
  }

  function finishedPlay() {
    const board = playing.game.board, w = winnerOf(board);
    if (w) return w === 1 ? 'win' : 'loss';
    return emptyCells(board).length ? '' : 'draw';
  }

  function paintPlay() {
    const holder = $('#tttHolder'), status = $('#rlStatus');
    if (!holder || !playing) return;
    const result = playing.result ?? '';
    holder.innerHTML = boardSVG(playing.log, null, !result);
    status.dataset.outcome = result === 'win' ? 'trap' : result === 'loss' ? 'goal' : '';
    status.textContent = result ? ({win: 'The robot beat you. Press “Play against it” to try again.', loss: 'You beat the robot! Press “Play against it” to play again.', draw: 'It’s a draw. Press “Play against it” to play again.'})[result]
      : 'You are O and the robot is X. Click a square to play.';
    holder.querySelectorAll('.ttt-click').forEach(tile => {
      const cell = Number(tile.dataset.cell);
      if (playing.game.board[cell]) { tile.classList.remove('ttt-click'); return; }
      tile.addEventListener('click', () => humanMove(cell));
    });
  }

  function humanMove(cell) {
    const g = playing?.game;
    if (!g || playing.result || g.board[cell]) return;
    g.board[cell] = -1;
    playing.log.push({who: 'them', cell});
    let result = finishedPlay();
    if (!result) {
      robotReply();
      result = finishedPlay();
    }
    playing.result = result;
    paintPlay();
  }

  function nextStart() {
    if (!current) return;
    state.example = (state.example + 1) % current.seeds.length;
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
    #testFields .ttt-board { width: 100%; max-width: 260px; height: auto; }
    .ttt-tile { fill: #f3efff; }
    .ttt-click { cursor: pointer; }
    .ttt-click:hover { fill: #e3d9ff; }
    .ttt-x { stroke: #6b53aa; stroke-width: 9; stroke-linecap: round; fill: none; }
    .ttt-o { stroke: #f08a4b; stroke-width: 9; fill: none; }
    .ttt-chance { font: 800 17px system-ui, sans-serif; fill: #2b2438; pointer-events: none; }
    .rl-status[data-outcome="draw"] { color: #7a6a1f; }
    #testFields .ttt-holder { width: 100%; display: flex; justify-content: center; }
    .rl-legend { margin: 0; font-size: 12px; color: var(--muted, #6b6480); text-align: center; }
  `;
  document.head.append(style);

  // Words that change for this task (called whenever a project opens).
  function relabel(taskKey) {
    const rl = taskKey === 'rl';
    const title = $('#testInputs h3'), next = $('#nextExample');
    if (title) title.textContent = rl ? 'Watch the robot' : 'Test inputs';
    if (next) next.textContent = rl ? 'New game ↻' : 'Next example ↻';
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
    const ttt = env?.kind === 'ttt';
    const module = ttt ? 'tictactoe' : 'gridworld';
    const head = ttt
      ? ['', '# Tic-tac-toe: the robot is X. The network sees the 9 squares (1 = robot, -1 = computer, 0 = empty) and scores the 9 places to play.',
        '# Winning gives +1, losing -1, a draw 0. Squares that are already taken are ignored.']
      : ['', `# ${env?.name ?? 'Gridworld'}: a new random map in every game. The network sees 14 numbers: how far the star is, and for each neighbour`,
        '# whether it is blocked, a trap, or already visited. Reaching the star gives +1' + (env?.traps ? ', a trap gives -1' : '') + ', every move costs 0.02.'];
    return [...head,
      `import ${module}`, `env = ${module}.make(${JSON.stringify(spec.dataset)})`,
      `optimizer = torch.optim.${t.optimizer}(model.parameters(), lr=${t.learning_rate}${extras})`,
      '', '# When Train clicked',
      `for round_number in range(${t.epochs}):`,
      `    states, ${ttt ? 'blocks, ' : ''}moves, gains = [], ${ttt ? '[], ' : ''}[], []`,
      `    for game in range(${t.episodes ?? DEFAULT_EPISODES}):          # play some games`,
      '        state, done, rewards = env.reset(), False, []',
      '        while not done:',
      ...(ttt ? ['            blocked = torch.tensor(env.taken())          # squares that are already used',
        '            scores = model(torch.tensor(state)).masked_fill(blocked, -1e9)']
        : ['            scores = model(torch.tensor(state))']),
      '            dist = torch.distributions.Categorical(logits=scores)',
      '            move = dist.sample()                      # good moves are more likely',
      `            states.append(state); ${ttt ? 'blocks.append(blocked); ' : ''}moves.append(move)`,
      '            state, reward, done = env.step(move.item())',
      '            rewards.append(reward)',
      '        returns, total = [], 0',
      '        for reward in reversed(rewards):              # reward that came after each move',
      `            total = reward + ${t.discount ?? DEFAULT_DISCOUNT} * total`,
      '            returns.insert(0, total)',
      '        gains += returns',
      '    gains = torch.tensor(gains)',
      '    advantage = (gains - gains.mean()) / (gains.std() + 1e-8)',
      '    scores = model(torch.tensor(states))' + (ttt ? '.masked_fill(torch.stack(blocks), -1e9)' : ''),
      '    log_probs = torch.log_softmax(scores, dim=1)',
      '    chosen = log_probs[range(len(moves)), torch.stack(moves)]',
      '    loss = -(chosen * advantage).mean()',
      '    optimizer.zero_grad()', '    loss.backward()', '    optimizer.step()'];
  }

  return {
    ENVIRONMENTS, DATASETS, icon, art, DEFAULT_EPISODES, DEFAULT_DISCOUNT,
    train, checkShapes, forget, render, walk, nextStart, stopWalk, relabel, pythonLines,
    current: () => current, _internals: {makeMap, gridGame, tttGame, playAll, evaluate, reachable, opponentCell}
  };
})();