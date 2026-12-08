// The circular tape machine: language, reversibility, the group, and every example.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseTape, tryParseTape, execute, isReversible, TapeParseError, TapeMachine, runTape, applyStepInt, inverseSteps,
  lamplighterNormalForm, permutationStats, truthTable, parseCells, TAPE_EXAMPLES, stepsText, mod,
} from '../js/tape.js';

const ops = (src) => parseTape(src).steps.map((s) => (s.op === 'MOVE' ? `MOVE^${s.k}` : s.op));

test('language: exponents, superscripts, groups, definitions, comments', () => {
  assert.deepEqual(ops('MOVE MOVE^2 MOVE^-2 MOVE^{-3} MOVE⁻¹ MOVE²'), ['MOVE^1', 'MOVE^2', 'MOVE^-2', 'MOVE^-3', 'MOVE^-1', 'MOVE^2']);
  assert.deepEqual(ops('flip * toff · Move'), ['FLIP', 'TOFF', 'MOVE^1']);
  assert.deepEqual(ops('FLIP^3 TOFF^2 FLIP^-1'), ['FLIP', 'FLIP', 'FLIP', 'TOFF', 'TOFF', 'FLIP']);
  assert.deepEqual(ops('(MOVE FLIP)^-2'), ['FLIP', 'MOVE^-1', 'FLIP', 'MOVE^-1']);
  assert.deepEqual(ops('(MOVE FLIP)^0 # gone\n// comment'), []);
  assert.deepEqual(ops('def L = MOVE^-1\ndef LL = L L\nLL FLIP LL^-1'), ['MOVE^-1', 'MOVE^-1', 'FLIP', 'MOVE^1', 'MOVE^1']);
  const { steps } = parseTape('def N = FLIP\n  N');
  assert.equal(steps[0].via, 'N');
  assert.equal(steps[0].line, 2);
  assert.equal(steps[0].col, 3);
});

test('language: errors carry line and column', () => {
  const cases = [
    ['MOVE\nLEFT', 2, 1, /unknown name 'LEFT'/],
    ['MOVE^', 1, 5, /integer/],
    ['(MOVE FLIP', 1, 1, /missing '\)'/],
    ['FLIP )', 1, 6, /without a matching/],
    ['^2', 1, 1, /on its left/],
    ['def MOVE = FLIP', 1, 5, /keyword/],
    ['def A = FLIP\ndef A = TOFF', 2, 5, /already defined/],
    ['def A FLIP', 1, 7, /expected '='/],
    ['FLIP def A = FLIP', 1, 6, /start a line/],
    ['FLIP $', 1, 6, /unexpected character/],
    ['MOVE^2^3', 1, 7, /two exponents/],
    ['(FLIP)^30000', 1, 7, /more than/],
  ];
  for (const [src, line, col, re] of cases) {
    const r = tryParseTape(src);
    assert.equal(r.ok, false, src);
    assert.ok(r.error instanceof TapeParseError);
    assert.match(r.error.message, re, src);
    assert.equal(r.error.line, line, `line of ${JSON.stringify(src)}`);
    assert.equal(r.error.col, col, `col of ${JSON.stringify(src)}`);
  }
});

const allStates = (n) => {
  const out = [];
  for (let p = 0; p < n; p++) for (let t = 0; t < 2 ** n; t++) out.push({ tape: t, p });
  return out;
};

test('every generator is a bijection of the n · 2ⁿ states, for n = 3…7', () => {
  for (let n = 3; n <= 7; n++) {
    for (const step of [{ op: 'MOVE', k: 1 }, { op: 'MOVE', k: -2 }, { op: 'FLIP' }, { op: 'TOFF' }]) {
      const images = new Set(allStates(n).map((s) => { const r = applyStepInt(step, s.tape, s.p, n); return r.p * 2 ** n + r.tape; }));
      assert.equal(images.size, n * 2 ** n, `${step.op} on n=${n}`);
    }
  }
});

test('MOVEⁿ = id, MOVE⁻¹ = MOVEⁿ⁻¹, FLIP² = TOFF² = id', () => {
  for (let n = 3; n <= 6; n++) {
    for (const [lhs, rhs] of [[`MOVE^${n}`, ''], ['MOVE^-1', `MOVE^${n - 1}`], ['FLIP FLIP', ''], ['TOFF TOFF', ''], ['MOVE^-2', `MOVE^${n - 2}`]]) {
      const a = parseTape(lhs).steps; const b = parseTape(rhs).steps;
      for (const s of allStates(n)) {
        let x = s; for (const st of a) x = applyStepInt(st, x.tape, x.p, n);
        let y = s; for (const st of b) y = applyStepInt(st, y.tape, y.p, n);
        assert.deepEqual(x, y, `${lhs} = ${rhs || 'id'} on n=${n}`);
      }
    }
  }
});

