/* NeuroLab browser trainer.
   Trains models right in the student's browser with TensorFlow.js, so the server does not have to
   run PyTorch: numeric models on the CPU, image models on the graphics card (CPU if there is none).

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
  function loadScripts() {
    tfPromise ??= (async () => {
      if (!window.tf) {
        for (const src of TF_SOURCES) {
          try { await addScript(src); if (window.tf) break; } catch { /* try the next one */ }
        }
      }
      if (!window.tf) throw new BrowserUnavailable('TensorFlow.js did not load');
      return window.tf;
    })();
    tfPromise.catch(() => { tfPromise = null; });   // allow another try next time
    return tfPromise;
  }

  // Numeric models are tiny, so the CPU is fastest. Image models use the graphics card when there is one.
  async function useBackend(kind) {
    const tf = await loadScripts();
    const wanted = kind === 'image' && tf.findBackend('webgl') ? ['webgl', 'cpu'] : ['cpu'];
    for (const name of wanted) {
      try {
        if (tf.getBackend() !== name && !(await tf.setBackend(name))) continue;
        await tf.ready();
        return tf;
      } catch { /* try the next backend */ }
    }
    throw new BrowserUnavailable('TensorFlow.js has no usable backend');
  }

  // ---- datasets. Numeric ones are one JSON file. Image ones are a JSON file plus picture sheets.
  const datasetCache = new Map();
  async function fetchOrThrow(path, kind) {
    let response;
    try { response = await fetch(new URL(path, document.baseURI)); }
    catch { throw new BrowserUnavailable('network error loading ' + path); }
    if (!response.ok) throw new BrowserUnavailable('no browser copy of ' + path);
    try { return kind === 'json' ? await response.json() : await response.blob(); }
    catch { throw new BrowserUnavailable(path + ' is not valid'); }
  }

  // A sheet is many small pictures in a grid. Returns their pixels as bytes, picture after picture,
  // each stored height × width × channels, which is the layout TensorFlow.js wants.
  async function readSheet(path, count, size, channels, columns) {
    const blob = await fetchOrThrow(path, 'blob');
    let bitmap;
    try { bitmap = await createImageBitmap(blob, {colorSpaceConversion: 'none'}); }
    catch { throw new BrowserUnavailable('could not read ' + path); }
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext('2d', {willReadFrequently: true});
    context.drawImage(bitmap, 0, 0);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    const out = new Uint8Array(count * size * size * channels);
    for (let n = 0; n < count; n++) {
      const left = (n % columns) * size, top = Math.floor(n / columns) * size;
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const from = ((top + y) * canvas.width + left + x) * 4;
          const to = ((n * size + y) * size + x) * channels;
          for (let c = 0; c < channels; c++) out[to + c] = pixels[from + c];   // gray sheets repeat one value in R, G, B
        }
      }
    }
    bitmap.close?.();
    return out;
  }

  async function loadDataset(id) {
    if (!datasetCache.has(id)) {
      const request = (async () => {
        const meta = await fetchOrThrow(`browser-data/${id}.json`, 'json');
        if (!meta.image) return meta;
        const [train, test] = await Promise.all([
          readSheet('browser-data/' + meta.train_sheet, meta.n_train, meta.size, meta.channels, meta.columns),
          readSheet('browser-data/' + meta.test_sheet, meta.n_test, meta.size, meta.channels, meta.columns)]);
        return {...meta, train, test};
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
  // A shape is the size of ONE example: [features] for a list of numbers, [channels, height, width]
  // for an image. Images are kept as height × width × channels inside TensorFlow.js.
  const asInt = (value, name) => {
    const number = Number(value);
    if (!Number.isFinite(number)) throw new ModelProblem(`${name} must be a number.`);
    return Math.trunc(number);
  };
  const plural = n => (n === 1 ? '' : 's');
  const tupleText = shape => `(${shape.join(', ')}${shape.length === 1 ? ',' : ''})`;
  const product = shape => shape.reduce((a, b) => a * b, 1);

  const needList = (shape, i, name) => {
    if (shape.length !== 1) {
      throw new ModelProblem(`Layer ${i} (${name}) works on a flat list of numbers, but it receives an image shaped ${shape.join(' × ')}. Add a Flatten layer before it.`);
    }
  };
  const needImage = (shape, i, name) => {
    if (shape.length !== 3) {
      throw new ModelProblem(`Layer ${i} (${name}) needs an image (channels × height × width), but it receives a flat list of ${shape[0]} numbers.`);
    }
  };
  const tooBig = (i, name, shape) => new ModelProblem(
    `Layer ${i} (${name}) can't accept data of shape ${tupleText(shape)}: the kernel is bigger than the image.`);
  const uniform = (ctx, count, bound) => Float32Array.from({length: count}, () => (ctx.random() * 2 - 1) * bound);
  const plain = (shape, forward) => ({out: shape, count: 0, make() { this.vars = []; }, forward});
  const poolSize = (size, kernel, stride, padding) => Math.floor((size + 2 * padding - kernel) / stride) + 1;

  function softmax(x, axis) {
    const tf = window.tf;
    const e = tf.exp(x.sub(x.max(axis, true)));   // subtracting the max keeps exp() from overflowing
    return e.div(e.sum(axis, true));
  }

  // Each entry checks the incoming shape, builds its weights and returns
  // {out: shape, count, make(tf), vars, forward(x, training)}.
  const LAYER_BUILDERS = {
    Linear(p, shape, i, ctx) {
      needList(shape, i, 'Linear');
      const inF = asInt(p.in_features, 'in_features'), outF = asInt(p.out_features, 'out_features');
      if (inF < 1 || outF < 1) throw new ModelProblem(`Layer ${i} (Linear) needs in_features and out_features of at least 1.`);
      if (shape[0] !== inF) {
        throw new ModelProblem(`Layer ${i} (Linear) expects ${inF} inputs but receives ${shape[0]}. Set its in_features to ${shape[0]}.`);
      }
      const bias = p.bias !== false;
      const bound = 1 / Math.sqrt(inF);            // PyTorch's default starting range for Linear
      return {
        out: [outF], count: inF * outF + (bias ? outF : 0),
        make(tf) {
          this.w = tf.variable(tf.tensor2d(uniform(ctx, inF * outF, bound), [inF, outF]));
          this.b = bias ? tf.variable(tf.tensor1d(uniform(ctx, outF, bound))) : null;
          this.vars = bias ? [this.w, this.b] : [this.w];
        },
        forward(x) { const y = x.matMul(this.w); return this.b ? y.add(this.b) : y; }
      };
    },
    Identity: (p, s) => plain(s, x => x),
    ReLU: (p, s) => plain(s, x => window.tf.relu(x)),
    LeakyReLU(p, s) {
      const slope = Number(p.negative_slope ?? 0.01);
      return plain(s, x => window.tf.leakyRelu(x, slope));
    },
    Sigmoid: (p, s) => plain(s, x => window.tf.sigmoid(x)),
    Tanh: (p, s) => plain(s, x => window.tf.tanh(x)),
    GELU(p, s) {
      const tanhForm = p.approximate === 'tanh';
      return plain(s, x => {
        const tf = window.tf;
        if (!tanhForm) return x.mul(tf.erf(x.mul(Math.SQRT1_2)).add(1)).mul(0.5);
        const inner = x.add(x.pow(3).mul(0.044715)).mul(Math.sqrt(2 / Math.PI));
        return x.mul(tf.tanh(inner).add(1)).mul(0.5);
      });
    },
    ELU(p, s) {
      const alpha = Number(p.alpha ?? 1);
      // relu(x) + alpha * (exp(min(x, 0)) - 1), written so every step has a gradient
      return plain(s, x => x.relu().add(window.tf.exp(x.minimum(0)).sub(1).mul(alpha)));
    },
    Softmax(p, shape, i) {
      if (shape.length !== 1) throw new BrowserUnavailable('Softmax on images is handled by the server');
      const dim = asInt(p.dim ?? 1, 'dim');
      const axis = dim < 0 ? dim + 2 : dim;
      if (axis < 0 || axis > 1) throw new ModelProblem(`Layer ${i} (Softmax) has dim ${dim}, but the data only has dimensions 0 and 1.`);
      return {...plain(shape, x => softmax(x, axis)), isSoftmax: true};
    },
    Flatten: (p, shape) => plain([product(shape)], x => (x.rank === 2 ? x : x.reshape([x.shape[0], -1]))),
    Unflatten(p, shape, i) {
      const dim = asInt(p.dim ?? 1, 'dim');
      const sizes = (Array.isArray(p.unflattened_size) ? p.unflattened_size : [p.unflattened_size]).map(Number);
      if (dim !== 1 || shape.length !== 1 || sizes.length !== 3) throw new BrowserUnavailable('this Unflatten is handled by the server');
      if (sizes.some(n => !Number.isInteger(n) || n < 1) || product(sizes) !== shape[0]) {
        throw new ModelProblem(`Layer ${i} (Unflatten) can't split ${shape[0]} values into ${sizes.join(' × ')}.`);
      }
      const [c, h, w] = sizes;
      return plain(sizes, x => x.reshape([x.shape[0], c, h, w]).transpose([0, 2, 3, 1]));
    },
    Conv2d(p, shape, i, ctx) {
      needImage(shape, i, 'Conv2d');
      const [channels, height, width] = shape;
      const inC = asInt(p.in_channels, 'in'), outC = asInt(p.out_channels, 'out'), k = asInt(p.kernel_size, 'kernel');
      const stride = asInt(p.stride ?? 1, 'stride'), padding = asInt(p.padding ?? 0, 'padding'), bias = p.bias !== false;
      if (inC < 1 || outC < 1 || k < 1 || stride < 1 || padding < 0) throw new ModelProblem(`Layer ${i} (Conv2d) has a setting that is too small.`);
      if (channels !== inC) throw new ModelProblem(`Layer ${i} (Conv2d) expects ${inC} channel(s) but receives ${channels}.`);
      const oh = poolSize(height, k, stride, padding), ow = poolSize(width, k, stride, padding);
      if (oh < 1 || ow < 1) throw tooBig(i, 'Conv2d', shape);
      const bound = 1 / Math.sqrt(inC * k * k);
      return {
        out: [outC, oh, ow], count: inC * outC * k * k + (bias ? outC : 0),
        make(tf) {
          this.w = tf.variable(tf.tensor4d(uniform(ctx, k * k * inC * outC, bound), [k, k, inC, outC]));
          this.b = bias ? tf.variable(tf.tensor1d(uniform(ctx, outC, bound))) : null;
          this.vars = bias ? [this.w, this.b] : [this.w];
        },
        forward(x) {
          const y = window.tf.conv2d(x, this.w, stride, padding === 0 ? 'valid' : padding);
          return this.b ? y.add(this.b) : y;
        }
      };
    },
    ConvTranspose2d(p, shape, i, ctx) {
      needImage(shape, i, 'ConvTranspose2d');
      const [channels, height, width] = shape;
      const inC = asInt(p.in_channels, 'in'), outC = asInt(p.out_channels, 'out'), k = asInt(p.kernel_size, 'kernel');
      const stride = asInt(p.stride ?? 1, 'stride'), padding = asInt(p.padding ?? 0, 'padding'), bias = p.bias !== false;
      if (inC < 1 || outC < 1 || k < 1 || stride < 1 || padding < 0) throw new ModelProblem(`Layer ${i} (ConvTranspose2d) has a setting that is too small.`);
      if (channels !== inC) throw new ModelProblem(`Layer ${i} (ConvTranspose2d) expects ${inC} channel(s) but receives ${channels}.`);
      const oh = (height - 1) * stride - 2 * padding + k, ow = (width - 1) * stride - 2 * padding + k;
      if (oh < 1 || ow < 1) throw tooBig(i, 'ConvTranspose2d', shape);
      const bound = 1 / Math.sqrt(outC * k * k);   // PyTorch measures this layer's fan-in on the output side
      return {
        out: [outC, oh, ow], count: inC * outC * k * k + (bias ? outC : 0),
        make(tf) {
          this.w = tf.variable(tf.tensor4d(uniform(ctx, k * k * outC * inC, bound), [k, k, outC, inC]));
          this.b = bias ? tf.variable(tf.tensor1d(uniform(ctx, outC, bound))) : null;
          this.vars = bias ? [this.w, this.b] : [this.w];
        },
        forward(x) {
          const y = window.tf.conv2dTranspose(x, this.w, [x.shape[0], oh, ow, outC], stride, padding === 0 ? 'valid' : padding);
          return this.b ? y.add(this.b) : y;
        }
      };
    },
    MaxPool2d(p, shape, i) {
      needImage(shape, i, 'MaxPool2d');
      const [channels, height, width] = shape;
      const k = asInt(p.kernel_size, 'kernel'), stride = asInt(p.stride || k, 'stride'), padding = asInt(p.padding || 0, 'padding');
      if (k < 1 || stride < 1 || padding < 0 || padding > k / 2) throw new ModelProblem(`Layer ${i} (MaxPool2d) needs padding of at most half the kernel size.`);
      const oh = poolSize(height, k, stride, padding), ow = poolSize(width, k, stride, padding);
      if (oh < 1 || ow < 1) throw tooBig(i, 'MaxPool2d', shape);
      return plain([channels, oh, ow], x => window.tf.maxPool(x, k, stride, padding === 0 ? 'valid' : padding, padding === 0 ? undefined : 'floor'));
    },
    AvgPool2d(p, shape, i) {
      needImage(shape, i, 'AvgPool2d');
      const [channels, height, width] = shape;
      const k = asInt(p.kernel_size, 'kernel'), stride = asInt(p.stride || k, 'stride'), padding = asInt(p.padding || 0, 'padding');
      if (padding) throw new BrowserUnavailable('AvgPool2d with padding is handled by the server');   // averages edges differently
      if (k < 1 || stride < 1) throw new ModelProblem(`Layer ${i} (AvgPool2d) has a setting that is too small.`);
      const oh = poolSize(height, k, stride, 0), ow = poolSize(width, k, stride, 0);
      if (oh < 1 || ow < 1) throw tooBig(i, 'AvgPool2d', shape);
      return plain([channels, oh, ow], x => window.tf.avgPool(x, k, stride, 'valid'));
    },
    AdaptiveAvgPool2d(p, shape, i) {
      needImage(shape, i, 'AdaptiveAvgPool2d');
      const [channels, height, width] = shape;
      const size = (Array.isArray(p.output_size) ? p.output_size : [p.output_size, p.output_size]).map(Number);
      const [oh, ow] = size.length === 1 ? [size[0], size[0]] : size;
      if (!(oh >= 1 && ow >= 1)) throw new ModelProblem(`Layer ${i} (AdaptiveAvgPool2d) needs an output size of at least 1.`);
      if (height % oh || width % ow) throw new BrowserUnavailable('uneven adaptive pooling is handled by the server');
      const window2 = [height / oh, width / ow];
      return plain([channels, oh, ow], x => window.tf.avgPool(x, window2, window2, 'valid'));
    },
    BatchNorm1d(p, shape, i) {
      needList(shape, i, 'BatchNorm1d');
      const n = asInt(p.num_features, 'num_features');
      if (n !== shape[0]) {
        throw new ModelProblem(`Layer ${i} (BatchNorm1d) expects ${n} features but receives ${shape[0]}. Set its num_features to ${shape[0]}.`);
      }
      return batchNorm(shape, n);
    },
    BatchNorm2d(p, shape, i) {
      needImage(shape, i, 'BatchNorm2d');
      const n = asInt(p.num_features, 'num_features');
      if (n !== shape[0]) throw new ModelProblem(`Layer ${i} (BatchNorm2d) expects ${n} channel(s) but receives ${shape[0]}.`);
      return batchNorm(shape, n);
    },
    LayerNorm(p, shape, i) {
      if (shape.length !== 1) throw new BrowserUnavailable('LayerNorm on images is handled by the server');
      const n = asInt(p.normalized_shape, 'normalized_shape');
      if (n !== shape[0]) {
        throw new ModelProblem(`Layer ${i} (LayerNorm) expects ${n} features but receives ${shape[0]}. Set its shape to ${shape[0]}.`);
      }
      const eps = 1e-5;
      return {
        out: shape, count: 2 * n,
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
    Dropout(p, shape, i, ctx) {
      const rate = Number(p.p);
      if (!(rate >= 0 && rate < 1)) throw new ModelProblem(`Layer ${i} (Dropout) needs p from 0 up to (not including) 1.`);
      return plain(shape, (x, training) => {
        if (!training || rate === 0) return x;
        const keep = 1 - rate;
        const mask = Float32Array.from({length: product(x.shape)}, () => (ctx.random() < keep ? 1 / keep : 0));
        return x.mul(window.tf.tensor(mask, x.shape));     // a fresh random mask every batch
      });
    },
    Dropout2d(p, shape, i, ctx) {
      if (shape.length !== 3) throw new BrowserUnavailable('Dropout2d on a flat list is handled by the server');
      const rate = Number(p.p);
      if (!(rate >= 0 && rate < 1)) throw new ModelProblem(`Layer ${i} (Dropout2d) needs p from 0 up to (not including) 1.`);
      return plain(shape, (x, training) => {
        if (!training || rate === 0) return x;
        const keep = 1 - rate, [rows, , , channels] = x.shape;
        const mask = Float32Array.from({length: rows * channels}, () => (ctx.random() < keep ? 1 / keep : 0));
        return x.mul(window.tf.tensor4d(mask, [rows, 1, 1, channels]));   // whole channels switch off together
      });
    }
  };

  // One batch-norm for both lists (N, features) and images (N, H, W, channels): the features or
  // channels are always the last axis, so the same code averages over every other axis.
  function batchNorm(shape, n) {
    const eps = 1e-5, momentum = 0.1;
    return {
      out: shape, count: 2 * n,
      make(tf) {
        this.gamma = tf.variable(tf.ones([n]));
        this.beta = tf.variable(tf.zeros([n]));
        this.runMean = tf.variable(tf.zeros([n]), false);   // running averages are not learned
        this.runVar = tf.variable(tf.ones([n]), false);
        this.vars = [this.gamma, this.beta];
      },
      forward(x, training) {
        let mean, variance;
        if (training) {
          const axes = x.rank === 2 ? 0 : [0, 1, 2];
          mean = x.mean(axes);
          variance = x.sub(mean).square().mean(axes);
          const rows = product(x.shape) / n, unbiased = rows > 1 ? rows / (rows - 1) : 1;
          this.runMean.assign(this.runMean.mul(1 - momentum).add(mean.mul(momentum)));
          this.runVar.assign(this.runVar.mul(1 - momentum).add(variance.mul(momentum * unbiased)));
        } else {
          mean = this.runMean;
          variance = this.runVar;
        }
        return x.sub(mean).div(variance.add(eps).sqrt()).mul(this.gamma).add(this.beta);
      }
    };
  }

  // Check every layer against the data shape and count parameters, without making any tensors.
  // Throws ModelProblem for mistakes a student can fix, BrowserUnavailable for blocks only the server knows.
  function plan(layers, inputShape, outputs, mode, wording = {thing: 'dataset', per: 'per example'}) {
    if (!layers.length) throw new ModelProblem('Add at least one layer to train.');
    const ctx = {random: rng(SEED + 1)};
    let shape = inputShape;
    const built = layers.map((layer, index) => {
      const make = LAYER_BUILDERS[layer.type];
      if (!make) throw new BrowserUnavailable('layer ' + layer.type + ' is not supported in the browser');
      const item = make(layer.params || {}, shape, index + 1, ctx);
      item.type = layer.type;
      item.index = index + 1;
      shape = item.out;
      return item;
    });
    if (shape.length !== 1 || shape[0] !== outputs) {
      throw new ModelProblem(`The last layer outputs ${tupleText(shape)} but this ${wording.thing} needs ${outputs} value${plural(outputs)} ${wording.per}.`);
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
  // inputShape is [features] for a list of numbers or [channels, height, width] for an image.
  function checkShapes(spec, inputShape, outputs, wording) {
    try {
      plan(spec.model, inputShape, outputs, spec.mode, wording);
      return {ok: true};
    } catch (error) {
      if (error instanceof ModelProblem) return {ok: false, message: error.message};
      throw error;
    }
  }

  function validateTraining(config, image) {
    const epochs = Math.trunc(Number(config.epochs ?? 20));
    const lr = Number(config.learning_rate ?? 0.001);
    const name = config.optimizer ?? 'Adam';
    const batch = Math.trunc(Number(image ? config.batch_size ?? 32 : 32));
    if (!(batch >= 1 && batch <= 1024)) throw new ModelProblem('Batch size must be between 1 and 1024.');
    if (!(epochs >= 1 && epochs <= MAX_EPOCHS)) throw new ModelProblem(`Rounds must be between 1 and ${MAX_EPOCHS}.`);
    if (!(lr > 0 && lr <= 1)) throw new ModelProblem('Step size must be greater than 0 and at most 1.');
    if (!OPTIMIZERS.includes(name)) throw new ModelProblem(`Unknown optimizer "${name}".`);
    // Advanced settings. When a setting is missing, PyTorch's defaults apply (weight decay 0.01 for AdamW, otherwise none).
    const decay = config.weight_decay == null ? (name === 'AdamW' ? 0.01 : 0) : Number(config.weight_decay);
    if (!(decay >= 0 && decay <= 1)) throw new ModelProblem('Weight decay must be between 0 and 1.');
    const momentum = config.momentum == null || !['SGD', 'RMSprop'].includes(name) ? 0 : Number(config.momentum);
    if (!(momentum >= 0 && momentum <= 0.99)) throw new ModelProblem('Momentum must be between 0 and 0.99.');
    const nesterov = name === 'SGD' && !!config.nesterov && momentum > 0;
    return {epochs, lr, name, batch, decay, momentum, nesterov};
  }

  // Returns {minimize(lossFn) -> cost tensor, dispose()}. Adam and SGD come from TensorFlow.js.
  // RMSprop is written out here because TensorFlow.js puts its epsilon inside the square root and
  // PyTorch puts it outside, which changes the first steps a lot.
  function makeOptimizer(tf, name, lr, vars, options = {}) {
    const {decay = 0, momentum = 0, nesterov = false} = options;
    // Adam, SGD and RMSprop add weight decay to the gradient (an L2 penalty, like PyTorch). AdamW applies
    // its decay separately, in the training loop, so it is not added here.
    const penalized = name !== 'AdamW' && decay > 0;
    const withDecay = lossFn => penalized
      ? () => lossFn().add(tf.addN(vars.map(v => v.square().sum())).mul(decay / 2))
      : lossFn;
    if (name === 'RMSprop') {
      const average = new Map(vars.map(v => [v.name, tf.variable(tf.zerosLike(v), false)]));
      const buffer = new Map(momentum > 0 ? vars.map(v => [v.name, tf.variable(tf.zerosLike(v), false)]) : []);
      return {
        minimize(lossFn) {
          const {value, grads} = tf.variableGrads(withDecay(lossFn), vars);
          tf.tidy(() => vars.forEach(v => {
            const g = grads[v.name], square = average.get(v.name);
            square.assign(square.mul(0.99).add(g.square().mul(0.01)));
            const step = g.div(square.sqrt().add(1e-8));
            if (momentum > 0) {
              const moving = buffer.get(v.name);
              moving.assign(moving.mul(momentum).add(step));
              v.assign(v.sub(moving.mul(lr)));
            } else {
              v.assign(v.sub(step.mul(lr)));
            }
          }));
          Object.values(grads).forEach(g => g.dispose());
          return value;
        },
        dispose() { average.forEach(t => t.dispose()); buffer.forEach(t => t.dispose()); }
      };
    }
    const optimizer = name === 'SGD'
      ? (momentum > 0 ? tf.train.momentum(lr, momentum, nesterov) : tf.train.sgd(lr))
      : tf.train.adam(lr, 0.9, 0.999, 1e-8);   // Adam and AdamW
    return {minimize: lossFn => optimizer.minimize(withDecay(lossFn), true, vars), dispose: () => optimizer.dispose()};
  }

  // ---------------------------------------------------------------- training
  const yieldToPage = () => new Promise(resolve => setTimeout(resolve, 0));
  let current = null;       // the most recently trained model, used by predict()

  function disposeRun(run) {
    if (!run) return;
    try { run.built.forEach(item => (item.vars || []).forEach(v => v.dispose())); } catch { /* already gone */ }
    try { run.built.forEach(item => ['runMean', 'runVar'].forEach(k => item[k]?.dispose())); } catch { /* already gone */ }
    try { run.pickPixels?.dispose(); } catch { /* already gone */ }
  }

  function forwardAll(built, x, training) {
    return built.reduce((value, item) => item.forward(value, training), x);
  }

  const sliceRows = (tensor, start, count) => tensor.slice(
    [start, ...Array(tensor.rank - 1).fill(0)], [count, ...Array(tensor.rank - 1).fill(-1)]);

  // Turn one picture (bytes, height × width × channels) into a small PNG the page can show.
  function pictureURL(bytes, offset, size, channels) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const context = canvas.getContext('2d');
    const image = context.createImageData(size, size);
    for (let p = 0; p < size * size; p++) {
      for (let c = 0; c < 3; c++) image.data[p * 4 + c] = bytes[offset + p * channels + (channels === 1 ? 0 : c)];
      image.data[p * 4 + 3] = 255;
    }
    context.putImageData(image, 0, 0);
    return canvas.toDataURL('image/png');
  }

  /* Async generator with the same events as the server's /train stream:
     {type:'progress'}, {type:'epoch'}, then {type:'done'}. `control` has two flags the page can set:
     control.stop (finish early, keep what was learned) and control.cancel (throw away the run). */
  async function* train(spec, dataset, control) {
    const isImage = spec.task === 'image';
    disposeRun(current);                  // free the last model before the backend may change
    current = null;
    const tf = await useBackend(isImage ? 'image' : 'table');
    const {epochs, lr, name, batch, decay, momentum, nesterov} = validateTraining(spec.training || {}, isImage);
    const classification = spec.task !== 'regression';
    const data = await loadDataset(dataset);
    if (!!data.image !== isImage) throw new BrowserUnavailable('dataset does not match the task');
    const inputShape = isImage ? [data.channels, data.size, data.size] : [data.features.length];
    const {built, ctx} = plan(spec.model, inputShape, data.outputs, spec.mode);

    // Like the server, train on raw scores and put a final Softmax back only for predictions.
    const hadSoftmax = !!built.at(-1).isSoftmax;
    const trainable = hadSoftmax ? built.slice(0, -1) : built;
    if (!trainable.length) throw new ModelProblem('Add a layer before the Softmax.');
    built.forEach(item => item.make(tf));
    control.afterBuild?.(built);                              // test hook
    const run = {built, trainable, hadSoftmax, data, classification, isImage, inputShape};
    const vars = trainable.flatMap(item => item.vars);
    const optimizer = makeOptimizer(tf, name, lr, vars, {decay, momentum, nesterov});
    const random = rng(SEED);

    const rows = data.y_train.length, testRows = data.y_test.length, outputs = data.outputs;
    const exampleShape = isImage ? [data.size, data.size, data.channels] : inputShape;
    const floats = bytes => Float32Array.from(bytes, v => v / 255);
    const tensors = {
      xt: tf.tensor(isImage ? floats(data.train) : Float32Array.from(data.x_train), [rows, ...exampleShape]),
      xv: tf.tensor(isImage ? floats(data.test) : Float32Array.from(data.x_test), [testRows, ...exampleShape]),
      yt: classification ? tf.tensor1d(Int32Array.from(data.y_train), 'int32') : tf.tensor2d(Float32Array.from(data.y_train), [rows, 1]),
      yv: classification ? tf.tensor1d(Int32Array.from(data.y_test), 'int32') : tf.tensor2d(Float32Array.from(data.y_test), [testRows, 1])
    };
    const lossOf = (out, y) => tf.tidy(() => classification
      ? tf.logSumExp(out, 1, true).sub(out).mul(tf.oneHot(y, outputs).cast('float32')).sum(1).mean()   // cross-entropy
      : out.sub(y).square().mean());                                                                    // mean squared error
    const chunk = isImage ? 250 : 4096;       // score big sets a piece at a time so images never fill memory
    const evaluate = (x, y, count) => {
      let lossSum = 0, correct = 0, residual = 0;
      const mean = classification ? 0 : tf.tidy(() => y.mean().dataSync()[0]);
      let spread = 0;
      for (let start = 0; start < count; start += chunk) {
        const size = Math.min(chunk, count - start);
        tf.tidy(() => {
          const xb = sliceRows(x, start, size), yb = sliceRows(y, start, size);
          const out = forwardAll(trainable, xb, false);
          lossSum += lossOf(out, yb).dataSync()[0] * size;
          if (classification) correct += out.argMax(1).equal(yb).cast('float32').sum().dataSync()[0];
          else {
            residual += yb.sub(out).square().sum().dataSync()[0];
            spread += yb.sub(mean).square().sum().dataSync()[0];
          }
        });
      }
      return [lossSum / count, classification ? correct / count : 1 - residual / Math.max(spread, 1e-12)];   // accuracy or R²
    };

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
            // AdamW's decoupled weight decay shrinks the weights the gradient was measured at, then takes the
            // usual Adam step. So: remember the weights, step, then subtract lr * decay * (the remembered weights).
            const before = name === 'AdamW' && decay > 0 ? vars.map(v => v.clone()) : null;
            const cost = tf.tidy(() => {
              const xb = sliceRows(shuffled[0], start, size), yb = sliceRows(shuffled[1], start, size);
              return optimizer.minimize(() => lossOf(forwardAll(trainable, xb, true), yb));
            });
            if (before) {
              tf.tidy(() => vars.forEach((v, k) => v.assign(v.sub(before[k].mul(lr * decay)))));
              before.forEach(t => t.dispose());
            }
            // Reading the loss makes the computer wait for the graphics card, so images check it every few batches.
            if (!isImage || index % 8 === 0 || index === batches) {
              const value = cost.dataSync()[0];
              if (!Number.isFinite(value)) throw new ModelProblem('Training diverged (loss became NaN). Try a smaller step size.');
            }
            cost.dispose();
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
        const [trainLoss, trainMetric] = evaluate(tensors.xt, tensors.yt, rows);
        const [testLoss, testMetric] = evaluate(tensors.xv, tensors.yv, testRows);
        epochsDone = epoch;
        yield {type: 'epoch', epoch, epochs, loss: trainLoss, metric: trainMetric, val_loss: testLoss, val_metric: testMetric};
        await yieldToPage();
        if (control.cancel) return;
      }
      const [testLoss, testMetric] = evaluate(tensors.xv, tensors.yv, testRows);   // also scores a run that was stopped early

      const picks = data.examples;
      let examples, images = null, actual;
      if (isImage) {
        const each = data.size * data.size * data.channels;
        examples = picks;                                    // image examples are positions in the test set
        images = picks.map(r => pictureURL(data.test, r * each, data.size, data.channels));
        run.pickRows = new Map(picks.map((r, k) => [r, k]));
        run.pickPixels = tf.keep(tf.tensor(Float32Array.from(picks.flatMap(r => Array.from(data.test.subarray(r * each, (r + 1) * each), v => v / 255))),
          [picks.length, ...exampleShape]));
        actual = picks.map(r => data.y_test[r]);
      } else {
        examples = picks.map(r => Array.from({length: inputShape[0]}, (_, c) =>
          Math.round((data.x_test[r * inputShape[0] + c] * data.std[c] + data.mean[c]) * 1000) / 1000));
        actual = picks.map(r => classification ? data.y_test[r] : data.y_test[r] * data.y_std + data.y_mean);
      }
      current = run;                                        // keep the trained weights for Test
      yield {
        type: 'done', feature_names: isImage ? null : data.features, examples, images, actual, class_names: data.classes,
        seconds: (performance.now() - started) / 1000, loss: testLoss, metric: testMetric,
        stopped, epochs_done: epochsDone, epochs, browser: true
      };
    } finally {
      Object.values(tensors).forEach(t => t.dispose());
      optimizer.dispose();
      if (current !== run) disposeRun(run);                // cancelled or failed: free the weights
    }
  }

  function answer(run, out) {
    const tf = window.tf;
    if (run.classification) {
      const probabilities = Array.from(softmax(out, 1).dataSync());
      return {class: probabilities.indexOf(Math.max(...probabilities)), probabilities};
    }
    return {value: out.dataSync()[0] * run.data.y_std + run.data.y_mean};
  }

  // Same answers as the server's /predict. Numbers in, for the numeric tasks:
  function predict(values) {
    const run = current;
    if (!run) throw new ModelProblem('That trained model is no longer available. Train again.');
    const {data, trainable, inputShape} = run;
    if (run.isImage) throw new ModelProblem('Pick a test image instead.');
    if (!Array.isArray(values) || values.length !== inputShape[0]) throw new ModelProblem(`Expected ${inputShape[0]} values.`);
    const tf = window.tf;
    const standardized = values.map((v, i) => (v - data.mean[i]) / data.std[i]);
    return tf.tidy(() => answer(run, forwardAll(trainable, tf.tensor2d(Float32Array.from(standardized), [1, inputShape[0]]), false)));
  }

  // ...and a test-set position in, for the image tasks:
  function predictSample(position) {
    const run = current;
    if (!run || !run.isImage) throw new ModelProblem('That trained model is no longer available. Train again.');
    const k = run.pickRows.get(position);
    if (k === undefined) throw new ModelProblem('That test image is no longer available. Train again.');
    const tf = window.tf;
    return tf.tidy(() => answer(run, forwardAll(run.trainable, sliceRows(run.pickPixels, k, 1), false)));
  }

  return {
    BrowserUnavailable, ModelProblem, checkShapes, train, predict, predictSample, loadTF: loadScripts, loadDataset,
    useBackend,
    // Used by rl.js (reinforcement learning), which trains with the same layers, optimizers and checks.
    kit: {plan, forwardAll, makeOptimizer, validateTraining, rng, ModelProblem},
    forget() { disposeRun(current); current = null; },
    ready: () => !!current,
    _internals: {plan, forwardAll, makeOptimizer, current: () => current}   // used by the automated tests only
  };
})();