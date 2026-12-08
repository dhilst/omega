// Parser, wildcard expansion, aliases, normalization, interpreter.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ELEMENTS, STATES, PATTERNS, maskToString, applyToState, registersOf, product,
} from '../js/algebra.js';
import {
  parse, tryParse, ParseError, patternMask, ALIAS_MASKS, programFromNames, makeInstruction,
} from '../js/parser.js';
import { normalizeMask, normalizeWithSteps, canonicalText } from '../js/normalizer.js';
import { Machine, execute, executeBackward } from '../js/interpreter.js';

const SYMBOLS = ['0', '1', '?'];

test('wildcard expansion is correct for all nine patterns', () => {
  for (const x of SYMBOLS) for (const y of SYMBOLS) {
    const pat = x + y;
    const m = patternMask(pat);
    for (let p = 0; p < 4; p++) {
      const a = String(p >> 1); const b = String(p & 1);
      const matches = (x === '?' || x === a) && (y === '?' || y === b);
      assert.equal(Boolean(m & (8 >> p)), matches, `${pat} on ${a}${b}`);
    }
    // Semantics: flips c exactly when (a,b) matches the pattern.
    const ins = parse(`${pat}!c`)[0];
    for (const s of STATES) {
      const { a, b, c } = registersOf(s);
      const matches = (x === '?' || x === String(a)) && (y === '?' || y === String(b));
      assert.equal(applyToState(ins.mask, s) & 1, matches ? 1 - c : c);
    }
  }
});

test('documented wildcard identities', () => {
  const eq = (lhs, rhs) => assert.equal(normalizeMask(parse(lhs)), normalizeMask(parse(rhs)), `${lhs} = ${rhs}`);
  eq('0?!c', '00!c * 01!c');
  eq('1?!c', '10!c * 11!c');
  eq('?0!c', '00!c * 10!c');
  eq('?1!c', '01!c * 11!c');
  eq('??!c', '00!c * 01!c * 10!c * 11!c');
});

test('Boolean aliases compute their Boolean functions into c (from c = 0)', () => {
  const fns = {
    AND: (a, b) => a & b,
    OR: (a, b) => a | b,
    XOR: (a, b) => a ^ b,
    NAND: (a, b) => 1 - (a & b),
    NOR: (a, b) => 1 - (a | b),
    XNOR: (a, b) => 1 - (a ^ b),
    IMPLIES: (a, b) => (1 - a) | b,
    NOTA: (a) => 1 - a,
    NOTB: (a, b) => 1 - b,
    TRUE: () => 1,
    FALSE: () => 0,
  };
  for (const [name, f] of Object.entries(fns)) {
    for (const s of STATES) {
      const { a, b, c } = registersOf(s);
      const out = applyToState(ALIAS_MASKS[name], s);
      assert.equal(out & 1, c ^ f(a, b), `${name} on ${a}${b}${c}`);
      assert.equal(out >> 1, s >> 1);
    }
  }
  // NOT negates c for every input.
  for (const s of STATES) assert.equal(applyToState(ALIAS_MASKS.NOT, s), s ^ 1);
});

test('aliases match their written definitions', () => {
  const defs = {
    AND: '11!c', OR: '01!c * 10!c * 11!c', XOR: '01!c * 10!c', NAND: '00!c * 01!c * 10!c',
    NOR: '00!c', XNOR: '00!c * 11!c', IMPLIES: '00!c * 01!c * 11!c', NOT: '??!c', NOTA: '0?!c', NOTB: '?0!c', TRUE: '??!c', FALSE: 'id',
  };
  for (const [name, def] of Object.entries(defs)) {
    assert.equal(ALIAS_MASKS[name], normalizeMask(parse(def)), name);
    assert.equal(normalizeMask(parse(name.toLowerCase())), ALIAS_MASKS[name], 'case-insensitive');
  }
});

test('parser accepts whitespace, product signs, newlines and comments', () => {
  const src = `# a comment\n11!c*01!c  // trailing comment\n\t10!c · 00!c × ?1!c ∘ AND\nid\n`;
  const prog = parse(src);
  assert.deepEqual(prog.map((i) => i.name), ['11!c', '01!c', '10!c', '00!c', '?1!c', 'AND', 'id']);
  assert.equal(prog[2].line, 3);
  assert.equal(prog[2].col, 2);
  assert.deepEqual(parse(''), []);
  assert.deepEqual(parse('  # only a comment'), []);
});

