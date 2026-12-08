// The circular tape machine. Pure: no DOM.
//
// State: a circular tape t ∈ {0,1}ⁿ and a head position p ∈ ℤₙ (n · 2ⁿ states).
// Three generators, each a bijection of the states:
//
//   MOVE    p ↦ p + 1 (mod n)          MOVEᵏ moves k cells, MOVE⁻ᵏ moves back
//   FLIP    t[p] ↦ ¬t[p]
//   TOFF    t[p+2] ↦ t[p+2] ⊕ (t[p] ∧ t[p+1])
//
// and one control instruction:
//
//   HALT    stop if t[p] = 1, otherwise go on to the next instruction
//
// A program that contains HALT loops: after its last instruction it jumps back
// to the first. A program without HALT runs once. Every step that does not
// halt is still a bijection of the configurations (pc, t, p), so a run can be
// stepped backward without history, and a run that never halts must come back
// to its starting configuration: it is a cycle.
//
// Two irreversible instructions are also available:
//
//   SET     t[p] ↦ 1
//   CLEAR   t[p] ↦ 0
//
// They are not bijections: they erase the old bit. A program that uses them is
// not a permutation. The stepping machine keeps every erased bit on a history
// stack so that it can still step backward (Landauer's price, made visible),
// and a run that never halts may fall into a cycle that avoids its start.
//
// Language:
//
//   program    ::= ( definition | factor )*
//   definition ::= 'def' NAME '=' factor* <end of line>
//   factor     ::= atom exponent?
//   atom       ::= MOVE | FLIP | TOFF | HALT | SET | CLEAR | NAME | '(' factor* ')'
//   exponent   ::= '^' '-'? digits | '^{' '-'? digits '}' | superscript digits (⁻¹ ² …)
//
// Products are written by juxtaposition or with * · ×. Comments start with
// '#' or '//'. Keywords and names are case-insensitive. A negative exponent
// means the inverse: (P)⁻¹ runs the inverses of P's steps in reverse order.

export const MAX_STEPS = 20000;
/** Most steps Run takes before it gives up on a looping program. */
export const RUN_LIMIT = 2_000_000;
export const MIN_CELLS = 3;
export const MAX_CELLS = 16;

export class TapeParseError extends Error {
  constructor(message, line, col, offset, length = 1) {
    super(`${message} (line ${line}, column ${col})`);
    this.name = 'TapeParseError';
    this.reason = message;
    this.line = line;
    this.col = col;
    this.offset = offset;
    this.length = length;
  }
}

const KEYWORDS = new Set(['MOVE', 'FLIP', 'TOFF', 'HALT', 'SET', 'CLEAR']);
const ERASING = new Set(['SET', 'CLEAR']);
const SUPERSCRIPTS = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', '⁻': '-' };
const MUL = new Set(['*', '·', '×', '⋅', '∘']);

// ---------------------------------------------------------------------------
// Lexer
// ---------------------------------------------------------------------------

function lex(source) {
  const tokens = [];
  let i = 0;
  let line = 1;
  let col = 1;
  const push = (type, value, start, sl, sc) => tokens.push({ type, value, offset: start, length: i - start, line: sl, col: sc });
  const adv = () => {
    if (source[i] === '\n') { line++; col = 1; } else col++;
    i++;
  };
  while (i < source.length) {
    const ch = source[i];
    const start = i; const sl = line; const sc = col;
    if (ch === '\n') { adv(); push('nl', '\n', start, sl, sc); continue; }
    if (ch === ' ' || ch === '\t' || ch === '\r' || MUL.has(ch)) { adv(); continue; }
    if (ch === '#' || (ch === '/' && source[i + 1] === '/')) {
      while (i < source.length && source[i] !== '\n') adv();
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      while (i < source.length && /[A-Za-z0-9_]/.test(source[i])) adv();
      push('word', source.slice(start, i).toUpperCase(), start, sl, sc);
      continue;
    }
    if (ch === '(' || ch === ')' || ch === '=') { adv(); push(ch, ch, start, sl, sc); continue; }
    if (ch === '^') {
      adv();
      let braced = false;
      if (source[i] === '{') { braced = true; adv(); }
      const numStart = i;
      if (source[i] === '-' || source[i] === '−') adv();
      while (i < source.length && /[0-9]/.test(source[i])) adv();
      const text = source.slice(numStart, i).replace('−', '-');
      if (!/^-?[0-9]+$/.test(text)) {
        throw new TapeParseError("'^' must be followed by an integer, as in MOVE^2 or MOVE^-1", sl, sc, start, i - start || 1);
      }
      if (braced) {
        if (source[i] !== '}') throw new TapeParseError("missing '}' after the exponent", line, col, i);
        adv();
      }
      push('exp', Number(text), start, sl, sc);
      continue;
    }
    if (SUPERSCRIPTS[ch]) {
      let text = '';
      while (i < source.length && SUPERSCRIPTS[source[i]]) { text += SUPERSCRIPTS[source[i]]; adv(); }
      if (!/^-?[0-9]+$/.test(text)) throw new TapeParseError('a superscript exponent needs digits, as in MOVE⁻¹', sl, sc, start, i - start);
      push('exp', Number(text), start, sl, sc);
      continue;
    }
    throw new TapeParseError(`unexpected character '${ch}'`, sl, sc, start);
  }
  return tokens;
}

