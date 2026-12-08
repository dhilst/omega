// Algebraic program optimizer. Pure: no DOM.
//
// Canonical normalization (normalizer.js) is minimal in elementary
// transpositions. When wildcard instructions or native aliases are available,
// fewer executable instructions may suffice. This module provides
//
//   Pass 1  cancellation           Ti * Ti = id
//   Pass 2  condition merging      00!c * 10!c = ?0!c, ...
//   Pass 3  algebraic rewriting    m = g ⊕ (m ⊕ g), e.g. OR = ??!c * 00!c
//   Pass 4  exact minimization     shortest path in the Cayley graph
//                                  (BFS for equal costs, Dijkstra otherwise)
//
// Passes 1-3 are greedy and explainable; pass 4 is exact and decides the
// result. Because |G| = 16, all optimal programs are precomputed.

import {
  ELEMENTS, FULL, IDENTITY, STATES, maskToString, popcount, PATTERNS,
} from './algebra.js';
import {
  ALIAS_DEFINITIONS, ALIAS_NAMES, WILDCARD_PATTERNS, instructionMask, makeInstruction,
  programToText,
} from './parser.js';
import { normalizeWithSteps } from './normalizer.js';
import { execute } from './interpreter.js';

export const ELEMENTARY_NAMES = Object.freeze(PATTERNS.map((p) => `${p}!c`));
export const WILDCARD_NAMES = Object.freeze(WILDCARD_PATTERNS.map((p) => `${p}!c`));
export const ALL_INSTRUCTION_NAMES = Object.freeze([
  ...ELEMENTARY_NAMES, ...WILDCARD_NAMES, ...ALIAS_NAMES,
]);

export const OBJECTIVES = Object.freeze({
  transpositions: 'Minimum elementary transpositions',
  instructions: 'Minimum executable instructions (wildcards allowed)',
  weighted: 'Minimum weighted execution cost',
});

/** Default weights for the weighted model; null means "not a native instruction". */
export function defaultWeights() {
  const w = {};
  for (const n of ELEMENTARY_NAMES) w[n] = 1;
  for (const n of WILDCARD_NAMES) w[n] = n === '??!c' ? 1.25 : 1.5;
  for (const n of ALIAS_NAMES) w[n] = null;
  return w;
}

const EPS = 1e-9;

/**
 * Build a cost model.
 * Returns { objective, instructions: [{name, mask, cost}], native: Set, costOf(name) }.
 * Elementary instructions are always native so that every element is reachable.
 */
export function costModel(objective = 'instructions', weights = defaultWeights()) {
  const costs = new Map();
  if (objective === 'transpositions') {
    for (const n of ELEMENTARY_NAMES) costs.set(n, 1);
  } else if (objective === 'instructions') {
    for (const n of [...ELEMENTARY_NAMES, ...WILDCARD_NAMES]) costs.set(n, 1);
  } else if (objective === 'weighted') {
    for (const n of ALL_INSTRUCTION_NAMES) {
      let c = weights[n];
      if (ELEMENTARY_NAMES.includes(n) && (c === null || c === undefined || !(c >= 0))) c = 1;
      if (c === null || c === undefined || c === '') continue;
      c = Number(c);
      if (!Number.isFinite(c) || c < 0) throw new RangeError(`cost of ${n} must be a nonnegative number`);
      costs.set(n, c);
    }
  } else {
    throw new RangeError(`unknown objective ${objective}`);
  }
  const instructions = ALL_INSTRUCTION_NAMES
    .filter((n) => costs.has(n))
    .map((n) => ({ name: n, mask: instructionMask(n), cost: costs.get(n) }));
  return {
    objective,
    instructions,
    native: new Set(costs.keys()),
    costOf: (n) => {
      if (!costs.has(n)) throw new RangeError(`${n} is not native in this cost model`);
      return costs.get(n);
    },
  };
}

/** Whether every native instruction with nonzero effect has the same positive cost. */
export function hasUniformCosts(model) {
  const cs = model.instructions.filter((i) => i.mask !== 0).map((i) => i.cost);
  return cs.length > 0 && cs.every((c) => Math.abs(c - cs[0]) < EPS) && cs[0] > 0;
}

