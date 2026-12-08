// Optimizer semantics, optimality and program equivalence.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ELEMENTS, STATES, maskToString, popcount } from '../js/algebra.js';
import { parse, programFromNames, ALIAS_NAMES } from '../js/parser.js';
import { normalizeMask, canonicalText } from '../js/normalizer.js';
import { execute } from '../js/interpreter.js';
import {
  costModel, shortestPrograms, optimize, PRECOMPUTED, defaultWeights, measure,
  objectiveValue, lower, bfs, dijkstra, cayleyEdges, ELEMENTARY_NAMES, WILDCARD_NAMES,
} from '../js/optimizer.js';
import { checkEquivalence, inverseProgram } from '../js/equivalence.js';

const allAliasesNative = () => {
  const w = defaultWeights();
  for (const n of ALIAS_NAMES) w[n] = 1;
  return w;
};

const MODELS = {
  transpositions: costModel('transpositions'),
  instructions: costModel('instructions'),
  weighted: costModel('weighted'),
  'weighted-aliases': costModel('weighted', allAliasesNative()),
  'weighted-skewed': costModel('weighted', {
    ...defaultWeights(), '00!c': 5, '??!c': 0.5, '0?!c': null, OR: 0.75, XNOR: 3,
  }),
  'weighted-zero': costModel('weighted', { ...defaultWeights(), '??!c': 0 }),
};

/**
 * Brute-force optimum. Since the group is Abelian and every element is an
 * involution, an optimal program never uses an instruction twice (two uses
 * cancel at nonnegative cost), so enumerating all subsets of the native
 * instructions is an exhaustive search.
 */
function bruteForce(model) {
  const ins = model.instructions;
  const best = new Array(16).fill(Infinity);
  for (let subset = 0; subset < 1 << ins.length; subset++) {
    let m = 0; let c = 0;
    for (let i = 0; i < ins.length; i++) if (subset & (1 << i)) { m ^= ins[i].mask; c += ins[i].cost; }
    if (c < best[m]) best[m] = c;
  }
  return best;
}

for (const [label, model] of Object.entries(MODELS)) {
  test(`shortest programs are optimal and correct under model "${label}"`, () => {
    const table = shortestPrograms(model);
    const best = bruteForce(model);
    for (const m of ELEMENTS) {
      const entry = table[m];
      assert.ok(entry.names, `element ${maskToString(m)} is reachable`);
      const prog = programFromNames(entry.names);
      assert.equal(normalizeMask(prog), m, 'path ends at the right element');
      assert.ok(Math.abs(entry.cost - best[m]) < 1e-9, `${label} ${maskToString(m)}: ${entry.cost} vs ${best[m]}`);
      assert.ok(Math.abs(measure(entry.names, model).cost - entry.cost) < 1e-9);
    }
  });
}

test('BFS and Dijkstra agree on unit-cost models', () => {
  for (const key of ['transpositions', 'instructions']) {
    const a = bfs(MODELS[key]); const b = dijkstra(MODELS[key]);
    for (const m of ELEMENTS) assert.equal(a[m].cost, b[m].cost);
  }
  assert.equal(shortestPrograms(MODELS.instructions)[0].algorithm, 'bfs');
  assert.equal(shortestPrograms(MODELS.weighted)[0].algorithm, 'dijkstra');
});

test('minimum elementary transpositions equals the canonical normal form', () => {
  for (const m of ELEMENTS) {
    const e = PRECOMPUTED.transpositions[m];
    assert.equal(e.length, popcount(m));
    assert.deepEqual([...e.names].sort().join(' * ') || 'id', canonicalText(m));
  }
});

test('with wildcards every element needs at most two instructions', () => {
  for (const m of ELEMENTS) assert.ok(PRECOMPUTED.instructions[m].length <= 2);
  assert.equal(PRECOMPUTED.instructions[0b0111].length, 2, 'OR needs two instructions');
  assert.equal(PRECOMPUTED.instructions[0b1111].length, 1);
});

test('Cayley graph: elementary edges form a 4-cube, each generator adds 8 edges', () => {
  assert.equal(cayleyEdges(MODELS.transpositions.instructions).length, 32);
  assert.equal(cayleyEdges(MODELS.instructions.instructions).length, 72);
});

// Every program up to length 3 over the elementary + wildcard instructions + aliases.
const VOCAB = [...ELEMENTARY_NAMES, ...WILDCARD_NAMES, ...ALIAS_NAMES];

test('optimization preserves semantics and never worsens the objective (exhaustive to length 3)', () => {
  let n = 0;
  const tables = Object.fromEntries(Object.entries(MODELS).map(([k, m]) => [k, shortestPrograms(m)]));
  const rec = (prefix) => {
    if (prefix.length) {
      const prog = programFromNames(prefix);
      for (const [label, model] of Object.entries(MODELS)) {
        const r = optimize(prog, model, tables[label]);
        assert.ok(r.proof.maskEqual);
        assert.ok(r.proof.exhaustive.agree);
        assert.ok(r.proof.loweredEqual);
        const opt = programFromNames(r.optimized.names);
        for (const s of STATES) assert.equal(execute(opt, s), execute(prog, s));
        assert.ok(
          objectiveValue(r.optimized.metrics, model) <= objectiveValue(r.original.metrics, model) + 1e-9,
          `${label}: ${prefix.join(' ')}`,
        );
        // Greedy passes are semantically sound too.
        for (const pass of ['cancellation', 'merging', 'rewriting']) {
          assert.equal(normalizeMask(programFromNames(r.passes[pass])), r.mask, pass);
        }
        // Lowering preserves semantics.
        assert.equal(normalizeMask(programFromNames(lower(prog, model))), r.mask);
      }
      n++;
    }
    if (prefix.length < 3) for (const v of VOCAB) rec([...prefix, v]);
  };
  rec([]);
  assert.equal(n, VOCAB.length + VOCAB.length ** 2 + VOCAB.length ** 3);
});