// ---------------------------------------------------------------------------
// Parser: produces a flat list of primitive steps
// ---------------------------------------------------------------------------

const inverseStep = (s) => (s.op === 'MOVE' ? { ...s, k: -s.k } : s);

/** The inverse of a list of steps: reversed, each step inverted. Only meaningful for reversible steps. */
export function inverseSteps(steps) {
  return steps.slice().reverse().map(inverseStep);
}

function power(steps, k, tok) {
  if (k === 1) return steps;
  if (k === 0) return [];
  const base = k < 0 ? inverseSteps(steps) : steps;
  const times = Math.abs(k);
  if (base.length * times > MAX_STEPS) {
    throw new TapeParseError(`the program expands to more than ${MAX_STEPS} steps`, tok.line, tok.col, tok.offset, tok.length);
  }
  const out = [];
  for (let r = 0; r < times; r++) out.push(...base);
  return out;
}

/**
 * Parse source into { steps, defs }. Each step is
 *   { op: 'MOVE' | 'FLIP' | 'TOFF', k (MOVE only), offset, length, line, col, via }
 * where offset/length locate the source text that produced it and `via` names
 * the definition it came from, if any. Throws TapeParseError.
 */
export function parseTape(source) {
  const tokens = lex(source);
  const defs = new Map();
  let pos = 0;
  const peek = () => tokens[pos];
  const err = (msg, tok) => {
    const t = tok ?? tokens[tokens.length - 1] ?? { line: 1, col: 1, offset: 0, length: 1 };
    return new TapeParseError(msg, t.line, t.col, tok ? t.offset : source.length, tok ? t.length : 1);
  };
  const where = (tok) => ({ offset: tok.offset, length: tok.length, line: tok.line, col: tok.col });

  // factors until a stop token type (')' or 'nl' or end)
  function factors(stopAtNewline, insideParen) {
    const out = [];
    for (;;) {
      const tok = peek();
      if (!tok) {
        if (insideParen) throw err("missing ')'", insideParen);
        return out;
      }
      if (tok.type === 'nl') {
        if (stopAtNewline) return out;
        pos++;
        continue;
      }
      if (tok.type === ')') {
        if (!insideParen) throw err("')' without a matching '('", tok);
        return out;
      }
      if (tok.type === 'word' && tok.value === 'DEF') {
        throw err("'def' must start a line", tok);
      }
      const steps = factor();
      if (out.length + steps.length > MAX_STEPS) throw err(`the program expands to more than ${MAX_STEPS} steps`, tok);
      out.push(...steps);
    }
  }

  function factor() {
    const tok = peek();
    let steps;
    if (tok.type === 'word') {
      pos++;
      if (tok.value === 'MOVE') steps = [{ op: 'MOVE', k: 1, ...where(tok), via: null }];
      else if (KEYWORDS.has(tok.value)) steps = [{ op: tok.value, ...where(tok), via: null }];
      else if (defs.has(tok.value)) {
        steps = defs.get(tok.value).map((s) => ({ ...s, ...where(tok), via: s.via ?? tok.value }));
      } else {
        throw err(`unknown name '${tok.value}': the instructions are MOVE, FLIP, TOFF, HALT, SET and CLEAR, and names come from 'def'`, tok);
      }
    } else if (tok.type === '(') {
      pos++;
      steps = factors(false, tok);
      pos++; // ')'
    } else if (tok.type === 'exp') {
      throw err('an exponent needs something on its left', tok);
    } else if (tok.type === '=') {
      throw err("'=' is only used in 'def NAME = …'", tok);
    } else {
      throw err(`unexpected '${tok.value}'`, tok);
    }
    const next = peek();
    if (next && next.type === 'exp') {
      pos++;
      if (steps.length === 1 && steps[0].op === 'MOVE' && tok.type === 'word' && tok.value === 'MOVE') {
        // MOVEᵏ is a single step.
        steps = [{ ...steps[0], k: next.value, length: next.offset + next.length - tok.offset }];
      } else {
        steps = power(steps, next.value, next).map((s) => (tok.type === '(' ? { ...s } : s));
      }
      if (peek() && peek().type === 'exp') throw err('two exponents in a row; use parentheses, as in (MOVE^2)^3', peek());
    }
    return steps;
  }

  const program = [];
  while (pos < tokens.length) {
    const tok = peek();
    if (tok.type === 'nl') { pos++; continue; }
    if (tok.type === 'word' && tok.value === 'DEF') {
      pos++;
      const name = peek();
      if (!name || name.type !== 'word') throw err("expected a name after 'def'", name);
      if (KEYWORDS.has(name.value) || name.value === 'DEF') throw err(`'${name.value}' is a keyword and cannot be redefined`, name);
      if (defs.has(name.value)) throw err(`'${name.value}' is already defined`, name);
      pos++;
      const eq = peek();
      if (!eq || eq.type !== '=') throw err(`expected '=' after 'def ${name.value}'`, eq);
      pos++;
      defs.set(name.value, factors(true, null));
      continue;
    }
    const steps = factors(true, null);
    if (program.length + steps.length > MAX_STEPS) throw err(`the program expands to more than ${MAX_STEPS} steps`, tok);
    program.push(...steps);
  }
  return { steps: program, defs: Object.fromEntries(defs) };
}