/** Edges of the Cayley graph: for each vertex, composition with each native instruction. */
export function cayleyEdges(instructions) {
  const edges = [];
  for (const ins of instructions) {
    if (ins.mask === 0) continue;
    for (const v of ELEMENTS) {
      const w = v ^ ins.mask;
      if (v < w) edges.push({ from: v, to: w, name: ins.name, mask: ins.mask });
    }
  }
  return edges;
}

function reconstruct(prev, target) {
  const names = [];
  for (let v = target; v !== IDENTITY; v = prev[v].from) names.push(prev[v].name);
  return names.reverse();
}

/** Breadth-first search from the identity. Valid for equal instruction costs. */
export function bfs(model) {
  const usable = model.instructions.filter((i) => i.mask !== 0);
  const unit = usable.length ? usable[0].cost : 1;
  const depth = new Array(16).fill(Infinity);
  const prev = new Array(16).fill(null);
  depth[IDENTITY] = 0;
  const queue = [IDENTITY];
  for (let head = 0; head < queue.length; head++) {
    const v = queue[head];
    for (const ins of usable) {
      const w = v ^ ins.mask;
      if (depth[w] === Infinity) {
        depth[w] = depth[v] + 1;
        prev[w] = { from: v, name: ins.name };
        queue.push(w);
      }
    }
  }
  return ELEMENTS.map((m) => ({
    mask: m,
    cost: depth[m] * unit,
    length: depth[m],
    names: depth[m] === Infinity ? null : reconstruct(prev, m),
    algorithm: 'bfs',
  }));
}

/** Dijkstra from the identity. Ties broken by fewer instructions. */
export function dijkstra(model) {
  const usable = model.instructions.filter((i) => i.mask !== 0);
  const cost = new Array(16).fill(Infinity);
  const len = new Array(16).fill(Infinity);
  const prev = new Array(16).fill(null);
  const done = new Array(16).fill(false);
  cost[IDENTITY] = 0;
  len[IDENTITY] = 0;
  for (let iter = 0; iter < 16; iter++) {
    let v = -1;
    for (let u = 0; u < 16; u++) {
      if (done[u] || cost[u] === Infinity) continue;
      if (v < 0 || cost[u] < cost[v] - EPS || (Math.abs(cost[u] - cost[v]) < EPS && len[u] < len[v])) v = u;
    }
    if (v < 0) break;
    done[v] = true;
    for (const ins of usable) {
      const w = v ^ ins.mask;
      if (done[w]) continue;
      const c = cost[v] + ins.cost;
      if (c < cost[w] - EPS || (Math.abs(c - cost[w]) < EPS && len[v] + 1 < len[w])) {
        cost[w] = c;
        len[w] = len[v] + 1;
        prev[w] = { from: v, name: ins.name };
      }
    }
  }
  return ELEMENTS.map((m) => ({
    mask: m,
    cost: cost[m],
    length: len[m],
    names: cost[m] === Infinity ? null : reconstruct(prev, m),
    algorithm: 'dijkstra',
  }));
}

/** Optimal programs for all sixteen elements under a model. */
export function shortestPrograms(model) {
  return hasUniformCosts(model) ? bfs(model) : dijkstra(model);
}

/** Tables for the two fixed cost models, computed once at load time. */
export const PRECOMPUTED = Object.freeze({
  transpositions: Object.freeze(shortestPrograms(costModel('transpositions'))),
  instructions: Object.freeze(shortestPrograms(costModel('instructions'))),
});

/** Rewrite one instruction name into native instructions of the model (aliases are sugar unless native). */
export function lowerName(name, model) {
  if (name === 'id') return [];
  if (model.native.has(name)) return [name];
  if (ALIAS_DEFINITIONS[name]) return ALIAS_DEFINITIONS[name].flatMap((d) => lowerName(d, model));
  const ins = makeInstruction(name);
  if (ins.kind === 'wildcard') return ins.expansion.map((p) => ELEMENTARY_NAMES[p]);
  throw new RangeError(`cannot lower ${name}`);
}

export function lower(program, model) {
  return program.flatMap((ins) => lowerName(ins.name, model));
}

/** Metrics of a list of native instruction names under a model. */
export function measure(names, model) {
  return {
    instructions: names.length,
    transpositions: names.reduce((s, n) => s + popcount(instructionMask(n)), 0),
    cost: names.reduce((s, n) => s + model.costOf(n), 0),
  };
}