test('the group is not Abelian: FLIP MOVE ≠ MOVE FLIP', () => {
  const n = 4;
  assert.notDeepEqual(runTape(parseTape('FLIP MOVE').steps, n, [0, 0, 0, 0]), runTape(parseTape('MOVE FLIP').steps, n, [0, 0, 0, 0]));
});

test('stepping forward then backward restores every state, without history', () => {
  const src = TAPE_EXAMPLES.slice(0, 10).map((e) => e.source).join('\n').replace(/^def .*$/gm, '');
  const { steps } = parseTape(`def CX = FLIP TOFF FLIP TOFF\n${src.replace(/\bCX2?\b/g, 'CX')}`.replace(/\bNEG\b/g, 'FLIP'));
  const n = 5;
  for (const s of allStates(n)) {
    const cells = Array.from({ length: n }, (_, i) => (s.tape >> i) & 1);
    const m = new TapeMachine(steps, n, cells, s.p);
    m.runForward();
    assert.equal(m.pc, steps.length);
    assert.deepEqual({ cells: m.cells, p: m.p }, runTape(steps, n, cells, s.p));
    m.runBackward();
    assert.equal(m.pc, 0);
    assert.deepEqual(m.cells, cells);
    assert.equal(m.p, s.p);
    // The inverse program undoes the program.
    const out = runTape(steps, n, cells, s.p);
    assert.deepEqual(runTape(inverseSteps(steps), n, out.cells, out.p), { cells, p: s.p });
  }
});

test('step trace and boundaries', () => {
  const m = new TapeMachine(parseTape('FLIP MOVE TOFF').steps, 3, [0, 1, 1]);
  assert.equal(m.stepBackward(), null);
  const e = m.stepForward();
  assert.equal(e.changed, true);
  assert.deepEqual(e.after.cells, [1, 1, 1]);
  m.stepForward();
  assert.equal(m.p, 1);
  const t = m.stepForward(); // controls cells 1, 2; target cell 0 (wraps around)
  assert.deepEqual(t.after.cells, [0, 1, 1]);
  assert.equal(m.stepForward(), null);
  m.stepBackward();
  assert.deepEqual(m.cells, [1, 1, 1]);
  assert.equal(m.trace.length, 4);
});

const expected = {
  'NOT (in place)': ([x]) => [1 - x],
  'AND (Toffoli)': ([x, y]) => [x & y],
  'OR (De Morgan)': ([x, y]) => [x | y],
  'CNOT (copy)': ([, y]) => [y],
  XOR: ([x, y]) => [x ^ y],
  'Half adder': ([x, y]) => [x ^ y, x & y],
  'SWAP on 3 cells': ([x, y]) => [y, x],
  'AND of three (ancilla)': ([x, y, z]) => [x & y & z],
  'Erase the ring (SET/CLEAR)': () => [0, 0, 0, 0],
};

test('all examples parse and computes what it claims, leaving no garbage', () => {
  assert.equal(TAPE_EXAMPLES.length, 14);
  for (const ex of TAPE_EXAMPLES) {
    const { steps } = parseTape(ex.source);
    const rows = truthTable(steps, ex.n, ex.inputs, ex.outputs);
    assert.equal(rows.length, 2 ** ex.inputs.length);
    for (const r of rows) {
      if (expected[ex.name]) assert.ok(r.clean, `${ex.name}: clean on ${r.inputs}`);
      if (expected[ex.name]) assert.deepEqual(r.outputs, expected[ex.name](r.inputs), `${ex.name} on ${r.inputs}`);
    }
  }
  const byName = Object.fromEntries(TAPE_EXAMPLES.map((e) => [e.name, e]));
  // The powers example is the identity; the lamplighter word lights cells 0, 1, 2 and stops at cell 5.
  const run = (name, cells) => { const e = byName[name]; return execute(parseTape(e.source).steps, e.n, cells ?? e.initial ?? new Array(e.n).fill(0)); };
  assert.deepEqual([run('Search for a 1 (HALT)').status, run('Search for a 1 (HALT)').p], ['halted', 5]);
  assert.deepEqual([run('Light the ring (HALT)').status, run('Light the ring (HALT)').steps, run('Light the ring (HALT)').cells.join('')], ['halted', 18, '111111']);
  assert.deepEqual([run('Never halts (HALT)').status, run('Never halts (HALT)').steps], ['cycle', 10]);
  const pw = byName['Powers and inverses'];
  assert.equal(permutationStats(parseTape(pw.source).steps, pw.n).identity, true);
  const ll = lamplighterNormalForm(parseTape(byName['Lamplighter word'].source).steps, 6);
  assert.deepEqual(ll.offsets, [0, 1, 2]);
  assert.equal(ll.shift, 5);
});

