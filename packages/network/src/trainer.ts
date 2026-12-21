import type { EvalMetrics } from "./genome";

/**
 * A genuine, tiny, pure-TypeScript character language model.
 *
 * It is a 1-hidden-layer MLP over a fixed byte context window, trained with
 * real SGD on real data in the dataset. It is NOT an LLM and NOT a substitute
 * for one — it is a small working model used to prove the experiment →
 * artifact → commitment → evaluation pipeline end to end without a GPU or
 * downloading weights.
 */

export interface TinyLmConfig {
  context: number;
  embedDim: number;
  hiddenDim: number;
  epochs: number;
  learningRate: number;
  seed: number;
}

export const DEFAULT_TINY_CONFIG: TinyLmConfig = {
  context: 4,
  embedDim: 8,
  hiddenDim: 48,
  epochs: 20,
  learningRate: 0.025,
  seed: 42,
};

export interface TinyLmArtifact {
  format: "mindit-tiny-lm@1";
  config: TinyLmConfig;
  /** byte values in the vocabulary; index 0 is reserved for PAD / unknown */
  vocab: number[];
  weights: {
    emb: number[][];
    W1: number[][];
    b1: number[];
    W2: number[][];
    b2: number[];
  };
}

export interface TinyTrainingResult {
  artifact: TinyLmArtifact;
  metrics: { before: EvalMetrics; after: EvalMetrics; improved: boolean };
  history: Array<{ epoch: number; loss: number }>;
  parameters: number;
  steps: number;
}