/** The quantity minimized by the model's objective. */
export function objectiveValue(metrics, model) {
  if (model.objective === 'transpositions') return metrics.transpositions;
  if (model.objective === 'instructions') return metrics.instructions;
  return metrics.cost;
}

function maskOfNames(names) {
  return names.reduce((m, n) => m ^ instructionMask(n), 0);
}

/** Pass 2: greedy merging of input patterns into native wildcards. */
export function mergeConditions(mask, model) {
  const names = [];
  const merges = [];
  let rest = mask;
  if (model.native.has('??!c') && rest === FULL) {
    merges.push({ from: ELEMENTARY_NAMES, to: '??!c' });
    return { names: ['??!c'], merges };
  }
  for (const w of WILDCARD_NAMES) {
    if (w === '??!c' || !model.native.has(w)) continue;
    const wm = instructionMask(w);
    if ((rest & wm) === wm) {
      merges.push({ from: ELEMENTARY_NAMES.filter((_, p) => wm & (8 >> p)), to: w });
      names.push(w);
      rest ^= wm;
    }
  }
  for (let p = 0; p < 4; p++) if (rest & (8 >> p)) names.push(ELEMENTARY_NAMES[p]);
  return { names, merges };
}

function better(a, b, model) {
  const va = objectiveValue(measure(a, model), model);
  const vb = objectiveValue(measure(b, model), model);
  if (va < vb - EPS) return true;
  if (Math.abs(va - vb) < EPS) return a.length < b.length;
  return false;
}

/**
 * Pass 3: algebraic rewriting. Tries every identity m = g ⊕ (m ⊕ g) for a
 * native non-elementary instruction g, merging the remainder, and keeps the
 * best rewrite. This includes the complement identity m = 1111 ⊕ ~m.
 */
export function algebraicRewrite(mask, current, model) {
  let best = current;
  let identity = null;
  const alternatives = [];
  const value = (names) => objectiveValue(measure(names, model), model);
  for (const ins of model.instructions) {
    if (ins.mask === 0 || ins.mask === mask || ELEMENTARY_NAMES.includes(ins.name)) continue;
    const rest = mask ^ ins.mask;
    const candidate = [ins.name, ...mergeConditions(rest, model).names];
    const found = {
      rule: ins.mask === FULL ? 'complement' : 'factor',
      text: `${maskToString(mask)} = ${maskToString(ins.mask)} ⊕ ${maskToString(rest)}`,
      result: candidate.join(' * '),
      via: ins.name,
    };
    if (better(candidate, best, model)) {
      best = candidate;
      identity = found;
    } else if (
      Math.abs(value(candidate) - value(current)) < EPS
      && candidate.length <= current.length
      && [...candidate].sort().join() !== [...current].sort().join()
    ) {
      alternatives.push(found);
    }
  }
  return { names: best, identity, alternatives: identity ? [] : alternatives };
}

/** Names of aliases whose mask equals m. */
export function aliasesWithMask(m) {
  return ALIAS_NAMES.filter((n) => instructionMask(n) === m);
}

/** Exhaustive 8-state comparison of two programs (lists of instructions). */
export function exhaustiveComparison(p, q) {
  const rows = STATES.map((s) => {
    const x = execute(p, s);
    const y = execute(q, s);
    return { input: s, left: x, right: y, agree: x === y };
  });
  return { rows, agree: rows.every((r) => r.agree) };
}

