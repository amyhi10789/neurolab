/* NeuroLab browser trainer.
   Trains the numeric (non-image) models right in the student's browser with TensorFlow.js
   (core ops + CPU backend), so the server does not need to run PyTorch for them.

   It mirrors builder.py (layers, shape checks, Simple-mode size limit) and trainer.py
   (training loop, metrics, events), and produces the same events the server streams, so
   training.js can show them with the same code.

   Anything this file cannot do (an unsupported layer, a missing dataset file, TensorFlow.js
   failing to load) throws BrowserUnavailable, and training.js falls back to the server. */
const BrowserTrainer = (() => {
  'use strict';

  class BrowserUnavailable extends Error {}
  class ModelProblem extends Error {}        // something the student can fix; shown as is

  const SIMPLE_LIMIT = 10000;               // keep in sync with SIMPLE_LIMIT in builder.py
  const MAX_EPOCHS = 500;
  const OPTIMIZERS = ['Adam', 'AdamW', 'SGD', 'RMSprop'];
  const SEED = 0;
  const TF_SOURCES = [
    'vendor/tf-lite.min.js',
    'https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js'
  ];

  // ---------------------------------------------------------------- loading
  let tfPromise = null;
  function addScript(src) {
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = new URL(src, document.baseURI).href;
      script.onload = resolve;
      script.onerror = () => { script.remove(); reject(new Error('could not load ' + src)); };
      document.head.append(script);
    });
  }
  function loadTF() {
    tfPromise ??= (async () => {
      if (!window.tf) {
        for (const src of TF_SOURCES) {
          try { await addScript(src); if (window.tf) break; } catch { /* try the next one */ }
        }
      }
      if (!window.tf) throw new BrowserUnavailable('TensorFlow.js did not load');
      try {
        await window.tf.setBackend('cpu');   // tiny models: the CPU is fastest, and works on every computer
        await window.tf.ready();
      } catch {
        throw new BrowserUnavailable('TensorFlow.js has no usable backend');
      }
      return window.tf;
    })();
    tfPromise.catch(() => { tfPromise = null; });   // allow another try next time
    return tfPromise;
  }

  const datasetCache = new Map();
  async function loadDataset(id) {
    if (!datasetCache.has(id)) {
      const request = (async () => {
        let response;
        try { response = await fetch(new URL(`browser-data/${id}.json`, document.baseURI)); }
        catch { throw new BrowserUnavailable('network error loading dataset ' + id); }
        if (!response.ok) throw new BrowserUnavailable('no browser copy of dataset ' + id);
        try { return await response.json(); }
        catch { throw new BrowserUnavailable('dataset file for ' + id + ' is not valid JSON'); }
      })();
      datasetCache.set(id, request);
      request.catch(() => datasetCache.delete(id));
    }
    return datasetCache.get(id);
  }

  // Seeded random numbers, so "Train again" gives the same result (like the server).
  function rng(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ---------------------------------------------------------------- model building
  const asInt = (value, name) => {
    const number = Number(value);
    if (!Number.isFinite(number)) throw new ModelProblem(`${name} must be a number.`);
    return Math.trunc(number);
  };
  const plural = n => (n === 1 ? '' : 's');

  // Each entry checks the incoming size (features), builds its weights and returns
  // {out, count, vars, forward(x, training)}. Sizes are plain numbers: numeric models only
  // ever hold (batch, features) tables.
  const LAYER_BUILDERS = {
    Linear(p, features, i, ctx) {
      const inF = asInt(p.in_features, 'in_features'), outF = asInt(p.out_features, 'out_features');
      if (inF < 1 || outF < 1) throw new ModelProblem(`Layer ${i} (Linear) needs in_features and out_features of at least 1.`);
      if (features !== inF) {
        throw new ModelProblem(`Layer ${i} (Linear) expects ${inF} inputs but receives ${features}. Set its in_features to ${features}.`);
      }
      const bias = p.bias !== false;
      const bound = 1 / Math.sqrt(inF);            // PyTorch's default starting range for Linear
      const uniform = n => Float32Array.from({length: n}, () => (ctx.random() * 2 - 1) * bound);
      return {
        out: outF, count: inF * outF + (bias ? outF : 0),
        make(tf) {
          this.w = tf.variable(tf.tensor2d(uniform(inF * outF), [inF, outF]));
          this.b = bias ? tf.variable(tf.tensor1d(uniform(outF))) : null;
          this.vars = bias ? [this.w, this.b] : [this.w];
        },
        forward(x) { const y = x.matMul(this.w); return this.b ? y.add(this.b) : y; }
      };
    },
    Identity: (p, f) => ({out: f, count: 0, make() { this.vars = []; }, forward: x => x}),
    ReLU: (p, f) => ({out: f, count: 0, make() { this.vars = []; }, forward: x => window.tf.relu(x)}),
    LeakyReLU(p, f) {
      const slope = Number(p.negative_slope ?? 0.01);
      return {out: f, count: 0, make() { this.vars = []; }, forward: x => window.tf.leakyRelu(x, slope)};
    },
    Sigmoid: (p, f) => ({out: f, count: 0, make() { this.vars = []; }, forward: x => window.tf.sigmoid(x)}),
    Tanh: (p, f) => ({out: f, count: 0, make() { this.vars = []; }, forward: x => window.tf.tanh(x)}),
    GELU(p, f) {
      const tanhForm = p.approximate === 'tanh';
      return {out: f, count: 0, make() { this.vars = []; }, forward(x) {
        const tf = window.tf;
        if (!tanhForm) return x.mul(tf.erf(x.mul(Math.SQRT1_2)).add(1)).mul(0.5);
        const inner = x.add(x.pow(3).mul(0.044715)).mul(Math.sqrt(2 / Math.PI));
        return x.mul(tf.tanh(inner).add(1)).mul(0.5);
      }};
    },
    ELU(p, f) {
      const alpha = Number(p.alpha ?? 1);
      return {out: f, count: 0, make() { this.vars = []; }, forward(x) {
        const tf = window.tf;       // relu(x) + alpha * (exp(min(x, 0)) - 1), written so every step has a gradient
        return x.relu().add(tf.exp(x.minimum(0)).sub(1).mul(alpha));
      }};
    },
    Softmax(p, f, i) {
      const dim = asInt(p.dim ?? 1, 'dim');
      const axis = dim < 0 ? dim + 2 : dim;
      if (axis < 0 || axis > 1) throw new ModelProblem(`Layer ${i} (Softmax) has dim ${dim}, but the data only has dimensions 0 and 1.`);
      return {out: f, count: 0, isSoftmax: true, make() { this.vars = []; }, forward: x => softmax(x, axis)};
    },
    BatchNorm1d(p, features, i) {
      const n = asInt(p.num_features, 'num_features');
      if (n !== features) {
        throw new ModelProblem(`Layer ${i} (BatchNorm1d) expects ${n} features but receives ${features}. Set its num_features to ${features}.`);
      }
      const eps = 1e-5, momentum = 0.1;
      return {
        out: features, count: 2 * n,
        make(tf) {
          this.gamma = tf.variable(tf.ones([n]));
          this.beta = tf.variable(tf.zeros([n]));
          this.runMean = tf.variable(tf.zeros([n]), false);   // running averages are not learned
          this.runVar = tf.variable(tf.ones([n]), false);
          this.vars = [this.gamma, this.beta];
        },
        forward(x, training) {
          const tf = window.tf;
          let mean, variance;
          if (training) {
            mean = x.mean(0);
            variance = x.sub(mean).square().mean(0);
            const rows = x.shape[0], unbiased = rows > 1 ? rows / (rows - 1) : 1;
            this.runMean.assign(this.runMean.mul(1 - momentum).add(mean.mul(momentum)));
            this.runVar.assign(this.runVar.mul(1 - momentum).add(variance.mul(momentum * unbiased)));
          } else {
            mean = this.runMean;
            variance = this.runVar;
          }
          return x.sub(mean).div(variance.add(eps).sqrt()).mul(this.gamma).add(this.beta);
        }
      };
    },
    LayerNorm(p, features, i) {
      const n = asInt(p.normalized_shape, 'normalized_shape');
      if (n !== features) {
        throw new ModelProblem(`Layer ${i} (LayerNorm) expects ${n} features but receives ${features}. Set its shape to ${features}.`);
      }
      const eps = 1e-5;
      return {
        out: features, count: 2 * n,
        make(tf) {
          this.gamma = tf.variable(tf.ones([n]));
          this.beta = tf.variable(tf.zeros([n]));
          this.vars = [this.gamma, this.beta];
        },
        forward(x) {
          const mean = x.mean(1, true);
          const variance = x.sub(mean).square().mean(1, true);
          return x.sub(mean).div(variance.add(eps).sqrt()).mul(this.gamma).add(this.beta);
        }
      };
    },
    Dropout(p, f, i, ctx) {
      const rate = Number(p.p);
      if (!(rate >= 0 && rate < 1)) throw new ModelProblem(`Layer ${i} (Dropout) needs p from 0 up to (not including) 1.`);
      return {out: f, count: 0, make() { this.vars = []; }, forward(x, training) {
        if (!training || rate === 0) return x;
        const [rows, cols] = x.shape;
        const keep = 1 - rate;
        const mask = Float32Array.from({length: rows * cols}, () => (ctx.random() < keep ? 1 / keep : 0));
        return x.mul(window.tf.tensor2d(mask, [rows, cols]));     // a fresh random mask every batch
      }};
    }
  };

  function softmax(x, axis) {
    const tf = window.tf;
    const e = tf.exp(x.sub(x.max(axis, true)));   // subtracting the max keeps exp() from overflowing
    return e.div(e.sum(axis, true));
  }

  // Check every layer against the data size and count parameters, without making any tensors.
  // Throws ModelProblem for mistakes a student can fix, BrowserUnavailable for blocks only the server knows.
  function plan(layers, inputFeatures, outputs, mode) {
    if (!layers.length) throw new ModelProblem('Add at least one layer to train.');
    const ctx = {random: rng(SEED + 1)};
    let features = inputFeatures;
    const built = layers.map((layer, index) => {
      const make = LAYER_BUILDERS[layer.type];
      if (!make) throw new BrowserUnavailable('layer ' + layer.type + ' is not supported in the browser');
      const item = make(layer.params || {}, features, index + 1, ctx);
      item.type = layer.type;
      item.index = index + 1;
      features = item.out;
      return item;
    });
    if (features !== outputs) {
      throw new ModelProblem(`The last layer outputs (${features},) but this dataset needs ${outputs} value${plural(outputs)} per example.`);
    }
    const total = built.reduce((sum, item) => sum + item.count, 0);
    if (mode === 'simple' && total > SIMPLE_LIMIT) {
      const biggest = built.reduce((best, item) => (item.count > best.count ? item : best));
      throw new ModelProblem(
        `Simple mode allows up to ${SIMPLE_LIMIT.toLocaleString('en-US')} parameters, but this model has ${total.toLocaleString('en-US')}. ` +
        `Layer ${biggest.index} (${biggest.type}) alone has ${biggest.count.toLocaleString('en-US')}. ` +
        'Make the layers smaller (for example fewer outputs, or pool the image first), or switch to Advanced.');
    }
    return {built, ctx, total};
  }

  // The same checks the server's /validate runs, with no data and no TensorFlow.js needed.
  function checkShapes(spec, inputFeatures, outputs) {
    try {
      plan(spec.model, inputFeatures, outputs, spec.mode);
      return {ok: true};
    } catch (error) {
      if (error instanceof ModelProblem) return {ok: false, message: error.message};
      throw error;
    }
  }

  function validateTraining(config) {
    const epochs = Math.trunc(Number(config.epochs ?? 20));
    const lr = Number(config.learning_rate ?? 0.001);
    const name = config.optimizer ?? 'Adam';
    const batch = Math.trunc(Number(config.batch_size ?? 32));
    if (!(batch >= 1 && batch <= 1024)) throw new ModelProblem('Batch size must be between 1 and 1024.');
    if (!(epochs >= 1 && epochs <= MAX_EPOCHS)) throw new ModelProblem(`Rounds must be between 1 and ${MAX_EPOCHS}.`);
    if (!(lr > 0 && lr <= 1)) throw new ModelProblem('Step size must be greater than 0 and at most 1.');
    if (!OPTIMIZERS.includes(name)) throw new ModelProblem(`Unknown optimizer "${name}".`);
    return {epochs, lr, name, batch};
  }

  // Returns {minimize(lossFn) -> cost tensor, dispose()}. Adam and SGD come from TensorFlow.js.
  // RMSprop is written out here because TensorFlow.js puts its epsilon inside the square root and
  // PyTorch puts it outside, which changes the first steps a lot.
  function makeOptimizer(tf, name, lr, vars) {
    if (name === 'RMSprop') {
      const average = new Map(vars.map(v => [v.name, tf.variable(tf.zerosLike(v), false)]));
      return {
        minimize(lossFn) {
          const {value, grads} = tf.variableGrads(lossFn, vars);
          tf.tidy(() => vars.forEach(v => {
            const g = grads[v.name], square = average.get(v.name);
            square.assign(square.mul(0.99).add(g.square().mul(0.01)));
            v.assign(v.sub(g.div(square.sqrt().add(1e-8)).mul(lr)));
          }));
          Object.values(grads).forEach(g => g.dispose());
          return value;
        },
        dispose() { average.forEach(t => t.dispose()); }
      };
    }
    const optimizer = name === 'SGD' ? tf.train.sgd(lr) : tf.train.adam(lr, 0.9, 0.999, 1e-8);   // Adam and AdamW
    return {minimize: lossFn => optimizer.minimize(lossFn, true, vars), dispose: () => optimizer.dispose()};
  }

  // ---------------------------------------------------------------- training
  const yieldToPage = () => new Promise(resolve => setTimeout(resolve, 0));
  let current = null;       // the most recently trained model, used by predict()

  function disposeRun(run) {
    if (!run) return;
    try { run.built.forEach(item => (item.vars || []).forEach(v => v.dispose())); } catch { /* already gone */ }
    try { run.built.forEach(item => ['runMean', 'runVar'].forEach(k => item[k]?.dispose())); } catch { /* already gone */ }
  }

  function forwardAll(built, x, training) {
    return built.reduce((value, item) => item.forward(value, training), x);
  }

  /* Async generator with the same events as the server's /train stream:
     {type:'progress'}, {type:'epoch'}, then {type:'done'}. `control` has two flags the page can set:
     control.stop (finish early, keep what was learned) and control.cancel (throw away the run). */
  async function* train(spec, dataset, control) {
    const tf = await loadTF();
    const {epochs, lr, name, batch} = validateTraining(spec.training || {});
    const classification = spec.task === 'classification';
    const data = await loadDataset(dataset);
    const features = data.features.length;
    const {built, ctx} = plan(spec.model, features, data.outputs, spec.mode);

    // Like the server, train on raw scores and put a final Softmax back only for predictions.
    const hadSoftmax = !!built.at(-1).isSoftmax;
    const trainable = hadSoftmax ? built.slice(0, -1) : built;
    if (!trainable.length) throw new ModelProblem('Add a layer before the Softmax.');
    disposeRun(current);
    current = null;
    built.forEach(item => item.make(tf));
    control.afterBuild?.(built);                              // test hook
    const run = {built, trainable, hadSoftmax, data, classification, features};
    const vars = trainable.flatMap(item => item.vars);
    const optimizer = makeOptimizer(tf, name, lr, vars);
    const random = rng(SEED);

    const rows = data.y_train.length, testRows = data.y_test.length;
    const outputs = data.outputs;
    const tensors = {
      xt: tf.tensor2d(Float32Array.from(data.x_train), [rows, features]),
      xv: tf.tensor2d(Float32Array.from(data.x_test), [testRows, features]),
      yt: classification ? tf.tensor1d(Int32Array.from(data.y_train), 'int32') : tf.tensor2d(Float32Array.from(data.y_train), [rows, 1]),
      yv: classification ? tf.tensor1d(Int32Array.from(data.y_test), 'int32') : tf.tensor2d(Float32Array.from(data.y_test), [testRows, 1])
    };
    const lossOf = (out, y) => tf.tidy(() => classification
      ? tf.logSumExp(out, 1, true).sub(out).mul(tf.oneHot(y, outputs)).sum(1).mean()   // cross-entropy
      : out.sub(y).square().mean());                                                   // mean squared error
    const evaluate = (x, y) => tf.tidy(() => {
      const out = forwardAll(trainable, x, false);
      const loss = lossOf(out, y).dataSync()[0];
      if (classification) {
        const correct = out.argMax(1).equal(y).cast('float32').mean().dataSync()[0];
        return [loss, correct];
      }
      const residual = y.sub(out).square().sum().dataSync()[0];
      const total = y.sub(y.mean()).square().sum().dataSync()[0];
      return [loss, 1 - residual / Math.max(total, 1e-12)];                              // R² score
    });

    const started = performance.now();
    let lastUpdate = started, stopped = false, epochsDone = 0;
    const batches = Math.ceil(rows / batch);
    const order = Int32Array.from({length: rows}, (_, i) => i);
    try {
      for (let epoch = 1; epoch <= epochs && !stopped; epoch++) {
        for (let i = rows - 1; i > 0; i--) {                 // shuffle every round
          const j = Math.floor(random() * (i + 1));
          [order[i], order[j]] = [order[j], order[i]];
        }
        const shuffled = tf.tidy(() => {
          const picks = tf.tensor1d(order, 'int32');
          return [tf.gather(tensors.xt, picks), tf.gather(tensors.yt, picks)];
        });
        try {
          for (let index = 1; index <= batches; index++) {
            if (control.cancel) return;
            if (control.stop) { stopped = true; break; }     // checked every batch, so Stop is quick
            const start = (index - 1) * batch, size = Math.min(batch, rows - start);
            if (name === 'AdamW') {                          // decoupled weight decay (PyTorch default 0.01)
              tf.tidy(() => vars.forEach(v => v.assign(v.mul(1 - lr * 0.01))));
            }
            const cost = tf.tidy(() => {
              const xb = shuffled[0].slice([start, 0], [size, features]);
              const yb = classification ? shuffled[1].slice([start], [size]) : shuffled[1].slice([start, 0], [size, 1]);
              return optimizer.minimize(() => lossOf(forwardAll(trainable, xb, true), yb));
            });
            const value = cost.dataSync()[0];
            cost.dispose();
            if (!Number.isFinite(value)) throw new ModelProblem('Training diverged (loss became NaN). Try a smaller step size.');
            const now = performance.now();
            if (now - lastUpdate >= 200 && index < batches) {   // a few updates per second, not one per batch
              lastUpdate = now;
              yield {type: 'progress', epoch, epochs, batch: index, batches};
              await yieldToPage();                              // let the page draw and hear the Stop button
            }
          }
        } finally {
          shuffled.forEach(t => t.dispose());
        }
        if (stopped) break;
        const [trainLoss, trainMetric] = evaluate(tensors.xt, tensors.yt);
        const [testLoss, testMetric] = evaluate(tensors.xv, tensors.yv);
        epochsDone = epoch;
        yield {type: 'epoch', epoch, epochs, loss: trainLoss, metric: trainMetric, val_loss: testLoss, val_metric: testMetric};
        await yieldToPage();
        if (control.cancel) return;
      }
      const [testLoss, testMetric] = evaluate(tensors.xv, tensors.yv);   // also scores a run that was stopped early

      const picks = data.examples;
      const examples = picks.map(r => Array.from({length: features}, (_, c) =>
        Math.round((data.x_test[r * features + c] * data.std[c] + data.mean[c]) * 1000) / 1000));
      const actual = picks.map(r => classification ? data.y_test[r] : data.y_test[r] * data.y_std + data.y_mean);
      current = run;                                        // keep the trained weights for Test
      yield {
        type: 'done', feature_names: data.features, examples, images: null, actual, class_names: data.classes,
        seconds: (performance.now() - started) / 1000, loss: testLoss, metric: testMetric,
        stopped, epochs_done: epochsDone, epochs, browser: true
      };
    } finally {
      Object.values(tensors).forEach(t => t.dispose());
      optimizer.dispose();
      if (current !== run) disposeRun(run);                // cancelled or failed: free the weights
    }
  }

  // Same answers as the server's /predict.
  function predict(values) {
    const run = current;
    if (!run) throw new ModelProblem('That trained model is no longer available. Train again.');
    const {data, classification, trainable, hadSoftmax, features} = run;
    if (!Array.isArray(values) || values.length !== features) throw new ModelProblem(`Expected ${features} values.`);
    const tf = window.tf;
    const standardized = values.map((v, i) => (v - data.mean[i]) / data.std[i]);
    return tf.tidy(() => {
      const out = forwardAll(trainable, tf.tensor2d(Float32Array.from(standardized), [1, features]), false);
      if (classification) {
        const probabilities = Array.from(softmax(out, 1).dataSync());
        return {class: probabilities.indexOf(Math.max(...probabilities)), probabilities};
      }
      return {value: out.dataSync()[0] * data.y_std + data.y_mean};
    });
  }

  return {
    BrowserUnavailable, ModelProblem, checkShapes, train, predict, loadTF, loadDataset,
    forget() { disposeRun(current); current = null; },
    _internals: {plan, forwardAll, makeOptimizer, current: () => current},      // used by the automated tests only
    ready: () => !!current
  };
})();