test('documented optimizer examples', () => {
  const opt = (src, obj = 'instructions') => optimize(parse(src), MODELS[obj]);
  assert.deepEqual(opt('11!c * 01!c * 11!c').passes.cancellation, ['01!c']);
  assert.deepEqual(opt('00!c * 10!c').passes.merging, ['?0!c']);
  assert.deepEqual(opt('10!c * 11!c').passes.merging, ['1?!c']);
  assert.deepEqual(opt('00!c * 01!c * 10!c * 11!c').passes.merging, ['??!c']);
  assert.equal(opt('AND * OR').optimized.mask, 0b0110);
  assert.ok(opt('AND * OR').identities.some((i) => /= XOR$/.test(i.text)));
  assert.equal(opt('AND * OR * XOR').optimized.text, 'id');
  const or = opt('OR');
  assert.deepEqual([...or.optimized.names].sort(), ['00!c', '??!c']);
  assert.equal(or.original.metrics.instructions, 3);
  assert.equal(or.optimized.metrics.instructions, 2);
  assert.ok(or.identities.some((i) => i.text.includes('??!c * 00!c')));
});

test('aliases are syntactic sugar unless native', () => {
  const prog = parse('OR');
  assert.equal(optimize(prog, MODELS.instructions).original.metrics.instructions, 3);
  assert.equal(optimize(prog, MODELS['weighted-aliases']).original.metrics.instructions, 1);
  assert.deepEqual(optimize(parse('NOT'), MODELS.transpositions).original.lowered.length, 4);
});

test('equivalence: exhaustive over all pairs of the 16 elements, expressed differently', () => {
  for (const x of ELEMENTS) for (const y of ELEMENTS) {
    const p = programFromNames(PRECOMPUTED.instructions[x].names);
    const q = programFromNames(PRECOMPUTED.transpositions[y].names);
    const r = checkEquivalence(p, q);
    assert.equal(r.equivalent, x === y);
    if (r.equivalent) {
      assert.equal(r.counterexample, null);
    } else {
      const c = r.counterexample;
      assert.notEqual(execute(p, c.input), execute(q, c.input));
    }
  }
});

test('inverse program undoes the program', () => {
  const p = parse('OR 0?!c AND');
  for (const s of STATES) assert.equal(execute(inverseProgram(p), execute(p, s)), s);
});

test('equivalence examples', () => {
  assert.ok(checkEquivalence(parse('OR'), parse('??!c * 00!c')).equivalent);
  assert.ok(checkEquivalence(parse('AND OR'), parse('XOR')).equivalent);
  const r = checkEquivalence(parse('AND'), parse('OR'));
  assert.equal(r.equivalent, false);
  assert.equal(maskToString(r.productMask), '0110');
  assert.equal(r.counterexample.input, 0b010);
});

test('cost models validate weights', () => {
  assert.throws(() => costModel('weighted', { ...defaultWeights(), '??!c': -1 }));
  assert.throws(() => costModel('nope'));
});

test('paper, Proposition 5: greedy passes can be strictly suboptimal under weighted costs', () => {
  const model = costModel('weighted', {
    ...defaultWeights(), '0?!c': 0.5, '1?!c': 0.5, '?0!c': 3, '?1!c': 3,
  });
  const r = optimize(parse('01!c * 11!c'), model);
  assert.equal(r.greedyOptimal, false);
  assert.deepEqual(r.passes.merging, ['?1!c']);
  assert.equal(measure(r.passes.rewriting, model).cost, 2.5);
  assert.equal(r.optimized.metrics.cost, 2);
});

test('paper, Theorem 5: distance distributions 1,4,6,4,1 and 1,9,6', () => {
  const dist = (t) => t.reduce((d, e) => { d[e.length] = (d[e.length] ?? 0) + 1; return d; }, []);
  assert.deepEqual(dist(PRECOMPUTED.transpositions), [1, 4, 6, 4, 1]);
  assert.deepEqual(dist(PRECOMPUTED.instructions), [1, 9, 6]);
});

test('paper, §3.1: IMPLIES and its three two-instruction wildcard readings', () => {
  const m = normalizeMask(parse('IMPLIES'));
  assert.equal(maskToString(m), '1101');
  for (const src of ['00!c * 01!c * 11!c', '??!c * 10!c', '0?!c * 11!c', '00!c * ?1!c', 'NOTA * AND']) {
    assert.ok(checkEquivalence(parse('IMPLIES'), parse(src)).equivalent, src);
  }
  assert.equal(PRECOMPUTED.instructions[m].length, 2);
  assert.equal(normalizeMask(parse('1?!c')), 0b0011);
});

test('paper, §3.1: a product computes the OR of its functions exactly when the masks are disjoint', () => {
  for (const x of ELEMENTS) for (const y of ELEMENTS) {
    const orMask = x | y; // truth table of f_x OR f_y
    assert.equal((x ^ y) === orMask, (x & y) === 0);
  }
});
