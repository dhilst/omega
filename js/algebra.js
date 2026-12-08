// Algebraic core of the Reversible Boolean Machine.
//
// Machine states are 3-bit numbers s = 4a + 2b + c (a, b immutable inputs, c target).
// A pattern index p in 0..3 encodes the input pair (a, b) = (p >> 1, p & 1).
// The elementary instruction "ab!c" is the transposition (ab0 ab1).
//
// A transformation of the group G = S_2^4 is a 4-bit mask. Following the
// written convention, the leftmost bit belongs to pattern 00:
//   00!c = 1000, 01!c = 0100, 10!c = 0010, 11!c = 0001
// Composition is bitwise XOR, the identity is 0000 and every element is its
// own inverse. This module is pure: no DOM, no I/O.

export const PATTERNS = Object.freeze(['00', '01', '10', '11']);
export const STATES = Object.freeze([0, 1, 2, 3, 4, 5, 6, 7]);
export const ELEMENTS = Object.freeze(Array.from({ length: 16 }, (_, i) => i));
export const IDENTITY = 0;
export const FULL = 0b1111;

/** Bit of the mask that belongs to pattern index p (00 -> 8, 01 -> 4, 10 -> 2, 11 -> 1). */
export function patternBit(p) {
  if (!Number.isInteger(p) || p < 0 || p > 3) throw new RangeError(`bad pattern index ${p}`);
  return 1 << (3 - p);
}

/** Mask of the elementary transposition with the given pattern string, e.g. "10". */
export function elementaryMask(pattern) {
  const p = PATTERNS.indexOf(pattern);
  if (p < 0) throw new RangeError(`bad elementary pattern ${pattern}`);
  return patternBit(p);
}

/** Group operation. Order is irrelevant (the group is Abelian) but kept for clarity. */
export function compose(m1, m2) {
  return (m1 ^ m2) & FULL;
}

/** Product of a list of masks. */
export function product(masks) {
  let m = IDENTITY;
  for (const x of masks) m ^= x;
  return m & FULL;
}

/** Inverse element. Every element is an involution, so the inverse is itself. */
export function inverse(m) {
  return m & FULL;
}

export function maskToString(m) {
  return (m & FULL).toString(2).padStart(4, '0');
}

export function stringToMask(s) {
  if (!/^[01]{4}$/.test(s)) throw new RangeError(`bad mask string ${s}`);
  return parseInt(s, 2);
}

export function popcount(m) {
  let n = 0;
  for (let x = m & FULL; x; x &= x - 1) n++;
  return n;
}

/** Pattern indices whose transposition is present, in canonical order 00, 01, 10, 11. */
export function patternsOf(m) {
  const out = [];
  for (let p = 0; p < 4; p++) if (m & patternBit(p)) out.push(p);
  return out;
}

export function stateBits(s) {
  return s.toString(2).padStart(3, '0');
}

export function registersOf(s) {
  return { a: (s >> 2) & 1, b: (s >> 1) & 1, c: s & 1 };
}

export function stateOf({ a, b, c }) {
  return ((a & 1) << 2) | ((b & 1) << 1) | (c & 1);
}

/** The two states swapped by the elementary transposition with pattern index p. */
export function transpositionStates(p) {
  return [2 * p, 2 * p + 1];
}

/** Action of a transformation on a machine state. */
export function applyToState(m, s) {
  const p = s >> 1;
  return m & patternBit(p) ? s ^ 1 : s;
}

/** The permutation of {0..7} represented by m: perm[s] = image of s. */
export function permutation(m) {
  return STATES.map((s) => applyToState(m, s));
}

/** Composition of permutations given as arrays: first p, then q. */
export function composePermutations(p, q) {
  return p.map((x) => q[x]);
}

export function isBijection(perm) {
  if (perm.length !== 8) return false;
  const seen = new Set(perm);
  return seen.size === 8 && perm.every((x) => Number.isInteger(x) && x >= 0 && x < 8);
}