function mulberry32(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function round(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

interface Windows {
  inputs: number[][];
  targets: number[];
}

function encodeTexts(texts: string[], config: TinyLmConfig): { vocab: number[]; map: Map<number, number>; windows: Windows; vocabSize: number } {
  const vocabSet = new Set<number>();
  const encoded: number[][] = [];
  for (const text of texts) {
    const bytes = Array.from(new TextEncoder().encode(text));
    encoded.push(bytes);
    for (const byte of bytes) vocabSet.add(byte);
  }
  const vocab = [...vocabSet].sort((a, b) => a - b);
  const map = new Map<number, number>();
  vocab.forEach((byte, index) => map.set(byte, index + 1));
  const vocabSize = vocab.length + 1; // index 0 = pad/unknown

  const inputs: number[][] = [];
  const targets: number[] = [];
  for (const bytes of encoded) {
    const tokens = [...Array.from({ length: config.context }, () => 0), ...bytes.map((byte) => map.get(byte) ?? 0)];
    for (let index = config.context; index < tokens.length; index += 1) {
      inputs.push(tokens.slice(index - config.context, index));
      targets.push(tokens[index]!);
    }
  }
  return { vocab, map, windows: { inputs, targets }, vocabSize };
}

interface Weights {
  emb: number[][];
  W1: number[][];
  b1: number[];
  W2: number[][];
  b2: number[];
}

function initWeights(vocabSize: number, config: TinyLmConfig, seed: number): Weights {
  const rand = mulberry32(seed);
  const inputDim = config.context * config.embedDim;
  const scale = (fanIn: number) => Math.sqrt(2 / fanIn);

  const matrix = (rows: number, cols: number, factor: number) =>
    Array.from({ length: rows }, () =>
      Array.from({ length: cols }, () => (rand() * 2 - 1) * factor),
    );

  return {
    emb: matrix(vocabSize, config.embedDim, 0.4),
    W1: matrix(inputDim, config.hiddenDim, scale(inputDim)),
    b1: Array.from({ length: config.hiddenDim }, () => 0),
    W2: matrix(config.hiddenDim, vocabSize, scale(config.hiddenDim)),
    b2: Array.from({ length: vocabSize }, () => 0),
  };
}

function softmax(logits: number[]): number[] {
  let max = -Infinity;
  for (const value of logits) if (value > max) max = value;
  const exps = logits.map((value) => Math.exp(value - max));
  const sum = exps.reduce((total, value) => total + value, 0);
  return exps.map((value) => value / sum);
}

interface ForwardResult {
  x: number[];
  h: number[];
  probs: number[];
}

function forward(inputs: number[], weights: Weights, config: TinyLmConfig, vocabSize: number): ForwardResult {
  const x: number[] = [];
  for (const token of inputs) {
    const row = weights.emb[token] ?? weights.emb[0]!;
    for (let d = 0; d < config.embedDim; d += 1) x.push(row[d] ?? 0);
  }
  const h: number[] = new Array(config.hiddenDim).fill(0);
  for (let k = 0; k < config.hiddenDim; k += 1) {
    let sum = weights.b1[k] ?? 0;
    for (let j = 0; j < x.length; j += 1) sum += x[j]! * weights.W1[j]![k]!;
    h[k] = Math.tanh(sum);
  }
  const logits: number[] = new Array(vocabSize).fill(0);
  for (let v = 0; v < vocabSize; v += 1) {
    let sum = weights.b2[v] ?? 0;
    for (let k = 0; k < config.hiddenDim; k += 1) sum += h[k]! * weights.W2[k]![v]!;
    logits[v] = sum;
  }
  return { x, h, probs: softmax(logits) };
}

/** one SGD step on one (context -> next byte) example. returns the cross-entropy loss. */
function trainExample(
  inputs: number[],
  target: number,
  weights: Weights,
  config: TinyLmConfig,
  vocabSize: number,
  lr: number,
): number {
  const { x, h, probs } = forward(inputs, weights, config, vocabSize);
  const loss = -Math.log(Math.max(probs[target] ?? 1e-12, 1e-12));

  const dLogits = probs.map((p, v) => p - (v === target ? 1 : 0));
  const dHidden: number[] = new Array(config.hiddenDim).fill(0);
  for (let k = 0; k < config.hiddenDim; k += 1) {
    let sum = 0;
    const row = weights.W2[k]!;
    for (let v = 0; v < vocabSize; v += 1) sum += row[v]! * dLogits[v]!;
    dHidden[k] = sum * (1 - h[k]! * h[k]!);
  }

  // output layer
  for (let k = 0; k < config.hiddenDim; k += 1) {
    const row = weights.W2[k]!;
    const hk = h[k]! * lr;
    for (let v = 0; v < vocabSize; v += 1) row[v]! -= hk * dLogits[v]!;
  }
  for (let v = 0; v < vocabSize; v += 1) weights.b2[v]! -= lr * dLogits[v]!;

  // hidden layer
  for (let j = 0; j < x.length; j += 1) {
    const row = weights.W1[j]!;
    const xj = x[j]! * lr;
    for (let k = 0; k < config.hiddenDim; k += 1) row[k]! -= xj * dHidden[k]!;
  }
  for (let k = 0; k < config.hiddenDim; k += 1) weights.b1[k]! -= lr * dHidden[k]!;

  // embeddings (gradient flows through W1 slices)
  for (let position = 0; position < config.context; position += 1) {
    const token = inputs[position]!;
    const row = weights.emb[token]!;
    for (let d = 0; d < config.embedDim; d += 1) {
      const j = position * config.embedDim + d;
      const w1row = weights.W1[j]!;
      let grad = 0;
      for (let k = 0; k < config.hiddenDim; k += 1) grad += w1row[k]! * dHidden[k]!;
      row[d]! -= lr * grad;
    }
  }

  return loss;
}

function evaluate(weights: Weights, windows: Windows, config: TinyLmConfig, vocabSize: number): EvalMetrics {
  if (windows.targets.length === 0) {
    return { loss: 0, perplexity: 1, accuracy: 0, samples: 0 };
  }
  let loss = 0;
  let correct = 0;
  for (let index = 0; index < windows.targets.length; index += 1) {
    const target = windows.targets[index]!;
    const { probs } = forward(windows.inputs[index]!, weights, config, vocabSize);
    loss += -Math.log(Math.max(probs[target] ?? 1e-12, 1e-12));
    let best = 0;
    for (let v = 1; v < probs.length; v += 1) if (probs[v]! > probs[best]!) best = v;
    if (best === target) correct += 1;
  }
  const avg = loss / windows.targets.length;
  return {
    loss: Number(avg.toFixed(4)),
    perplexity: Number(Math.exp(avg).toFixed(3)),
    accuracy: Number((correct / windows.targets.length).toFixed(4)),
    samples: windows.targets.length,
  };
}

export function countTinyParameters(config: TinyLmConfig, vocabSize: number): number {
  const inputDim = config.context * config.embedDim;
  return (
    vocabSize * config.embedDim +
    inputDim * config.hiddenDim +
    config.hiddenDim +
    config.hiddenDim * vocabSize +
    vocabSize
  );
}

/**
 * train a fresh tiny model on `trainTexts` and measure it on `evalTexts`
 * before and after. deterministic for a given (data, config).
 */
export function runTinyTraining(input: {
  trainTexts: string[];
  evalTexts: string[];
  config?: Partial<TinyLmConfig>;
  maxStepsPerEpoch?: number;
  onEpoch?: (epoch: number, loss: number) => void;
}): TinyTrainingResult {
  const config: TinyLmConfig = { ...DEFAULT_TINY_CONFIG, ...input.config };
  const allTexts = [...input.trainTexts, ...input.evalTexts];
  const { vocab, map, vocabSize } = encodeTexts(allTexts, config);

  const toWindows = (texts: string[]): Windows => {
    const inputs: number[][] = [];
    const targets: number[] = [];
    for (const text of texts) {
      const bytes = Array.from(new TextEncoder().encode(text));
      const tokens = [...Array.from({ length: config.context }, () => 0), ...bytes.map((byte) => map.get(byte) ?? 0)];
      for (let index = config.context; index < tokens.length; index += 1) {
        inputs.push(tokens.slice(index - config.context, index));
        targets.push(tokens[index]!);
      }
    }
    return { inputs, targets };
  };

  const train = toWindows(input.trainTexts);
  const evaluation = toWindows(input.evalTexts.length > 0 ? input.evalTexts : input.trainTexts);
  if (train.targets.length === 0) throw new Error("training data produces no windows");

  const weights = initWeights(vocabSize, config, config.seed);
  const before = evaluate(weights, evaluation, config, vocabSize);
  const maxSteps = input.maxStepsPerEpoch ?? 240;

  let steps = 0;
  const history: Array<{ epoch: number; loss: number }> = [];
  for (let epoch = 1; epoch <= config.epochs; epoch += 1) {
    let epochLoss = 0;
    const count = Math.min(train.targets.length, maxSteps);
    const offset = ((epoch - 1) * 37) % train.targets.length;
    for (let step = 0; step < count; step += 1) {
      const index = (offset + step) % train.targets.length;
      epochLoss += trainExample(
        train.inputs[index]!,
        train.targets[index]!,
        weights,
        config,
        vocabSize,
        config.learningRate,
      );
      steps += 1;
    }
    const avg = Number((epochLoss / count).toFixed(4));
    history.push({ epoch, loss: avg });
    input.onEpoch?.(epoch, avg);
  }

  const after = evaluate(weights, evaluation, config, vocabSize);

  const artifact: TinyLmArtifact = {
    format: "mindit-tiny-lm@1",
    config,
    vocab,
    weights: {
      emb: weights.emb.map((row) => row.map(round)),
      W1: weights.W1.map((row) => row.map(round)),
      b1: weights.b1.map(round),
      W2: weights.W2.map((row) => row.map(round)),
      b2: weights.b2.map(round),
    },
  };

  return {
    artifact,
    metrics: { before, after, improved: after.loss < before.loss },
    history,
    parameters: countTinyParameters(config, vocabSize),
    steps,
  };
}
