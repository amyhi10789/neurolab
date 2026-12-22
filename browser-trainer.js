// Shape planning runs on the page. The worker owns TensorFlow, data and weights.
const BrowserTrainer = (() => {
  'use strict';

  class BrowserUnavailable extends Error {}
  class ModelProblem extends Error {}        // something the student can fix; shown as is

  const SIMPLE_LIMIT = 10000;               // keep in sync with SIMPLE_LIMIT in builder.py
  const MAX_EPOCHS = 500;
  const OPTIMIZERS = ['Adam', 'AdamW', 'SGD', 'RMSprop'];
  const SEED = 0;
  async function loadDataset(id) {
    const url = 'browser-data/' + encodeURIComponent(id);
    const response = await fetch(url + '.json');
    if (!response.ok) throw new BrowserUnavailable('The dataset could not be downloaded.');
    const data = await response.json();
    if (data.shape) {
      const file = await fetch(url + '.bin');
      if (!file.ok) throw new BrowserUnavailable('The images could not be downloaded.');
      const bytes = new Uint8Array(await file.arrayBuffer());
      let offset = 0;
      for (const split of ['train', 'test']) {
        const n = data[split];
        data['y_' + split] = bytes.subarray(offset, offset + n);
        offset += n;
        const size = n * product(data.shape);
        data['x_' + split] = bytes.subarray(offset, offset + size);
        offset += size;
      }
      if (offset !== bytes.length) throw new BrowserUnavailable('Incomplete image download.');
    }
    if (!data.shape) {
      data.x_train = Float32Array.from(data.x_train);
      data.x_test = Float32Array.from(data.x_test);
    }
    return data;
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

  // Pointwise operations and layers that act on the last dimension.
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
        forward(x) { const y = x.reshape([-1, inF]).matMul(this.w).reshape([...x.shape.slice(0, -1), outF]); return this.b ? y.add(this.b) : y; }
      };
    },
    Identity: (p, f) => ({out: f, count: 0, make() { this.vars = []; }, forward: x => x}),
    ReLU: (p, f) => ({out: f, count: 0, make() { this.vars = []; }, forward: x => globalThis.tf.relu(x)}),
    LeakyReLU(p, f) {
      const slope = Number(p.negative_slope ?? 0.01);
      return {out: f, count: 0, make() { this.vars = []; }, forward: x => globalThis.tf.leakyRelu(x, slope)};
    },
    Sigmoid: (p, f) => ({out: f, count: 0, make() { this.vars = []; }, forward: x => globalThis.tf.sigmoid(x)}),
    Tanh: (p, f) => ({out: f, count: 0, make() { this.vars = []; }, forward: x => globalThis.tf.tanh(x)}),
    GELU(p, f) {
      const tanhForm = p.approximate === 'tanh';
      return {out: f, count: 0, make() { this.vars = []; }, forward(x) {
        const tf = globalThis.tf;
        if (!tanhForm) return x.mul(tf.erf(x.mul(Math.SQRT1_2)).add(1)).mul(0.5);
        const inner = x.add(x.pow(3).mul(0.044715)).mul(Math.sqrt(2 / Math.PI));
        return x.mul(tf.tanh(inner).add(1)).mul(0.5);
      }};
    },
    ELU(p, f) {
      const alpha = Number(p.alpha ?? 1);
      return {out: f, count: 0, make() { this.vars = []; }, forward(x) {
        const tf = globalThis.tf;       // relu(x) + alpha * (exp(min(x, 0)) - 1), written so every step has a gradient
        return x.relu().add(tf.exp(x.minimum(0)).sub(1).mul(alpha));
      }};
    },
    Softmax(p, f, i, ctx) {
      const dim = asInt(p.dim ?? 1, 'dim');
      const axis = dim < 0 ? dim + ctx.rank : dim;
      if (axis < 0 || axis >= ctx.rank) throw new ModelProblem(`Layer ${i} (Softmax) has dim ${dim}, but the data has dimensions 0 through ${ctx.rank - 1}.`);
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
          const tf = globalThis.tf;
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
          const mean = x.mean(-1, true);
          const variance = x.sub(mean).square().mean(-1, true);
          return x.sub(mean).div(variance.add(eps).sqrt()).mul(this.gamma).add(this.beta);
        }
      };
    },
    Dropout(p, f, i, ctx) {
      const rate = Number(p.p);
      if (!(rate >= 0 && rate < 1)) throw new ModelProblem(`Layer ${i} (Dropout) needs p from 0 up to (not including) 1.`);
      return {out: f, count: 0, make() { this.vars = []; }, forward(x, training) {
        if (!training || rate === 0) return x;
        const shape = ctx.channelMask ? [x.shape[0], x.shape[1], ...x.shape.slice(2).map(() => 1)] : x.shape;
        const keep = 1 - rate;
        const mask = Float32Array.from({length: product(shape)}, () => (ctx.random() < keep ? 1 / keep : 0));
        return x.mul(globalThis.tf.tensor(mask, shape));     // a fresh random mask every batch
      }};
    }
  };

  function softmax(x, axis) {
    const tf = globalThis.tf;
    const e = tf.exp(x.sub(x.max(axis, true)));   // subtracting the max keeps exp() from overflowing
    return e.div(e.sum(axis, true));
  }

  const product = shape => shape.reduce((a, b) => a * b, 1);
  const simpleLayer = (shape, forward) => ({shape, count: 0, make() { this.vars = []; }, forward});

  // Keep channel-first order between blocks, including when flattening. Only
  // transpose for TF kernels that expect channels last.
  function imageLayer(type, p, shape, i, ctx) {
    const [channels, h, w] = shape;
    const fail = message => { throw new ModelProblem('Layer ' + i + ' (' + type + '): ' + message); };
    const positive = n => Number.isSafeInteger(n) && n > 0;
    if (type === 'Flatten') return simpleLayer([product(shape)], x => x.reshape([x.shape[0], -1]));
    if (type === 'Unflatten') {
      const dim = Number(p.dim);
      const axis = (dim < 0 ? dim + shape.length + 1 : dim) - 1;
      const sizes = dimensions(p.unflattened_size);
      if (axis < 0 || !sizes.every(positive) || product(sizes) !== shape[axis]) fail('The new sizes must multiply to the size of the selected dimension.');
      const out = [...shape];
      out.splice(axis, 1, ...sizes);
      return simpleLayer(out, x => x.reshape([x.shape[0], ...out]));
    }
    if (type === 'BatchNorm1d' || type === 'BatchNorm2d') {
      if (type === 'BatchNorm2d' ? shape.length !== 3 : shape.length > 2) fail('Check the number of dimensions before this block.');
      const layer = LAYER_BUILDERS.BatchNorm1d(p, channels, i);
      const forward = layer.forward.bind(layer);
      layer.shape = shape;
      layer.forward = (x, training) => {
        const perm = [0, ...shape.slice(1).map((_, j) => j + 2), 1];
        const rows = x.size / channels;
        if (training && rows === 1) fail('Use a batch with more than one value per channel.');
        const y = forward(x.transpose(perm).reshape([rows, channels]), training);
        return y.reshape([x.shape[0], ...shape.slice(1), channels]).transpose(perm.map((_, axis) => perm.indexOf(axis)));
      };
      return layer;
    }
    if (type === 'Dropout2d') {
      const layer = LAYER_BUILDERS.Dropout(p, channels, i, {...ctx, channelMask: true});
      return {...layer, shape};
    }
    if (shape.length !== 3) fail('This block needs a grid of pixels with channels.');
    if (type === 'AdaptiveAvgPool2d') {
      const [oh, ow] = dimensions(p.output_size);
      if (![oh, ow].every(positive)) fail('Enter two positive output sizes.');
      return simpleLayer([channels, oh, ow], x => {
        // PyTorch adaptive bins can overlap when the input is not divisible.
        const reduce = (v, axis, n, count) => {
          if (n === count) return v;
          if (count === 1) return v.mean(axis, true);
          return globalThis.tf.concat(Array.from({length: count}, (_, j) => {
            const start = Math.floor(j * n / count);
            const begin = [0, 0, 0, 0], size = v.shape.slice();
            begin[axis] = start;
            size[axis] = Math.ceil((j + 1) * n / count) - start;
            return v.slice(begin, size).mean(axis, true);
          }), axis);
        };
        return reduce(reduce(x, 2, h, oh), 3, w, ow);
      });
    }
    const pool = type === 'MaxPool2d' || type === 'AvgPool2d';
    const transpose = type === 'ConvTranspose2d';
    const k = Number(p.kernel_size), stride = Number(p.stride || (pool ? k : 1)), pad = Number(p.padding || 0);
    if (!positive(k) || !positive(stride) || !Number.isInteger(pad) || pad < 0 || (pool && pad > k / 2)) fail('Check kernel size, stride and padding.');
    const side = n => transpose ? (n - 1) * stride + k - 2 * pad : Math.floor((n + 2 * pad - k) / stride) + 1;
    const oh = side(h), ow = side(w), out = pool ? channels : Number(p.out_channels);
    if (![out, oh, ow].every(positive)) fail('Check the output channels or use a smaller kernel or stride.');
    const result = [out, oh, ow];
    const padInput = (x, fill) => pad ? globalThis.tf.pad(x, [[0,0],[pad,pad],[pad,pad],[0,0]], fill) : x;
    if (pool) return simpleLayer(result, x => {
      const max = type === 'MaxPool2d';
      const input = padInput(x.transpose([0,2,3,1]), max ? -Infinity : 0);
      return (max ? globalThis.tf.maxPool : globalThis.tf.avgPool)(input, k, stride, 'valid').transpose([0,3,1,2]);
    });
    if (Number(p.in_channels) !== channels) fail('Set in_channels to ' + channels + '.');
    const dims = transpose ? [k,k,out,channels] : [k,k,channels,out];
    const bias = p.bias !== false;
    return {
      shape: result, count: product(dims) + (bias ? out : 0),
      make(tf) {
        const bound = 1 / Math.sqrt(k * k * dims[2]);
        const weight = sizes => tf.variable(tf.randomUniform(sizes, -bound, bound, 'float32', ctx.random()));
        this.w = weight(dims);
        this.b = bias ? weight([out]) : null;
        this.vars = bias ? [this.w, this.b] : [this.w];
      },
      forward(x) {
        const tf = globalThis.tf, input = x.transpose([0,2,3,1]);
        let y;
        if (transpose) {
          y = tf.conv2dTranspose(input, this.w, [x.shape[0], oh + 2*pad, ow + 2*pad, out], stride, 'valid');
          if (pad) y = y.slice([0,pad,pad,0], [-1,oh,ow,-1]);
        } else y = tf.conv2d(padInput(input, 0), this.w, stride, 'valid');
        return (bias ? y.add(this.b) : y).transpose([0,3,1,2]);
      }
    };
  }

  // Older saved projects used comma-separated dimensions.
  function dimensions(value) {
    return (Array.isArray(value) ? value : String(value).replace(/[()]/g, '').split(',')).map(Number);
  }

  const spatial = new Set(['Conv2d','ConvTranspose2d','MaxPool2d','AvgPool2d','AdaptiveAvgPool2d',
    'Flatten','Unflatten','BatchNorm1d','BatchNorm2d','Dropout2d']);

  function plan(layers, inputFeatures, outputs, mode) {
    if (!layers.length) throw new ModelProblem('Add at least one layer to train.');
    const ctx = {random: rng(SEED + 1)};
    let shape = Array.isArray(inputFeatures) ? inputFeatures : [inputFeatures];
    let activations = product(shape);
    const built = layers.map(({type, params = {}}, index) => {
      const context = {...ctx, rank: shape.length + 1};
      let item;
      if (spatial.has(type)) item = imageLayer(type, params, shape, index + 1, context);
      else {
        if (!Object.hasOwn(LAYER_BUILDERS, type)) throw new BrowserUnavailable('Unsupported layer ' + type);
        item = LAYER_BUILDERS[type](params, shape.at(-1), index + 1, context);
      }
      item.type = type;
      item.index = index + 1;
      shape = item.shape || [...shape.slice(0, -1), item.out];
      activations += product(shape);
      return item;
    });
    if (shape.length !== 1 || shape[0] !== outputs) {
      throw new ModelProblem('The last layer outputs (' + shape.join(', ') + ') but this dataset needs ' + outputs + ' values per example.');
    }
    const total = built.reduce((sum, item) => sum + item.count, 0);
    if (mode === 'simple' && total > SIMPLE_LIMIT) {
      const biggest = built.reduce((best, item) => (item.count > best.count ? item : best));
      throw new ModelProblem(
        `Simple mode allows up to ${SIMPLE_LIMIT.toLocaleString('en-US')} parameters, but this model has ${total.toLocaleString('en-US')}. ` +
        `Layer ${biggest.index} (${biggest.type}) alone has ${biggest.count.toLocaleString('en-US')}. ` +
        'Make the layers smaller (for example fewer outputs, or pool the image first), or switch to Advanced.');
    }
    return {built, ctx, total, activations};
  }

  // The same checks the server's /validate runs, with no data and no TensorFlow.js needed.
  function checkShapes(spec, inputFeatures, outputs) {
    try {
      const {total, activations} = plan(spec.model, inputFeatures, outputs, spec.mode);
      const {batch} = validateTraining(spec.training || {});
      // Weights, gradients, optimizer state, and intermediate feature maps.
      const bytes = total * 32 + activations * batch * 24;
      // PyTorch evaluates up to 128 examples at a time even with a small training batch.
      const serverBytes = total * 32 + activations * Math.max(batch * 24, 128 * 4);
      return {ok: true, bytes, serverBytes, total};
    } catch (error) {
      if (error instanceof ModelProblem) return {ok: false, message: error.message};
      throw error;
    }
  }

  function validateTraining(config) {
    const epochs = Math.trunc(Number(config.epochs ?? 20));
    const lr = Number(config.learning_rate ?? 0.001);
    const name = config.optimizer ?? 'Adam';
    const batch = Number(config.batch_size ?? 32);
    if (!Number.isInteger(batch) || batch < 1 || batch > 256) throw new ModelProblem('Batch size must be a whole number between 1 and 256.');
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
      const average = new Map(vars.map(v => [v.name, tf.tidy(() => tf.variable(tf.zerosLike(v), false))]));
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
    return {
      minimize(lossFn) {
        if (name !== 'AdamW') return optimizer.minimize(lossFn, true, vars);
        const {value, grads} = tf.variableGrads(lossFn, vars);
        for (const v of vars) v.assign(v.mul(1 - lr * 0.01));
        optimizer.applyGradients(grads);
        return value;
      },
      dispose: () => optimizer.dispose()
    };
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

  // Gather only one batch into floating-point memory. Images stay byte-packed
  // between batches, including while shuffling and evaluating.
  function inputs(data, split, indices) {
    const tf = globalThis.tf;
    const shape = data.shape || [data.features.length], width = product(shape);
    const source = data['x_' + split];
    const values = new Float32Array(indices.length * width);
    indices.forEach((row, i) => values.set(source.subarray(row * width, (row + 1) * width), i * width));
    const tensor = tf.tensor(values, [indices.length, ...shape]);
    return data.shape ? tensor.div(255) : tensor;
  }

  async function* train(spec, data, control) {
    const tf = globalThis.tf;
    const {epochs, lr, name, batch} = validateTraining(spec.training || {});
    const classification = spec.task !== 'regression';
    const {built} = plan(spec.model, data.shape || data.features.length, data.outputs, spec.mode);
    const trainable = built.at(-1).isSoftmax ? built.slice(0, -1) : built;
    if (!built.some(layer => layer.count)) throw new ModelProblem('Add a layer with trainable weights, such as Linear.');
    const run = {built, trainable, data, classification};
    const forward = (x, training) => forwardAll(trainable, x, training);
    let optimizer;
    try {
      tf.tidy(() => { for (const layer of built) layer.make(tf); });
      const vars = trainable.flatMap(layer => layer.vars);
      optimizer = makeOptimizer(tf, name, lr, vars);
      const random = rng(SEED);
      const rows = data.y_train.length, testRows = data.y_test.length;
      const order = Int32Array.from({length: rows}, (_, i) => i);
      const test = Int32Array.from({length: testRows}, (_, i) => i);
      const ready = {type:'device', backend:tf.getBackend()};
      yield ready;
      const started = performance.now();
      let lastUpdate = started, stopped = false, epochsDone = 0;
      const lossOf = (x, ids) => {
        const out = forward(x, true);
        if (!classification) return out.sub(tf.tensor2d(Array.from(ids, i => data.y_train[i]), [ids.length, 1])).square().mean();
        const labels = tf.oneHot(tf.tensor1d(Int32Array.from(ids, i => data.y_train[i]), 'int32'), data.outputs);
        return tf.losses.softmaxCrossEntropy(labels, out);
      };
      // Score in bounded batches. Aggregate across the entire split for R².
      const score = async (split, indices) => {
        let loss = 0, correct = 0, sum = 0, squares = 0;
        for (let start = 0; start < indices.length; start += batch) {
          if (split === 'train' && control.stop) return [0,0];
          const ids = indices.subarray(start, start + batch);
          const out = tf.tidy(() => forward(inputs(data, split, ids), false));
          const scores = await out.data();
          out.dispose();
          ids.forEach((row, i) => {
            const y = data['y_' + split][row];
            if (classification) {
              const logits = scores.subarray(i * data.outputs, (i + 1) * data.outputs);
              const max = Math.max(...logits);
              if (logits.indexOf(max) === y) correct++;
              loss += Math.log(logits.reduce((acc, v) => acc + Math.exp(v - max), 0)) + max - logits[y];
            } else {
              loss += (scores[i] - y) ** 2;
              sum += y;
              squares += y * y;
            }
          });
          if (performance.now() - lastUpdate > 140) {
            control.progress?.(ids.length + start, split);
            await yieldToPage();
            lastUpdate = performance.now();
          }
        }
        if (!Number.isFinite(loss)) throw new ModelProblem('Try a smaller step size. The model produced invalid numbers.');
        return [loss / indices.length, classification ? correct / indices.length : 1 - loss / Math.max(squares - sum * sum / indices.length, 1e-12)];
      };
      let testLoss, testMetric;
      for (let epoch = 1; epoch <= epochs; epoch++) {
        const progress = (count, split) => ({type:'progress', epoch, epochs, phase:split ? 'Scoring' : 'Training',
          batch:count + (split ? rows : 0) + (split === 'test' ? rows : 0), batches:2 * rows + testRows});
        control.progress = (n, split) => control.report?.(progress(n, split));
        for (let i = rows - 1; i > 0; i--) {
          const j = Math.floor(random() * (i + 1));
          [order[i], order[j]] = [order[j], order[i]];
        }
        for (let start = 0; start < rows; start += batch) {
          if (control.stop) break;
          const ids = order.subarray(start, start + batch);
          const cost = tf.tidy(() => {
            const x = inputs(data, 'train', ids);
            return optimizer.minimize(() => lossOf(x, ids));
          });
          const value = (await cost.data())[0];
          cost.dispose();
          if (!Number.isFinite(value)) throw new ModelProblem('Training diverged. Try a smaller step size.');
          if (performance.now() - lastUpdate > 140 || start + batch >= rows) {
            yield progress(start + ids.length);
            await yieldToPage();
            lastUpdate = performance.now();
          }
        }
        const [loss, metric] = await score('train', order);
        [testLoss, testMetric] = await score('test', test);
        if (control.stop) { stopped = true; break; }
        epochsDone = epoch;
        yield {type:'epoch', epoch, epochs, loss, metric, val_loss:testLoss, val_metric:testMetric};
      }
      const picks = data.examples;
      const examples = data.shape ? picks : picks.map(r => data.features.map((_, c) =>
        Math.round((data.x_test[r * data.features.length + c] * data.std[c] + data.mean[c]) * 1000) / 1000));
      const actual = picks.map(r => classification ? data.y_test[r] : data.y_test[r] * data.y_std + data.y_mean);
      const pixels = data.shape && picks.map(i => data.x_test.slice(i * product(data.shape), (i + 1) * product(data.shape)));
      current = run;
      yield {type:'done', feature_names:data.features, examples, pixels, shape:data.shape, actual, class_names:data.classes,
        seconds:(performance.now()-started)/1000, loss:testLoss, metric:testMetric, stopped, epochs_done:epochsDone, epochs, browser:true};
    } finally {
      optimizer?.dispose();
      if (current !== run) disposeRun(run);
    }
  }

  function predict({values, sample}) {
    if (!current) throw new ModelProblem('Train again before testing.');
    const {data, classification, trainable} = current;
    const tf = globalThis.tf;
    return tf.tidy(() => {
      const x = data.shape ? inputs(data, 'test', [sample]) :
        tf.tensor2d([values.map((v, i) => (v - data.mean[i]) / data.std[i])]);
      const out = forwardAll(trainable, x, false);
      if (classification) {
        const probabilities = Array.from(softmax(out, 1).dataSync());
        return {class: probabilities.indexOf(Math.max(...probabilities)), probabilities};
      }
      return {value: out.dataSync()[0] * data.y_std + data.y_mean};
    });
  }

  return {BrowserUnavailable, ModelProblem, checkShapes, train, predict, loadDataset,
    forget() { disposeRun(current); current = null; }};
})();