export function tryParseTape(source) {
  try {
    return { ok: true, ...parseTape(source), error: null };
  } catch (e) {
    if (e instanceof TapeParseError) return { ok: false, steps: null, defs: null, error: e };
    throw e;
  }
}

// ---------------------------------------------------------------------------
// Semantics
// ---------------------------------------------------------------------------

export const mod = (x, n) => ((x % n) + n) % n;

/** Readable name of a step for a tape of n cells. */
export function stepText(step) {
  if (step.op !== 'MOVE') return step.op;
  if (step.k === 1) return 'MOVE';
  return `MOVE^${step.k}`;
}

/** Text of a step list. */
export function stepsText(steps) {
  return steps.length ? steps.map(stepText).join(' ') : 'id';
}

/**
 * Apply one step to an integer-encoded state: bit i of `tape` is cell i.
 * Returns the new { tape, p }. Every step is a bijection.
 */
export function applyStepInt(step, tape, p, n) {
  switch (step.op) {
    case 'MOVE': return { tape, p: mod(p + step.k, n) };
    case 'FLIP': return { tape: tape ^ (1 << p), p };
    case 'HALT': return { tape, p }; // reads only; the machine decides whether to stop
    case 'SET': return { tape: tape | (1 << p), p };
    case 'CLEAR': return { tape: tape & ~(1 << p), p };
    case 'TOFF': {
      const a = (tape >> p) & 1;
      const b = (tape >> ((p + 1) % n)) & 1;
      return { tape: a & b ? tape ^ (1 << ((p + 2) % n)) : tape, p };
    }
    default: throw new RangeError(`unknown step ${step.op}`);
  }
}

/** Cells touched by a step at head position p: what it reads and what it writes. */
export function stepCells(step, p, n) {
  if (step.op === 'FLIP') return { reads: [], writes: [p] };
  if (step.op === 'TOFF') return { reads: [p, (p + 1) % n], writes: [(p + 2) % n] };
  if (step.op === 'HALT') return { reads: [p], writes: [] };
  if (ERASING.has(step.op)) return { reads: [], writes: [p] };
  return { reads: [], writes: [] };
}

export const tapeToInt = (cells) => cells.reduce((t, bit, i) => t | (bit << i), 0);
export const intToTape = (t, n) => Array.from({ length: n }, (_, i) => (t >> i) & 1);

export const hasHalt = (steps) => steps.some((s) => s.op === 'HALT');
/** A program is reversible exactly when it uses no SET or CLEAR. */
export const isReversible = (steps) => !steps.some((s) => ERASING.has(s.op));

