/* Workspace study helper. Keep chat history in this tab only. */
(function () {
  const $c = id => document.getElementById(id);
  const panel = $c('chatPanel'), log = $c('chatLog'), input = $c('chatInput'), send = $c('chatSend');
  const turns = [];                 // what we send: only the real conversation, never the greeting
  let busy = false;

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

  function builtInHint(text) {
    const question = text.toLowerCase();
    const layer = Object.values(blockCatalog).filter(item => item.summary)
      .sort((a,b) => b.name.length - a.name.length)
      .find(item => question.includes(item.name.toLowerCase().replace('nn.', '')));
    if (layer) return layer.summary;
    if (/accuracy|loss/.test(question)) return 'Watch the loss graph. If it is still going down at the end, try a few more rounds. If it jumps around, try a smaller step size.';
    const problem = trainingIssue();
    if (problem) return problem;
    const dataset = findDataset(trainingSettings().dataset);
    const input = dataset.size ? [dataset.inputs, dataset.size, dataset.size] : dataset.inputs;
    if (typeof BrowserTrainer !== 'undefined') {
      const check = BrowserTrainer.checkShapes(modelJSON(), input, dataset.outputs);
      if (!check.ok) return check.message;
    }
    return state.hasResults ? 'Press Test and compare the prediction with the real answer. Try another example to see how well the model learned.'
      : 'Your blocks are connected. Press Train model to try them on ' + dataset.name + '.';
  }

  async function ask(text) {
    text = text.trim();
    if (!text || busy) return;
    busy = true;
    send.disabled = true;
    $c('chatSuggest').replaceChildren();
    bubble('me', text);
    turns.push({role: 'user', content: text});
    input.value = '';
    const waiting = bubble('bot wait', 'Thinking…');
    try {
      const response = await postJSON('/chat', {messages: turns.slice(-10), context: projectContext()});
      const {reply} = await response.json();
      waiting.remove();
      bubble('bot', reply);
      turns.push({role: 'assistant', content: reply});
    } catch (error) {
      waiting.remove();
      turns.pop();                    // let them ask again
      try { bubble('bot', 'AI is unavailable. Built-in hint — ' + builtInHint(text)); }
      catch { bubble('err', 'The helper is unavailable. Try the question marks on your blocks.'); }
    }
    busy = false;
    send.disabled = false;
    input.focus();
  }

  $c('chatLaunch').addEventListener('click', () => setOpen(panel.hidden));
  $c('chatClose').addEventListener('click', () => { setOpen(false); $c('chatLaunch').focus(); });
  $c('chatForm').addEventListener('submit', event => { event.preventDefault(); ask(input.value); });
  panel.addEventListener('keydown', event => { if (event.key === 'Escape') { event.stopPropagation(); setOpen(false); $c('chatLaunch').focus(); } });
})();
