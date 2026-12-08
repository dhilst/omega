// Program equivalence. Pure: no DOM.
//
// P ≡ Q  ⇔  normalize(P * inverse(Q)) = id.
// The algebraic verdict is cross-checked by running both programs on all
// eight machine states.

import { inverse, maskToString, STATES } from './algebra.js';
import { normalizeMask, normalizeWithSteps } from './normalizer.js';
import { execute } from './interpreter.js';
import { makeInstruction } from './parser.js';

/** inverse(Q): the inverses of Q's instructions in reverse order. */
export function inverseProgram(program) {
  return program
    .slice()
    .reverse()
    .map((ins) => ({ ...ins, mask: inverse(ins.mask), inverted: true }));
}

export function checkEquivalence(p, q) {
  const product = [...p, ...inverseProgram(q)];
  const productSteps = normalizeWithSteps(product);
  const productMask = normalizeMask(product);
  const maskP = normalizeMask(p);
  const maskQ = normalizeMask(q);
  const rows = STATES.map((s) => {
    const x = execute(p, s);
    const y = execute(q, s);
    return { input: s, p: x, q: y, agree: x === y };
  });
  const exhaustive = rows.every((r) => r.agree);
  const equivalent = productMask === 0;
  if (equivalent !== exhaustive) {
    throw new Error('internal inconsistency: algebraic and exhaustive verdicts differ');
  }
  const counterexample = rows.find((r) => !r.agree) ?? null;
  return {
    equivalent,
    maskP,
    maskQ,
    productMask,
    productSteps,
    product,
    rows,
    counterexample,
    explanation: equivalent
      ? `normalize(P * Q⁻¹) = ${maskToString(maskP)} ⊕ ${maskToString(maskQ)} = 0000 = id`
      : `normalize(P * Q⁻¹) = ${maskToString(maskP)} ⊕ ${maskToString(maskQ)} = ${maskToString(productMask)} ≠ id`,
  };
}

export { makeInstruction };