/**
 * Recover the mask of a permutation of the eight states, or null if the
 * permutation is not an element of G (it moves a or b, or is not a product of
 * the four disjoint transpositions).
 */
export function permutationToMask(perm) {
  if (!isBijection(perm)) return null;
  let m = 0;
  for (let p = 0; p < 4; p++) {
    const [x, y] = transpositionStates(p);
    if (perm[x] === x && perm[y] === y) continue;
    if (perm[x] === y && perm[y] === x) m |= patternBit(p);
    else return null;
  }
  return m;
}

/** Non-trivial cycles of the permutation of m, each as [x, y]. */
export function cycles(m) {
  return patternsOf(m).map((p) => transpositionStates(p));
}

/** Cycle notation, e.g. "(000 001)(110 111)" or "(0 1)(6 7)"; identity is "id". */
export function cycleNotation(m, base = 'binary') {
  const cs = cycles(m);
  if (cs.length === 0) return 'id';
  const fmt = base === 'binary' ? stateBits : String;
  return cs.map(([x, y]) => `(${fmt(x)} ${fmt(y)})`).join('');
}

/** Two-line notation: top row the states, bottom row their images. */
export function twoLine(m, base = 'binary') {
  const fmt = base === 'binary' ? stateBits : String;
  return { top: STATES.map(fmt), bottom: permutation(m).map(fmt) };
}

/** Order of the element in the group: 1 for identity, 2 otherwise. */
export function order(m) {
  return (m & FULL) === 0 ? 1 : 2;
}

/** The Boolean function f(a,b) such that c -> c XOR f(a,b), as truth table indexed by pattern. */
export function booleanFunction(m) {
  return PATTERNS.map((_, p) => (m & patternBit(p) ? 1 : 0));
}

/**
 * The sixteen Boolean functions f : B x B -> B, indexed by their truth table
 * f(00) f(01) f(10) f(11), which is also the mask of the permutation that
 * recovers f as c <- c XOR f(a, b).
 */
export const BINARY_FUNCTIONS = Object.freeze([
  { mask: 0b0000, name: 'FALSE', formula: '0', fn: () => 0 },
  { mask: 0b0001, name: 'AND', formula: 'a ∧ b', fn: (a, b) => a & b },
  { mask: 0b0010, name: 'a NIMPLIES b', formula: 'a ∧ ¬b', fn: (a, b) => a & (1 - b) },
  { mask: 0b0011, name: 'projection a', formula: 'a', fn: (a) => a },
  { mask: 0b0100, name: 'b NIMPLIES a', formula: '¬a ∧ b', fn: (a, b) => (1 - a) & b },
  { mask: 0b0101, name: 'projection b', formula: 'b', fn: (a, b) => b },
  { mask: 0b0110, name: 'XOR', formula: 'a ⊕ b', fn: (a, b) => a ^ b },
  { mask: 0b0111, name: 'OR', formula: 'a ∨ b', fn: (a, b) => a | b },
  { mask: 0b1000, name: 'NOR', formula: '¬(a ∨ b)', fn: (a, b) => 1 - (a | b) },
  { mask: 0b1001, name: 'XNOR', formula: 'a ↔ b', fn: (a, b) => 1 - (a ^ b) },
  { mask: 0b1010, name: 'NOT b', formula: '¬b', fn: (a, b) => 1 - b },
  { mask: 0b1011, name: 'converse implication', formula: 'b → a', fn: (a, b) => a | (1 - b) },
  { mask: 0b1100, name: 'NOT a', formula: '¬a', fn: (a) => 1 - a },
  { mask: 0b1101, name: 'IMPLIES', formula: 'a → b', fn: (a, b) => (1 - a) | b },
  { mask: 0b1110, name: 'NAND', formula: '¬(a ∧ b)', fn: (a, b) => 1 - (a & b) },
  { mask: 0b1111, name: 'TRUE', formula: '1', fn: () => 1 },
]);
