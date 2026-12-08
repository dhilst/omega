// Live tables for the Paper tab. Every number shown is computed by the engine.

import {
  BINARY_FUNCTIONS, STATES, applyToState, maskToString, cycleNotation, popcount,
} from './algebra.js';
import { ALIAS_DEFINITIONS, ALIAS_MASKS, parse } from './parser.js';
import { canonicalText } from './normalizer.js';
import {
  PRECOMPUTED, costModel, defaultWeights, optimize, measure,
} from './optimizer.js';
import { h } from './visualization.js';

const prog = (names) => (names.length ? names.join(' * ') : 'id');
const fmt = (x) => (Number.isInteger(x) ? String(x) : String(Math.round(x * 100) / 100));

function table(head, rows, cls = '') {
  return h('table', { class: `mapping paper-tab ${cls}` }, [
    h('thead', {}, h('tr', {}, head.map((t) => h('th', {}, t)))),
    h('tbody', {}, rows),
  ]);
}

/** The weighted model of Proposition 5, where greedy rewriting is suboptimal. */
export function greedyCounterexample() {
  const weights = {
    ...defaultWeights(), '0?!c': 0.5, '1?!c': 0.5, '?0!c': 3, '?1!c': 3,
  };
  const model = costModel('weighted', weights);
  const report = optimize(parse('01!c * 11!c'), model);
  return { weights, model, report };
}

/**
 * Fill one figure. Each figure is isolated: if one fails, the others still
 * render and the failed one says so instead of staying silently empty.
 */
function fill(root, id, build) {
  const host = root.querySelector(`#${id}`);
  if (!host) return;
  try {
    host.replaceChildren(...build());
  } catch (e) {
    host.replaceChildren(h('p', { class: 'status error', text: `This table failed to render: ${e.message}. Try a hard refresh (Ctrl+Shift+R).` }));
    console.error(e);
  }
}

export function renderPaper(root) {
  // Table 1: the sixteen binary functions.
  fill(root, 'paper-functions', () => [table(
    ['f', 'formula', 'truth table = mask', 'permutation (cycles)', 'canonical program', 'shortest with wildcards', 'verified'],
    BINARY_FUNCTIONS.map((f) => {
      const ok = STATES.every((s) => {
        const a = (s >> 2) & 1; const b = (s >> 1) & 1; const c = s & 1;
        return applyToState(f.mask, s) === ((a << 2) | (b << 1) | (c ^ f.fn(a, b)));
      });
      return h('tr', {}, [
        h('td', { text: f.name }),
        h('td', { class: 'mono', text: f.formula }),
        h('td', { class: 'mono', text: maskToString(f.mask) }),
        h('td', { class: 'mono', text: cycleNotation(f.mask) }),
        h('td', { class: 'mono', text: canonicalText(f.mask) }),
        h('td', { class: 'mono', text: prog(PRECOMPUTED.instructions[f.mask].names) }),
        h('td', { text: ok ? '✓ 8/8' : '✗' }),
      ]);
    }),
    'functions',
  )]);

  // Table 2: aliases.
  fill(root, 'paper-aliases', () => [table(
    ['alias', 'definition', 'mask'],
    Object.entries(ALIAS_DEFINITIONS).map(([n, d]) => h('tr', {}, [
      h('td', { class: 'mono', text: n }),
      h('td', { class: 'mono', text: prog(d) }),
      h('td', { class: 'mono', text: maskToString(ALIAS_MASKS[n]) }),
    ])),
  )]);

  // Table 3: distance distributions.
  const dist = (key) => {
    const d = [];
    for (const e of PRECOMPUTED[key]) d[e.length] = (d[e.length] ?? 0) + 1;
    return d;
  };
  const dt = dist('transpositions'); const di = dist('instructions');
  const maxLen = Math.max(dt.length, di.length);
  fill(root, 'paper-distances', () => [table(
    ['native instructions', ...Array.from({ length: maxLen }, (_, k) => `d = ${k}`), 'diameter'],
    [['elementary (4)', dt], ['elementary + wildcards (9)', di]].map(([label, d]) => h('tr', {}, [
      h('td', { text: label }),
      ...Array.from({ length: maxLen }, (_, k) => h('td', { text: String(d[k] ?? 0) })),
      h('td', { text: String(d.length - 1) }),
    ])),
  )]);

  // Table 4: optimal programs.
  fill(root, 'paper-optimal', () => [table(
    ['mask', 'popcount', 'elementary only', 'with wildcards'],
    PRECOMPUTED.instructions.map((e) => h('tr', {}, [
      h('td', { class: 'mono', text: maskToString(e.mask) }),
      h('td', { text: String(popcount(e.mask)) }),
      h('td', { class: 'mono', text: prog(PRECOMPUTED.transpositions[e.mask].names) }),
      h('td', { class: 'mono', text: prog(e.names) }),
    ])),
  )]);

  // Proposition 5: a live counterexample to greedy optimality.
  const { report } = greedyCounterexample();
  const greedy = report.passes.rewriting;
  const cost = (names) => fmt(measure(names, costModel('weighted', greedyCounterexample().weights)).cost);
  fill(root, 'paper-greedy', () => [
    h('em', { text: 'Proof (by example, computed live). ' }),
    'Let the wildcards 0?!c and 1?!c cost 0.5, let ?0!c and ?1!c cost 3, and let every elementary instruction cost 1. Take P = ',
    h('code', { text: '01!c * 11!c' }), ' (mask 0101). Pass 2 merges P into ',
    h('code', { text: prog(report.passes.merging) }), ` (cost ${cost(report.passes.merging)}). Pass 3 then factors 0101 = 1100 ⊕ 1001, giving `,
    h('code', { text: prog(greedy) }), ` (cost ${cost(greedy)}). Dijkstra's algorithm returns `,
    h('code', { text: report.optimized.text }), ` (cost ${fmt(report.optimized.metrics.cost)}), which is the original program. The greedy result is strictly worse. ∎`,
  ]);

  root.querySelector('#paper-print')?.addEventListener('click', () => window.print());
}
