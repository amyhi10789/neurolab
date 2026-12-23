/* Study helper chat, bottom-left of the workspace. Needs training.js (postJSON, BackendError)
   and app.js (state, modelJSON). Adds its own styles and markup. Chats are never saved. */
(function () {
  const workspace = document.querySelector('.workspace');
  if (!workspace) return;

  const css = document.createElement('style');
  css.textContent = `
.chat-launch { position: absolute; left: 20px; bottom: 20px; z-index: 6; display: inline-flex; align-items: center; gap: 7px;
  padding: 9px 15px; border-radius: 999px; background: #7756b4; color: #fff; border: 1px solid #654399;
  font-size: 13px; font-weight: 850; box-shadow: 0 3px 12px #392f4430; cursor: pointer }
.chat-launch:hover { background: #67439e }
.chat-launch svg { width: 17px; height: 17px }
.chat-panel { position: absolute; left: 20px; bottom: 68px; z-index: 6; width: min(340px, calc(100% - 40px));
  height: min(430px, calc(100% - 100px)); display: flex; flex-direction: column; overflow: hidden;
  background: #fff; border: 1px solid var(--line); border-radius: 18px; box-shadow: 0 8px 28px #3726412e }
.chat-head { display: flex; align-items: center; justify-content: space-between; padding: 11px 14px;
  background: var(--mist); color: var(--violet); font-weight: 900 }
.chat-head button { width: 26px; height: 26px; border-radius: 50%; font-size: 18px; line-height: 1; color: var(--violet) }
.chat-head button:hover { background: #e7dcff }
.chat-head .chat-resize { width: auto; margin-left: auto; margin-right: 6px; padding: 0 9px; background: white; border: 1px solid #c8bce1; font-size: 12px; font-weight: 800; cursor: nesw-resize; touch-action: none; user-select: none }
.chat-panel { overflow-y: auto }
.chat-log { flex: 1; overflow: auto; display: flex; flex-direction: column; gap: 8px; padding: 12px 12px 6px; scrollbar-width: thin }
.chat-msg { max-width: 88%; padding: 8px 11px; border-radius: 14px; font-size: 13px; font-weight: 700; line-height: 1.4;
  white-space: pre-wrap; overflow-wrap: anywhere }
.chat-msg.bot { align-self: flex-start; background: #f7f2ff; border: 1px solid #e3d9f6 }
.chat-msg.me { align-self: flex-end; background: #7756b4; color: #fff }
.chat-msg.err { align-self: flex-start; background: #fff0f4; border: 1px solid #f0c4d0; color: #a53050 }
.chat-msg.wait { color: var(--muted) }
.chat-suggest { display: flex; flex-wrap: wrap; gap: 6px; padding: 0 12px 8px }
.chat-suggest button { padding: 5px 10px; border-radius: 999px; border: 1px solid #d8cfe4; background: #fff; color: var(--violet); font-size: 12px; font-weight: 800 }
.chat-suggest button:hover { background: var(--mist) }
.chat-form { display: flex; gap: 6px; padding: 8px 12px; border-top: 1px solid var(--line) }
.chat-form input { flex: 1; min-width: 0; padding: 8px 10px; border: 1px solid #d8cfe4; border-radius: 11px; font-size: 13px; font-weight: 700 }
.chat-form button { padding: 0 13px; border-radius: 11px; background: #7756b4; color: #fff; font-size: 13px; font-weight: 850 }
.chat-form button:disabled { opacity: .5 }
.chat-note { padding: 0 12px 9px; font-size: 10.5px; color: var(--muted); line-height: 1.35 }
@media (prefers-reduced-motion: no-preference) { .chat-panel { animation: chat-in .15s ease-out } }
@keyframes chat-in { from { opacity: 0; transform: translateY(6px) } }`;
  document.head.append(css);

  workspace.insertAdjacentHTML('beforeend', `
    <section class="chat-panel" id="chatPanel" hidden aria-label="Ask for help">
      <div class="chat-head"><span>Ask for help</span>
        <button type="button" class="chat-resize" id="chatResize" aria-label="Resize chat. Use arrow keys to adjust." title="Drag to resize, or use the arrow keys">↗ Resize</button>
        <button type="button" id="chatClose" aria-label="Close help chat">×</button></div>
      <div class="chat-log" id="chatLog" role="log" aria-live="polite"></div>
      <div class="chat-suggest" id="chatSuggest"></div>
      <form class="chat-form" id="chatForm">
        <input id="chatInput" maxlength="500" autocomplete="off" placeholder="Ask a question…" aria-label="Your question">
        <button type="submit" id="chatSend">Send</button>
      </form>
      <p class="chat-note">AI helper, so it can make mistakes. Please don’t share your name or other personal information. Chats aren’t saved.</p>
    </section>
    <button type="button" class="chat-launch" id="chatLaunch" aria-expanded="false" aria-controls="chatPanel">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z"/></svg>
      Ask for help
    </button>`);

  const $c = id => document.getElementById(id);
  const panel = $c('chatPanel'), log = $c('chatLog'), input = $c('chatInput'), send = $c('chatSend');
  const turns = [];                 // what we send: only the real conversation, never the greeting
  let busy = false;
  let session = 0;                  // goes up every time the chat is reset, so late replies from an old project are dropped
  let controller = null;            // the question being answered right now, so a reset can cancel it
  const grip = $c('chatResize');
  const toolbar = workspace.querySelector('.workspace-toolbar');
  const zoom = workspace.querySelector('.view-controls');
  let width = 340, height = 430;

  function fitChat() {
    if (panel.hidden) return;
    const frame = workspace.getBoundingClientRect();
    const bottom = Math.max(68, frame.bottom - zoom.getBoundingClientRect().top + 10);
    const maxHeight = Math.max(1, frame.bottom - bottom - toolbar.getBoundingClientRect().bottom - 10);
    const maxWidth = Math.max(1, workspace.clientWidth - 40);
    panel.style.bottom = bottom + 'px';
    panel.style.width = Math.min(width, maxWidth) + 'px';
    panel.style.height = Math.min(height, maxHeight) + 'px';
  }
  function resizeChat(w, h) {
    width = Math.max(240, w);
    height = Math.max(200, h);
    fitChat();
    width = panel.offsetWidth;
    height = panel.offsetHeight;
  }
  const layoutObserver = new ResizeObserver(fitChat);
  for (const element of [workspace, toolbar, zoom, $c('canvas')]) layoutObserver.observe(element);
  grip.onpointerdown = event => {
    if (event.button !== 0) return;
    const x = event.clientX, y = event.clientY;
    const w = panel.offsetWidth, h = panel.offsetHeight;
    grip.setPointerCapture(event.pointerId);
    grip.onpointermove = move => resizeChat(w + move.clientX - x, h + y - move.clientY);
  };
  grip.onlostpointercapture = () => { grip.onpointermove = null; };
  grip.onkeydown = event => {
    const delta = {ArrowUp: [0, 16], ArrowDown: [0, -16], ArrowLeft: [-16, 0], ArrowRight: [16, 0]}[event.key];
    if (!delta) return;
    event.preventDefault();
    resizeChat(panel.offsetWidth + delta[0], panel.offsetHeight + delta[1]);
  };

  function bubble(kind, text) {
    const item = document.createElement('div');
    item.className = `chat-msg ${kind}`;
    item.textContent = text;
    log.append(item);
    log.scrollTop = log.scrollHeight;
    return item;
  }

  function setOpen(open) {
    panel.hidden = !open;
    if (open) fitChat();
    $c('chatLaunch').setAttribute('aria-expanded', String(open));
    if (open) {
      if (!log.children.length) {
        bubble('bot', 'Hi! I can help with your model: what a block does, why a shape doesn’t fit, or why training isn’t going well. What do you want to know?');
        for (const question of ['Is my model set up right?', 'Why is my accuracy low?', 'What should I try next?']) {
          const chip = document.createElement('button');
          chip.type = 'button';
          chip.textContent = question;
          chip.addEventListener('click', () => ask(question));
          $c('chatSuggest').append(chip);
        }
      }
      input.focus();
    }
  }

  // A summary of the student's project. The project name is left out on purpose.
  function projectContext() {
    try {
      const json = modelJSON();
      delete json.project;
      const settings = trainingSettings();
      const context = {
        task: state.task, mode: state.mode, dataset: json.dataset, training: json.training,
        layers: json.model, parameters: countParameters(), problem_with_setup: trainingIssue() || null,
        coach_said: document.getElementById('speech').textContent.slice(0, 300)
      };
      if (state.hasResults) {
        context.results = {
          rounds_trained: state.chart.loss.length, rounds_planned: settings.epochs,
          [tasks[state.task].resultLabel]: document.getElementById('primaryMetric').textContent,
          final_test_loss: document.getElementById('lossMetric').textContent,
          test_loss_by_round: state.chart.loss.map(v => Number(v.toFixed(3))).slice(-25),
          test_score_by_round: state.chart.metric.map(v => Number(v.toFixed(3))).slice(-25)
        };
      } else context.results = 'not trained yet';
      return context;
    } catch { return {}; }
  }

  async function ask(text) {
    syncProject();
    text = text.trim();
    if (!text || busy) return;
    busy = true;
    send.disabled = true;
    $c('chatSuggest').replaceChildren();
    bubble('me', text);
    turns.push({role: 'user', content: text});
    input.value = '';
    const waiting = bubble('bot wait', 'Thinking…');
    const mine = session;
    controller = new AbortController();
    try {
      const response = await postJSON('/chat', {messages: turns.slice(-10), context: projectContext()}, controller.signal);
      const {reply} = await response.json();
      if (mine !== session) return;   // the chat was reset while this was loading
      waiting.remove();
      bubble('bot', reply);
      turns.push({role: 'assistant', content: reply});
    } catch (error) {
      if (mine !== session) return;
      waiting.remove();
      turns.pop();                    // let them ask again
      const message = error.message || '';
      if (error instanceof BackendError && /break|very busy|type a question/i.test(message)) {
        bubble('err', message);
      } else {
        const words = text.toLowerCase().match(/[a-z0-9]+/g) || [];
        const entry = Object.entries(blockCatalog).find(([type]) => words.includes(type));
        const tip = entry ? entry[1].help.replace(/<\/?code>/g, '') : trainingIssue() ||
          'Try changing one setting, training again, and comparing the results. You can also ask about a block by name.';
        bubble('bot', 'Live chat is unavailable. Here’s a built-in tip: ' + tip);
      }
    }
    busy = false;
    send.disabled = false;
    input.focus();
  }

  // Every project starts with a fresh chat: app.js calls this whenever a project, sample, community project or
  // remix is opened. The panel closes, and the next time it opens it greets the student again.
  function resetChat() {
    session++;
    controller?.abort();
    controller = null;
    turns.length = 0;
    log.replaceChildren();
    $c('chatSuggest').replaceChildren();
    input.value = '';
    busy = false;
    send.disabled = false;
    setOpen(false);
  }
  window.resetHelperChat = resetChat;

  // The chat also notices a different project on its own, so it resets even if nothing calls resetHelperChat.
  function projectKey() {
    try { return state.community ? 'community:' + state.community : state.projectId || 'none'; }
    catch { return 'none'; }
  }
  let currentKey = projectKey();
  function syncProject() {
    const key = projectKey();
    if (key === currentKey) return;
    currentKey = key;
    resetChat();
  }
  setInterval(syncProject, 300);

  $c('chatLaunch').addEventListener('click', () => { syncProject(); setOpen(panel.hidden); });
  $c('chatClose').addEventListener('click', () => { setOpen(false); $c('chatLaunch').focus(); });
  $c('chatForm').addEventListener('submit', event => { event.preventDefault(); ask(input.value); });
  panel.addEventListener('keydown', event => { if (event.key === 'Escape') { event.stopPropagation(); setOpen(false); $c('chatLaunch').focus(); } });
})();