test('lamplighter normal form equals the program on every state (all TOFF-free words up to length 5)', () => {
  const alphabet = [{ op: 'MOVE', k: 1 }, { op: 'MOVE', k: -1 }, { op: 'MOVE', k: 2 }, { op: 'FLIP' }];
  const n = 4;
  const rec = (word) => {
    const nf = lamplighterNormalForm(word, n);
    for (const s of allStates(n)) {
      const cells = Array.from({ length: n }, (_, i) => (s.tape >> i) & 1);
      assert.deepEqual(runTape(nf.steps, n, cells, s.p), runTape(word, n, cells, s.p), stepsText(word));
    }
    if (word.length < 5) for (const a of alphabet) rec([...word, a]);
  };
  rec([]);
  assert.equal(lamplighterNormalForm(parseTape('TOFF').steps, n), null);
});

test('⟨MOVE, FLIP⟩ is the lamplighter group of order n · 2ⁿ', () => {
  for (let n = 3; n <= 5; n++) {
    const N = n * 2 ** n;
    const gens = ['MOVE', 'FLIP'].map((g) => {
      const step = parseTape(g).steps[0];
      return allStates(n).map((s) => { const r = applyStepInt(step, s.tape, s.p, n); return r.p * 2 ** n + r.tape; });
    });
    const id = Array.from({ length: N }, (_, i) => i);
    const key = (perm) => perm.join(',');
    const seen = new Set([key(id)]);
    const queue = [id];
    while (queue.length) {
      const g = queue.pop();
      for (const s of gens) {
        const h = g.map((x) => s[x]);
        const k = key(h);
        if (!seen.has(k)) { seen.add(k); queue.push(h); }
      }
    }
    assert.equal(seen.size, N, `n=${n}`);
  }
});

test('each of MOVE, FLIP, TOFF is necessary', () => {
  const n = 5;
  // Without FLIP: an all-zero tape stays all zero.
  for (const src of ['MOVE TOFF MOVE^2 TOFF', 'TOFF MOVE^-1 TOFF']) {
    assert.deepEqual(runTape(parseTape(src).steps, n, [0, 0, 0, 0, 0]).cells, [0, 0, 0, 0, 0]);
  }
  // Without MOVE: only cells 0, 1, 2 can ever change.
  for (let t = 0; t < 2 ** n; t++) {
    const cells = Array.from({ length: n }, (_, i) => (t >> i) & 1);
    const out = runTape(parseTape('FLIP TOFF FLIP TOFF TOFF').steps, n, cells);
    assert.deepEqual(out.cells.slice(3), cells.slice(3));
  }
  // Without TOFF: the result never depends on the tape (it is XOR with a fixed mask).
  const steps = parseTape('MOVE FLIP MOVE^2 FLIP').steps;
  const delta = (cells) => runTape(steps, n, cells).cells.map((b, i) => b ^ cells[i]).join('');
  assert.equal(delta([0, 0, 0, 0, 0]), delta([1, 0, 1, 1, 0]));
});

test('permutation statistics', () => {
  const s = permutationStats(parseTape('MOVE').steps, 4);
  assert.equal(s.states, 64);
  assert.equal(s.order, 4n);
  assert.equal(s.cycles, 16);
  assert.equal(s.identity, false);
  assert.equal(permutationStats(parseTape('FLIP').steps, 3).even, true); // 12 disjoint swaps
  assert.equal(permutationStats(parseTape('TOFF').steps, 4).even, true); // 4 · 2 swaps
  assert.equal(permutationStats(parseTape('').steps, 3).identity, true);
});

test('cell lists', () => {
  assert.deepEqual(parseCells('0 1, 3', 4), { ok: true, cells: [0, 1, 3] });
  assert.equal(parseCells('4', 4).ok, false);
  assert.equal(parseCells('1 1', 4).ok, false);
  assert.equal(parseCells('x', 4).ok, false);
  assert.equal(mod(-1, 5), 4);
});

