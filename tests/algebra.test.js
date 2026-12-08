// Exhaustive verification of the group G = S_2^4 acting on the eight states.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ELEMENTS, STATES, IDENTITY, compose, inverse, permutation, isBijection,
  permutationToMask, composePermutations, applyToState, maskToString, stringToMask,
  cycleNotation, twoLine, elementaryMask, patternBit, cycles, order,
} from '../js/algebra.js';

test('there are exactly sixteen distinct transformations', () => {
  assert.equal(ELEMENTS.length, 16);
  const perms = new Set(ELEMENTS.map((m) => permutation(m).join(',')));
  assert.equal(perms.size, 16, 'distinct masks give distinct permutations (faithful action)');
});

test('elementary masks follow the documented convention', () => {
  assert.equal(maskToString(elementaryMask('00')), '1000');
  assert.equal(maskToString(elementaryMask('01')), '0100');
  assert.equal(maskToString(elementaryMask('10')), '0010');
  assert.equal(maskToString(elementaryMask('11')), '0001');
  assert.equal(cycleNotation(elementaryMask('00')), '(000 001)');
  assert.equal(cycleNotation(elementaryMask('01')), '(010 011)');
  assert.equal(cycleNotation(elementaryMask('10')), '(100 101)');
  assert.equal(cycleNotation(elementaryMask('11')), '(110 111)');
  for (const m of ELEMENTS) assert.equal(stringToMask(maskToString(m)), m);
});

test('every transformation is a bijection of the eight states', () => {
  for (const m of ELEMENTS) assert.ok(isBijection(permutation(m)), maskToString(m));
});

test('every transformation leaves the input registers a and b unchanged', () => {
  for (const m of ELEMENTS) {
    for (const s of STATES) assert.equal(applyToState(m, s) >> 1, s >> 1);
  }
});

test('closure: composition of permutations stays in G and equals XOR of masks', () => {
  for (const x of ELEMENTS) {
    for (const y of ELEMENTS) {
      const pq = composePermutations(permutation(x), permutation(y));
      assert.equal(permutationToMask(pq), compose(x, y));
    }
  }
});

test('associativity over all 16^3 triples', () => {
  for (const x of ELEMENTS) for (const y of ELEMENTS) for (const z of ELEMENTS) {
    assert.equal(compose(compose(x, y), z), compose(x, compose(y, z)));
    const px = permutation(x); const py = permutation(y); const pz = permutation(z);
    assert.deepEqual(
      composePermutations(composePermutations(px, py), pz),
      composePermutations(px, composePermutations(py, pz)),
    );
  }
});

test('identity element', () => {
  assert.deepEqual(permutation(IDENTITY), STATES);
  for (const x of ELEMENTS) {
    assert.equal(compose(IDENTITY, x), x);
    assert.equal(compose(x, IDENTITY), x);
  }
});

test('inverses', () => {
  for (const x of ELEMENTS) {
    assert.equal(compose(x, inverse(x)), IDENTITY);
    assert.equal(compose(inverse(x), x), IDENTITY);
    assert.deepEqual(composePermutations(permutation(x), permutation(inverse(x))), STATES);
  }
});

test('commutativity (the group is Abelian)', () => {
  for (const x of ELEMENTS) for (const y of ELEMENTS) {
    assert.deepEqual(
      composePermutations(permutation(x), permutation(y)),
      composePermutations(permutation(y), permutation(x)),
    );
  }
});

test('self-inversion: every element is an involution', () => {
  for (const x of ELEMENTS) {
    assert.equal(compose(x, x), IDENTITY);
    assert.equal(order(x), x === 0 ? 1 : 2);
    for (const s of STATES) assert.equal(applyToState(x, applyToState(x, s)), s);
  }
});

test('the four transpositions generate G', () => {
  const reached = new Set([IDENTITY]);
  let frontier = [IDENTITY];
  while (frontier.length) {
    const next = [];
    for (const v of frontier) for (let p = 0; p < 4; p++) {
      const w = compose(v, patternBit(p));
      if (!reached.has(w)) { reached.add(w); next.push(w); }
    }
    frontier = next;
  }
  assert.equal(reached.size, 16);
});

test('permutations outside G are rejected', () => {
  assert.equal(permutationToMask([1, 0, 2, 3, 4, 5, 6, 7]), elementaryMask('00'));
  assert.equal(permutationToMask([2, 1, 0, 3, 4, 5, 6, 7]), null, 'moves register b');
  assert.equal(permutationToMask([0, 0, 2, 3, 4, 5, 6, 7]), null, 'not a bijection');
});

test('cycle and two-line notation are consistent with the permutation', () => {
  for (const m of ELEMENTS) {
    const perm = permutation(m);
    for (const [x, y] of cycles(m)) {
      assert.equal(perm[x], y);
      assert.equal(perm[y], x);
    }
    const tl = twoLine(m, 'decimal');
    assert.deepEqual(tl.bottom.map(Number), perm);
  }
  assert.equal(cycleNotation(0b1001, 'decimal'), '(0 1)(6 7)');
  assert.equal(cycleNotation(0), 'id');
});