/** Run one pass of the steps from a state, treating HALT as a no-op. */
export function runTape(steps, n, cells, p = 0) {
  let s = { tape: tapeToInt(cells), p: mod(p, n) };
  for (const step of steps) s = applyStepInt(step, s.tape, s.p, n);
  return { cells: intToTape(s.tape, n), p: s.p };
}

/**
 * Run a program with its control flow: once if it has no HALT, otherwise in a
 * loop until a HALT finds t[p] = 1. Returns
 *   { cells, p, status: 'finished' | 'halted' | 'cycle' | 'limit', steps, pc }
 * 'cycle' means the run repeated a configuration, so it never halts. For a
 * reversible program the repeated configuration is always the start.
 */
export function execute(steps, n, cells, p = 0, limit = RUN_LIMIT) {
  const start = { tape: tapeToInt(cells), p: mod(p, n) };
  if (!hasHalt(steps)) {
    const out = runTape(steps, n, cells, p);
    return { ...out, status: 'finished', steps: steps.length, pc: steps.length };
  }
  let { tape, p: q } = start;
  let pc = 0;
  const reversible = isReversible(steps);
  const key = () => (pc * n + q) * 2 ** n + tape;
  const seen = reversible ? null : new Set([key()]);
  for (let t = 1; t <= limit; t++) {
    const step = steps[pc];
    if (step.op === 'HALT' && ((tape >> q) & 1)) {
      return { cells: intToTape(tape, n), p: q, status: 'halted', steps: t, pc };
    }
    ({ tape, p: q } = applyStepInt(step, tape, q, n));
    pc = (pc + 1) % steps.length;
    if (reversible ? pc === 0 && tape === start.tape && q === start.p : seen.has(key())) {
      return { cells: intToTape(tape, n), p: q, status: 'cycle', steps: t, pc };
    }
    seen?.add(key());
  }
  return { cells: intToTape(tape, n), p: q, status: 'limit', steps: limit, pc };
}

/**
 * A stepping interpreter. Backward steps apply the inverse step on the current
 * state, so no history is needed: reversibility does the work. A program with
 * HALT loops; `time` counts executed steps and `pc` wraps around.
 */
export class TapeMachine {
  static TRACE_LIMIT = 500;

  constructor(steps, n, cells = new Array(n).fill(0), p = 0) {
    this.steps = steps;
    this.n = n;
    this.loops = hasHalt(steps);
    this.reversible = isReversible(steps);
    this.reset(cells, p);
  }