test('HALT: stops on 1, otherwise continues; a program with HALT loops', () => {
  const { steps } = parseTape('MOVE HALT');
  const m = new TapeMachine(steps, 4, [0, 0, 1, 0]);
  assert.equal(m.loops, true);
  m.stepForward(); m.stepForward();
  assert.equal(m.pc, 0, 'wrapped to the first instruction');
  assert.equal(m.halted, false);
  m.stepForward();
  const e = m.stepForward();
  assert.equal(e.halted, true);
  assert.equal(m.halted, true);
  assert.equal(m.p, 2);
  assert.equal(m.done, true);
  assert.equal(m.stepForward(), null);
  assert.equal(m.time, 4);
  assert.equal(m.passes, 1);
  // Stepping back un-halts, then retraces the loop to the start.
  m.stepBackward();
  assert.equal(m.halted, false);
  m.runBackward();
  assert.deepEqual([m.time, m.pc, m.p, m.cells.join('')], [0, 0, 0, '0010']);
  // Without HALT a program runs once.
  const once = new TapeMachine(parseTape('MOVE FLIP').steps, 4);
  once.runForward();
  assert.deepEqual([once.pc, once.time, once.done], [2, 2, true]);
});

test('HALT: a run that never halts comes back to its start, and Run detects it', () => {
  for (let n = 3; n <= 5; n++) {
    for (const src of ['MOVE HALT', 'MOVE^2 HALT', 'TOFF MOVE HALT', 'HALT MOVE FLIP MOVE^-1 FLIP']) {
      const { steps } = parseTape(src);
      const m = new TapeMachine(steps, n);
      m.runForward();
      const r = execute(steps, n, new Array(n).fill(0));
      if (m.halted) assert.equal(r.status, 'halted');
      else {
        assert.equal(m.atStart, true, `${src} on n=${n}`);
        assert.equal(r.status, 'cycle');
        assert.equal(r.steps, m.time);
      }
    }
  }
});

test('HALT: forward k steps then back k steps restores every configuration', () => {
  const programs = ['MOVE HALT', 'FLIP MOVE HALT', 'TOFF MOVE^-1 FLIP HALT MOVE^2', 'HALT TOFF MOVE'];
  const n = 4;
  for (const src of programs) {
    const { steps } = parseTape(src);
    for (const s of allStates(n)) {
      const cells = Array.from({ length: n }, (_, i) => (s.tape >> i) & 1);
      const m = new TapeMachine(steps, n, cells, s.p);
      const k = m.runForward(37);
      for (let i = 0; i < k; i++) assert.ok(m.stepBackward());
      assert.deepEqual([m.time, m.pc, m.p, m.halted], [0, 0, s.p, false], src);
      assert.deepEqual(m.cells, cells, src);
    }
  }
});

test('HALT: the lamplighter normal form ignores HALT', () => {
  assert.equal(lamplighterNormalForm(parseTape('FLIP MOVE HALT').steps, 4).text, 'FLIP MOVE');
});

test('SET and CLEAR write constants and are not bijections', () => {
  const n = 4;
  for (const [op, bit] of [['SET', 1], ['CLEAR', 0]]) {
    const step = parseTape(op).steps[0];
    const images = new Set(allStates(n).map((s) => { const r = applyStepInt(step, s.tape, s.p, n); assert.equal((r.tape >> s.p) & 1, bit); return r.p * 2 ** n + r.tape; }));
    assert.equal(images.size, (n * 2 ** n) / 2, `${op} merges pairs of states`);
  }
  assert.equal(isReversible(parseTape('MOVE FLIP TOFF HALT').steps), true);
  assert.equal(isReversible(parseTape('MOVE SET').steps), false);
  assert.equal(permutationStats(parseTape('SET').steps, 3), null);
  assert.equal(lamplighterNormalForm(parseTape('CLEAR').steps, 3), null);
});

test('SET and CLEAR: stepping back restores erased bits from the history stack', () => {
  const { steps } = parseTape('SET MOVE CLEAR MOVE SET MOVE^-2 CLEAR TOFF');
  const n = 4;
  for (const s of allStates(n)) {
    const cells = Array.from({ length: n }, (_, i) => (s.tape >> i) & 1);
    const m = new TapeMachine(steps, n, cells, s.p);
    m.runForward();
    assert.equal(m.erased.length, 4);
    m.runBackward();
    assert.deepEqual([m.cells, m.p, m.erased.length], [cells, s.p, 0]);
  }
});

test('SET and CLEAR: a run can cycle without returning to its start', () => {
  const { steps } = parseTape('MOVE CLEAR HALT');
  const r = execute(steps, 4, [1, 1, 1, 1]);
  assert.equal(r.status, 'cycle');
  assert.deepEqual(r.cells, [0, 0, 0, 0]);
  const m = new TapeMachine(steps, 4, [1, 1, 1, 1]);
  m.runForward();
  assert.equal(m.repeating, true);
  assert.equal(m.atStart, false);
  assert.ok(m.cycle.from > 0, 'the repeated configuration is not the start');
  m.stepBackward();
  assert.equal(m.repeating, false);
  assert.equal(execute(parseTape('SET HALT').steps, 3, [0, 0, 0]).status, 'halted');
});
