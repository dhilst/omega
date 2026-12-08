// Canonical normal form. Pure: no DOM.
//
// Using only  Ti * Tj = Tj * Ti  and  Ti * Ti = id, every program reduces to
// a product of distinct elementary transpositions in canonical order
// 00, 01, 10, 11. The reduction is a single left-to-right pass holding one
// 4-bit accumulator: O(N) time, O(1) auxiliary space.

import { PATTERNS, patternBit, patternsOf, maskToString } from './algebra.js';

/** Normal form mask of a program: O(N) time over its elementary transpositions, O(1) space. */
export function normalizeMask(program) {
  let acc = 0;
  for (const ins of program) {
    for (const p of ins.expansion) acc ^= patternBit(p);
  }
  return acc;
}

/** Canonical elementary instruction names for a mask. */
export function canonicalNames(mask) {
  return patternsOf(mask).map((p) => `${PATTERNS[p]}!c`);
}

export function canonicalText(mask) {
  const names = canonicalNames(mask);
  return names.length ? names.join(' * ') : 'id';
}

/** Elementary transpositions of a program, with the instruction each one came from. */
export function expand(program) {
  const out = [];
  program.forEach((ins, index) => {
    for (const p of ins.expansion) out.push({ pattern: p, name: `${PATTERNS[p]}!c`, source: index });
  });
  return out;
}

/**
 * Normalization with an explanation. Still one pass with O(1) working state:
 * the accumulator plus, for each of the four transpositions, the position of
 * its currently unpaired occurrence. Pairs found are reported as
 * cancellations; the report itself is output, not working space.
 */
export function normalizeWithSteps(program) {
  const expanded = expand(program);
  const open = [-1, -1, -1, -1];
  let acc = 0;
  const cancellations = [];
  const accumulator = [];
  expanded.forEach((t, i) => {
    acc ^= patternBit(t.pattern);
    if (open[t.pattern] >= 0) {
      cancellations.push({ pattern: t.pattern, name: t.name, first: open[t.pattern], second: i });
      open[t.pattern] = -1;
    } else {
      open[t.pattern] = i;
    }
    accumulator.push(acc);
  });
  const survivors = open.filter((i) => i >= 0).sort((x, y) => x - y);
  return {
    expanded,
    cancellations,
    survivors,
    accumulator,
    mask: acc,
    maskString: maskToString(acc),
    canonical: canonicalNames(acc),
    canonicalText: canonicalText(acc),
  };
}