  reset(cells = this.initial, p = this.initialP ?? 0) {
    this.initial = cells.slice(0, this.n);
    while (this.initial.length < this.n) this.initial.push(0);
    this.initialP = mod(p, this.n);
    this.tape = tapeToInt(this.initial);
    this.p = this.initialP;
    this.pc = 0;
    this.time = 0;
    this.halted = false;
    this.trace = [];
    this.erased = []; // bits overwritten by SET and CLEAR, newest last
    this.cycle = null; // { from, at }: configuration at time `at` repeats the one at `from`
    this.seen = this.reversible ? null : new Map([[this.#key(), 0]]);
  }

  #key() { return (this.pc * this.n + this.p) * 2 ** this.n + this.tape; }

  get cells() { return intToTape(this.tape, this.n); }
  get finished() { return !this.loops && this.pc >= this.steps.length; }
  get done() { return this.steps.length === 0 || this.halted || this.finished; }
  get current() { return this.done ? null : this.steps[this.pc]; }
  /** Back at the starting configuration after running: a looping program that never halts. */
  get atStart() {
    return this.loops && this.time > 0 && !this.halted && this.pc === 0
      && this.p === this.initialP && this.tape === tapeToInt(this.initial);
  }
  /** The run has repeated a configuration, so it will never halt. */
  get repeating() { return this.reversible ? this.atStart : this.cycle !== null; }
  /** Completed passes through a looping program. */
  get passes() { return this.loops ? Math.floor((this.time - (this.halted ? 1 : 0)) / this.steps.length) : 0; }

  #log(entry) {
    this.trace.push(entry);
    if (this.trace.length > TapeMachine.TRACE_LIMIT) this.trace.shift();
    return entry;
  }

  stepForward() {
    if (this.done) return null;
    const step = this.steps[this.pc];
    const before = { cells: this.cells, p: this.p };
    const index = this.pc;
    if (step.op === 'HALT' && ((this.tape >> this.p) & 1)) {
      this.halted = true;
      this.time++;
      return this.#log({ index, direction: 'forward', step, before, after: before, changed: false, halted: true });
    }
    if (ERASING.has(step.op)) this.erased.push((this.tape >> this.p) & 1);
    const s = applyStepInt(step, this.tape, this.p, this.n);
    const changed = s.tape !== this.tape;
    this.tape = s.tape;
    this.p = s.p;
    this.time++;
    this.pc++;
    if (this.loops && this.pc === this.steps.length) this.pc = 0;
    if (this.seen && this.loops) {
      const k = this.#key();
      if (this.seen.has(k)) { if (!this.cycle) this.cycle = { from: this.seen.get(k), at: this.time }; } else this.seen.set(k, this.time);
    }
    return this.#log({ index, direction: 'forward', step, before, after: { cells: this.cells, p: this.p }, changed, halted: false });
  }

  stepBackward() {
    if (this.time === 0) return null;
    const before = { cells: this.cells, p: this.p };
    if (this.halted) {
      this.halted = false;
      this.time--;
      return this.#log({ index: this.pc, direction: 'backward', step: this.steps[this.pc], before, after: before, changed: false, halted: true });
    }
    if (this.seen && this.seen.get(this.#key()) === this.time) this.seen.delete(this.#key());
    if (this.cycle && this.cycle.at >= this.time) this.cycle = null;
    this.pc = this.pc === 0 ? this.steps.length - 1 : this.pc - 1;
    const step = this.steps[this.pc];
    let s;
    if (ERASING.has(step.op)) {
      const old = this.erased.pop();
      s = { tape: old ? this.tape | (1 << this.p) : this.tape & ~(1 << this.p), p: this.p };
    } else {
      s = applyStepInt(inverseStep(step), this.tape, this.p, this.n);
    }
    const changed = s.tape !== this.tape;
    this.tape = s.tape;
    this.p = s.p;
    this.time--;
    return this.#log({ index: this.pc, direction: 'backward', step, before, after: { cells: this.cells, p: this.p }, changed, halted: false });
  }

  /** Run until done, back at the start (never halts), or the step limit. Returns the number of steps taken. */
  runForward(limit = RUN_LIMIT) {
    let k = 0;
    while (k < limit && this.stepForward()) {
      k++;
      if (this.repeating) break;
    }
    return k;
  }

  runBackward() { while (this.stepBackward()); }
}

// ---------------------------------------------------------------------------
// Analysis
// ---------------------------------------------------------------------------

/**
 * Lamplighter normal form of a TOFF-free program: every such program equals
 * "flip the cells at these offsets from the start, then end k cells away".
 * Returns null if the program contains TOFF.
 */
export function lamplighterNormalForm(steps, n) {
  if (steps.some((s) => s.op === 'TOFF' || ERASING.has(s.op))) return null;
  let d = 0;
  let mask = 0;
  for (const s of steps) {
    if (s.op === 'MOVE') d = mod(d + s.k, n);
    else if (s.op === 'FLIP') mask ^= 1 << d;
  }
  const offsets = [];
  for (let i = 0; i < n; i++) if (mask & (1 << i)) offsets.push(i);
  const short = (k) => { const r = mod(k, n); return r > n / 2 ? r - n : r; };
  const out = [];
  let at = 0;
  for (const o of offsets) {
    const k = short(o - at);
    if (k) out.push({ op: 'MOVE', k });
    out.push({ op: 'FLIP' });
    at = o;
  }
  const last = short(d - at);
  if (last) out.push({ op: 'MOVE', k: last });
  return { offsets, shift: d, steps: out, text: stepsText(out) };
}

const gcd = (a, b) => (b === 0n ? a : gcd(b, a % b));

/**
 * The program as a permutation of all n · 2ⁿ states: identity test, order,
 * cycle count, fixed points and sign. Returns null when it would be too costly.
 */
export function permutationStats(steps, n, budget = 4e6) {
  if (!isReversible(steps)) return null;
  const size = n * 2 ** n;
  if (size * Math.max(1, steps.length) > budget) return null;
  const image = new Int32Array(size);
  for (let p = 0; p < n; p++) {
    for (let t = 0; t < 2 ** n; t++) {
      let s = { tape: t, p };
      for (const step of steps) s = applyStepInt(step, s.tape, s.p, n);
      image[p * 2 ** n + t] = s.p * 2 ** n + s.tape;
    }
  }
  const seen = new Uint8Array(size);
  let cycles = 0;
  let fixed = 0;
  let order = 1n;
  let transpositions = 0;
  for (let x = 0; x < size; x++) {
    if (seen[x]) continue;
    let len = 0;
    for (let y = x; !seen[y]; y = image[y]) { seen[y] = 1; len++; }
    cycles++;
    if (len === 1) fixed++;
    transpositions += len - 1;
    const L = BigInt(len);
    order = (order / gcd(order, L)) * L;
  }
  return { states: size, identity: fixed === size, order, cycles, fixed, even: transpositions % 2 === 0 };
}

/**
 * Truth table: for every assignment of the input cells (head at 0, every other
 * cell 0), run the program (looping until HALT if it has one) and read the
 * output cells. A row is clean when the run ends, every cell that is not an
 * output is back to its initial value, and the head is back at 0.
 */
export function truthTable(steps, n, inputs, outputs, limit = 100_000) {
  const rows = [];
  for (let v = 0; v < 2 ** inputs.length; v++) {
    const cells = new Array(n).fill(0);
    const ins = inputs.map((_, i) => (v >> (inputs.length - 1 - i)) & 1);
    inputs.forEach((c, i) => { cells[c] = ins[i]; });
    const out = execute(steps, n, cells, 0, limit);
    const ends = out.status === 'finished' || out.status === 'halted';
    const clean = ends && out.p === 0 && out.cells.every((bit, c) => outputs.includes(c) || bit === cells[c]);
    rows.push({
      inputs: ins, before: cells, after: out.cells, outputs: outputs.map((c) => out.cells[c]), head: out.p, clean,
      status: out.status, steps: out.steps,
    });
  }
  return rows;
}

/** Parse a list of cell indices such as "0 1, 3". */
export function parseCells(text, n) {
  const parts = text.split(/[\s,]+/).filter(Boolean);
  const cells = [];
  for (const part of parts) {
    if (!/^[0-9]+$/.test(part)) return { ok: false, error: `'${part}' is not a cell number` };
    const c = Number(part);
    if (c >= n) return { ok: false, error: `cell ${c} is off a ${n}-cell tape` };
    if (cells.includes(c)) return { ok: false, error: `cell ${c} is listed twice` };
    cells.push(c);
  }
  return { ok: true, cells };
}

// ---------------------------------------------------------------------------
// Example programs
// ---------------------------------------------------------------------------

export const TAPE_EXAMPLES = [
  {
    name: 'NOT (in place)',
    n: 4, inputs: [0], outputs: [0],
    source: `# NOT is a bijection, so it may overwrite its input.
FLIP              # cell 0 ← ¬cell 0`,
  },
  {
    name: 'AND (Toffoli)',
    n: 4, inputs: [0, 1], outputs: [2],
    source: `# cells: 0 = x, 1 = y, 2 = o (starts at 0)
TOFF              # o ← o ⊕ (x ∧ y)`,
  },
  {
    name: 'OR (De Morgan)',
    n: 4, inputs: [0, 1], outputs: [2],
    source: `# x ∨ y = ¬(¬x ∧ ¬y). Cells: 0 = x, 1 = y, 2 = o.
def NEG = FLIP MOVE FLIP MOVE^-1    # x ← ¬x, y ← ¬y
NEG                 # negate the inputs
TOFF                # o ← ¬x ∧ ¬y
NEG                 # uncompute: restore x and y
MOVE^2 FLIP MOVE^-2 # o ← ¬o = x ∨ y`,
  },
  {
    name: 'CNOT (copy)',
    n: 4, inputs: [0, 1], outputs: [2],
    source: `# t[p+2] ⊕= t[p+1], whatever t[p] holds:
# (¬x ∧ y) ⊕ (x ∧ y) = y. From o = 0 this copies y into o.
FLIP TOFF         # o ⊕= ¬x ∧ y
FLIP TOFF         # o ⊕= x ∧ y`,
  },
  {
    name: 'XOR',
    n: 4, inputs: [0, 1], outputs: [2],
    source: `# o ← x ⊕ y as two copies into the same cell.
def CX  = FLIP TOFF FLIP TOFF                            # t[p+2] ⊕= t[p+1]
def CX2 = MOVE FLIP MOVE^-1 TOFF MOVE FLIP MOVE^-1 TOFF  # t[p+2] ⊕= t[p]
CX                # o ⊕= y
CX2               # o ⊕= x`,
  },
  {
    name: 'Half adder',
    n: 4, inputs: [0, 1], outputs: [1, 2],
    source: `# carry into cell 2, sum into cell 1 (in place: y ← x ⊕ y).
def CX = FLIP TOFF FLIP TOFF     # t[p+2] ⊕= t[p+1]
TOFF              # cell 2 ← x ∧ y  (carry)
MOVE^-1           # head on cell 3: around the circle, cell −1
CX                # cell 1 ⊕= cell 0  (sum)
MOVE              # head back on cell 0`,
  },
  {
    name: 'SWAP on 3 cells',
    n: 3, inputs: [0, 1], outputs: [0, 1],
    source: `# Three CNOTs swap cells 0 and 1. On a 3-cell circle,
# cell 1 + 2 = cell 0, so a copy can also flow "leftward".
def CX  = FLIP TOFF FLIP TOFF                            # t[p+2] ⊕= t[p+1]
def CX2 = MOVE FLIP MOVE^-1 TOFF MOVE FLIP MOVE^-1 TOFF  # t[p+2] ⊕= t[p]
MOVE^-1 CX MOVE   # cell 1 ⊕= cell 0
MOVE CX2 MOVE^-1  # cell 0 ⊕= cell 1
MOVE^-1 CX MOVE   # cell 1 ⊕= cell 0`,
  },
  {
    name: 'AND of three (ancilla)',
    n: 6, inputs: [0, 1, 3], outputs: [4],
    source: `# cells: 0 = x, 1 = y, 2 = w (scratch), 3 = z, 4 = o
TOFF              # w ← x ∧ y
MOVE^2 TOFF       # o ← w ∧ z = x ∧ y ∧ z
MOVE^-2 TOFF      # uncompute w: the scratch cell is clean again`,
  },
  {
    name: 'Lamplighter word',
    n: 6, inputs: [], outputs: [0, 1, 2, 3, 4, 5],
    source: `# Without TOFF the program never reads the tape. Any such
# word reduces to "flip these cells, then stop k cells away".
# FLIP and MOVE do not commute: compare FLIP MOVE with MOVE FLIP.
MOVE FLIP MOVE^2 FLIP MOVE^-1 FLIP
MOVE^-2 FLIP MOVE^3 FLIP MOVE^-4`,
  },
  {
    name: 'Powers and inverses',
    n: 5, inputs: [], outputs: [0, 1, 2, 3, 4],
    source: `# On a 5-cell circle MOVE⁵ = id and MOVE⁻¹ = MOVE⁴.
MOVE^5            # a full lap: the head comes back
(MOVE FLIP)^3     # light cells 1, 2 and 3
MOVE^4 MOVE       # MOVE⁴ = MOVE⁻¹, so this goes back one, then forward one
(MOVE FLIP)^-3    # the inverse: reversed order, inverted steps`,
  },
  {
    name: 'Search for a 1 (HALT)',
    n: 8, inputs: [5], outputs: [], initial: [0, 0, 0, 0, 0, 1, 0, 0],
    source: `# Walk around the ring until the head is on a 1.
# With HALT the program loops: after the last instruction
# it jumps back to the first.
MOVE
HALT              # stop if t[p] = 1, otherwise go on`,
  },
  {
    name: 'Light the ring (HALT)',
    n: 6, inputs: [], outputs: [0, 1, 2, 3, 4, 5],
    source: `# Light a cell and move on, until the head comes back to a lit cell.
# On a blank n-cell ring it halts after n passes.
FLIP
MOVE
HALT`,
  },
  {
    name: 'Never halts (HALT)',
    n: 5, inputs: [], outputs: [],
    source: `# On a blank ring HALT never sees a 1. Every step is a
# permutation, so the run must come back to where it started:
# it is a cycle, and the machine never halts.
MOVE
HALT`,
  },
  {
    name: 'Erase the ring (SET/CLEAR)',
    n: 4, inputs: [0, 1, 2, 3], outputs: [0, 1, 2, 3], initial: [1, 0, 1, 1],
    source: `# CLEAR overwrites a bit: every input ends as 0000, so the
# program is not a permutation and the input cannot be read back
# from the output. Step back still works because the machine
# keeps each erased bit on a history stack.
(CLEAR MOVE)^4`,
  },
];