test('parser errors report line and column', () => {
  const cases = [
    ['11!a', 1, 1, /immutable/],
    ['00!c\n  12!c', 2, 4, /invalid pattern symbol '2'/],
    ['* 00!c', 1, 1, /left/],
    ['00!c *', 1, 6, /right/],
    ['00!c * * 01!c', 1, 8, /another product sign/],
    ['00!c\nFOO', 2, 1, /unknown identifier 'FOO'/],
    ['000!c', 1, 1, /exactly two symbols/],
    ['01!', 1, 1, /missing target/],
    ['01!d', 1, 1, /unknown target register/],
    ['01', 1, 1, /incomplete instruction/],
    ['00!c $', 1, 6, /unexpected character/],
  ];
  for (const [src, line, col, re] of cases) {
    const r = tryParse(src);
    assert.equal(r.ok, false, src);
    assert.ok(r.error instanceof ParseError);
    assert.equal(r.error.line, line, `line of ${JSON.stringify(src)}`);
    assert.equal(r.error.col, col, `col of ${JSON.stringify(src)}`);
    assert.match(r.error.message, re);
    assert.match(r.error.message, new RegExp(`line ${line}, column ${col}`));
  }
});

// All programs over the elementary instructions up to length 4: 1 + 4 + 16 + 64 + 256.
function* elementaryPrograms(maxLen) {
  const names = PATTERNS.map((p) => `${p}!c`);
  function* rec(prefix) {
    yield prefix;
    if (prefix.length < maxLen) for (const n of names) yield* rec([...prefix, n]);
  }
  yield* rec([]);
}

test('normalization: canonical form equals semantics for every program up to length 4', () => {
  let count = 0;
  for (const names of elementaryPrograms(4)) {
    const prog = programFromNames(names);
    const steps = normalizeWithSteps(prog);
    // Canonical form has the same action on all eight states.
    const canon = programFromNames(steps.canonical);
    for (const s of STATES) assert.equal(execute(canon, s), execute(prog, s));
    // Survivors + 2 * cancellations account for every transposition.
    assert.equal(steps.survivors.length + 2 * steps.cancellations.length, steps.expanded.length);
    assert.equal(steps.survivors.length, steps.canonical.length);
    // Canonical order and no repetition.
    const idx = steps.canonical.map((n) => PATTERNS.indexOf(n.slice(0, 2)));
    assert.deepEqual(idx, [...new Set(idx)].sort());
    count++;
  }
  assert.equal(count, 341);
});

test('normal form is unique: every one of the 16 elements has one canonical form', () => {
  const seen = new Map();
  for (const m of ELEMENTS) {
    const text = canonicalText(m);
    assert.ok(!seen.has(text));
    seen.set(text, m);
    assert.equal(normalizeMask(parse(text)), m);
  }
});

test('normalization of the documented cancellation example', () => {
  const r = normalizeWithSteps(parse('11!c * 01!c * 11!c'));
  assert.equal(r.canonicalText, '01!c');
  assert.equal(r.maskString, '0100');
  assert.deepEqual(r.cancellations.map((c) => [c.first, c.second]), [[0, 2]]);
});

test('forward then backward execution returns every state to its start, for all 16 elements', () => {
  for (const m of ELEMENTS) {
    const prog = programFromNames(canonicalText(m) === 'id' ? [] : canonicalText(m).split(' * '));
    const withWild = [...prog, makeInstruction('??!c'), makeInstruction('OR'), makeInstruction('?1!c')];
    for (const p of [prog, withWild]) {
      for (const s of STATES) {
        const mach = new Machine(p, registersOf(s));
        mach.runForward();
        assert.equal(mach.state, execute(p, s));
        assert.equal(mach.pc, p.length);
        mach.runBackward();
        assert.equal(mach.state, s);
        assert.equal(mach.pc, 0);
        assert.equal(executeBackward(p, execute(p, s)), s);
      }
    }
  }
});

test('backward execution from an arbitrary output recovers the unique preimage', () => {
  const prog = parse('AND * ?0!c * 01!c');
  const m = normalizeMask(prog);
  for (const out of STATES) {
    const mach = new Machine(prog);
    mach.loadAsOutput(registersOf(out));
    assert.equal(mach.pc, prog.length);
    mach.runBackward();
    assert.equal(applyToState(m, mach.state), out);
  }
});

test('single steps move the program counter and record a trace', () => {
  const prog = parse('11!c 00!c');
  const mach = new Machine(prog, { a: 1, b: 1, c: 0 });
  assert.equal(mach.current.name, '11!c');
  const s1 = mach.stepForward();
  assert.equal(s1.flipped, true);
  assert.equal(maskToString(s1.mask), '0001');
  const s2 = mach.stepForward();
  assert.equal(s2.flipped, false);
  assert.equal(mach.stepForward(), null);
  assert.equal(mach.registers.c, 1);
  const b1 = mach.stepBackward();
  assert.equal(b1.direction, 'backward');
  assert.equal(b1.index, 1);
  mach.stepBackward();
  assert.equal(mach.registers.c, 0);
  assert.equal(mach.stepBackward(), null);
  assert.equal(mach.trace.length, 4);
});

test('product of instruction masks equals normalization', () => {
  const prog = parse('OR AND ?1!c NAND XNOR 0?!c');
  assert.equal(normalizeMask(prog), product(prog.map((i) => i.mask)));
});
