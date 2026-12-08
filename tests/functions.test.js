// Theorem 2 of the paper: G recovers every Boolean function B x B -> B exactly once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BINARY_FUNCTIONS, ELEMENTS, STATES, applyToState, registersOf, maskToString } from '../js/algebra.js';
import { programFromNames } from '../js/parser.js';
import { execute } from '../js/interpreter.js';
import { canonicalNames } from '../js/normalizer.js';
import { PRECOMPUTED } from '../js/optimizer.js';

test('there are 16 binary functions, one per group element', () => {
  assert.equal(BINARY_FUNCTIONS.length, 16);
  assert.deepEqual(BINARY_FUNCTIONS.map((f) => f.mask).sort((x, y) => x - y), [...ELEMENTS]);
  // All 2^(2^2) truth tables are distinct.
  const tables = new Set(BINARY_FUNCTIONS.map((f) => [0, 1, 2, 3].map((p) => f.fn(p >> 1, p & 1)).join('')));
  assert.equal(tables.size, 16);
});

test('each permutation computes c <- c XOR f(a,b), and from c = 0 recovers f', () => {
  for (const f of BINARY_FUNCTIONS) {
    const table = [0, 1, 2, 3].map((p) => f.fn(p >> 1, p & 1)).join('');
    assert.equal(table, maskToString(f.mask), `${f.name}: truth table is the mask`);
    const programs = [canonicalNames(f.mask), PRECOMPUTED.instructions[f.mask].names].map(programFromNames);
    for (const s of STATES) {
      const { a, b, c } = registersOf(s);
      const expected = (a << 2) | (b << 1) | (c ^ f.fn(a, b));
      assert.equal(applyToState(f.mask, s), expected, `${f.name} on ${a}${b}${c}`);
      for (const prog of programs) assert.equal(execute(prog, s), expected);
      // Applying it twice uncomputes f.
      assert.equal(applyToState(f.mask, applyToState(f.mask, s)), s);
    }
  }
});