/** Full optimization report. */
export function optimize(program, model, table = shortestPrograms(model)) {
  const identities = [];
  const norm = normalizeWithSteps(program);
  const mask = norm.mask;

  const originalNames = lower(program, model);
  const originalMetrics = measure(originalNames, model);

  // Alias-level identities, e.g. AND * OR = XOR, AND * OR * XOR = id.
  if (program.length >= 2 && program.every((i) => i.kind === 'alias')) {
    const eq = aliasesWithMask(mask).filter((n) => n !== 'TRUE');
    const rhs = mask === 0 ? 'id' : eq.length ? eq.join(' = ') : maskToString(mask);
    identities.push({
      pass: 3,
      rule: 'alias identity',
      text: `${programToText(program)} = ${program.map((i) => maskToString(i.mask)).join(' ⊕ ')} = ${maskToString(mask)} = ${rhs}`,
    });
  }

  // Pass 1: cancellation.
  const pass1 = norm.survivors.map((i) => norm.expanded[i].name);
  for (const c of norm.cancellations) {
    identities.push({
      pass: 1,
      rule: 'Ti * Ti = id',
      text: `${c.name} (transposition #${c.first + 1}) * ${c.name} (#${c.second + 1}) = id`,
    });
  }
  const needsReorder = norm.cancellations.some((c) => c.second - c.first > 1);
  if (needsReorder) {
    identities.push({
      pass: 1,
      rule: 'Ti * Tj = Tj * Ti',
      text: 'commuted transpositions to bring equal pairs together',
    });
  }

  // Pass 2: condition merging.
  const merged = mergeConditions(mask, model);
  for (const m of merged.merges) {
    identities.push({ pass: 2, rule: 'condition merging', text: `${m.from.join(' * ')} = ${m.to}` });
  }
  if (merged.merges.length === 0 && model.objective === 'transpositions') {
    identities.push({ pass: 2, rule: 'condition merging', text: 'skipped: wildcards are not native in this cost model' });
  }

  // Pass 3: algebraic rewriting.
  const rewritten = algebraicRewrite(mask, merged.names, model);
  if (rewritten.identity) {
    identities.push({
      pass: 3,
      rule: rewritten.identity.rule === 'complement' ? 'complement identity' : 'factoring identity',
      text: `${rewritten.identity.text}  ⇒  ${rewritten.identity.result}`,
    });
  }
  for (const alt of rewritten.alternatives) {
    identities.push({
      pass: 3,
      rule: `${alt.rule === 'complement' ? 'complement' : 'factoring'} identity (equal cost)`,
      text: `${alt.text}  ⇒  ${alt.result}`,
    });
  }

  // Pass 4: exact minimization (Cayley graph shortest path).
  const exact = table[mask];
  const optimizedNames = exact.names;
  const optimizedMetrics = measure(optimizedNames, model);
  const greedyMetrics = measure(rewritten.names, model);
  const greedyOptimal = Math.abs(
    objectiveValue(greedyMetrics, model) - objectiveValue(optimizedMetrics, model),
  ) < EPS;
  identities.push({
    pass: 4,
    rule: exact.algorithm === 'bfs' ? 'breadth-first search' : 'Dijkstra',
    text: `shortest path id → ${maskToString(mask)} in the Cayley graph: ${optimizedNames.length ? optimizedNames.join(' * ') : 'id'}`,
  });

  const optimizedProgram = optimizedNames.map((n) => makeInstruction(n));
  const originalLowered = originalNames.map((n) => makeInstruction(n));
  const proof = exhaustiveComparison(program, optimizedProgram);
  const optimizedMask = maskOfNames(optimizedNames);

  const before = objectiveValue(originalMetrics, model);
  const after = objectiveValue(optimizedMetrics, model);
  return {
    model: model.objective,
    algorithm: exact.algorithm,
    mask,
    maskString: maskToString(mask),
    original: { text: programToText(program), lowered: originalNames, metrics: originalMetrics },
    canonical: { names: norm.canonical, text: norm.canonicalText, metrics: measureSafe(norm.canonical, model) },
    passes: {
      cancellation: pass1,
      merging: merged.names,
      rewriting: rewritten.names,
      exact: optimizedNames,
    },
    optimized: {
      names: optimizedNames,
      text: optimizedNames.length ? optimizedNames.join(' * ') : 'id',
      metrics: optimizedMetrics,
      mask: optimizedMask,
    },
    reduction: before > 0 ? ((before - after) / before) * 100 : 0,
    identities,
    greedyOptimal,
    proof: {
      maskEqual: optimizedMask === mask,
      exhaustive: proof,
      loweredEqual: exhaustiveComparison(program, originalLowered).agree,
    },
    optimal: true,
    optimalityNote:
      `Guaranteed optimal: ${exact.algorithm === 'bfs' ? 'breadth-first search' : 'Dijkstra\'s algorithm'} ` +
      'explored all 16 group elements, so no program over the native instructions of this cost model is cheaper.',
  };
}

function measureSafe(names, model) {
  // Canonical names are elementary, always native.
  return measure(names, model);
}
