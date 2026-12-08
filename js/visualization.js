// SVG and HTML renderings of the algebra. Depends on the DOM; the engine does not.

import {
  STATES, ELEMENTS, PATTERNS, patternBit, permutation, stateBits, maskToString,
  cycleNotation, twoLine, applyToState,
} from './algebra.js';
import { ALIAS_MASKS } from './parser.js';
import { cayleyEdges } from './optimizer.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

export function svg(tag, attrs = {}, children = []) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) el.setAttribute(k, v);
  for (const c of [].concat(children)) {
    if (c === null || c === undefined) continue;
    el.append(typeof c === 'string' ? document.createTextNode(c) : c);
  }
  return el;
}

export function h(tag, attrs = {}, children = []) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of [].concat(children)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
  }
  return el;
}

/** Colors of the four generators, used consistently across all figures. */
export const GENERATOR_COLORS = ['#c8203f', '#c9a45c', '#d9cdb8', '#6f9a8d'];
const WILDCARD_COLOR = '#8f6fa8';
const ALIAS_COLOR = '#b5773d';

/** Names of aliases equal to an element (TRUE and NOT coincide). */
export function elementNames(m) {
  const names = Object.entries(ALIAS_MASKS)
    .filter(([n, v]) => v === m && n !== 'TRUE' && n !== 'FALSE')
    .map(([n]) => n);
  if (m === 0) names.unshift('id');
  return names;
}

/**
 * The eight machine states as four columns, one per input pattern ab,
 * with c = 0 above and c = 1 below. Each column carries its transposition.
 *   mask        transformation whose swaps are drawn as active
 *   state       current state (ringed), optional
 *   next        state reached after the active swaps, optional
 */
export function renderStateDiagram(container, { mask = 0, state = null, caption = '' } = {}) {
  const W = 480; const H = 250;
  const colX = (p) => 70 + p * 113;
  const rowY = (c) => (c === 0 ? 70 : 170);
  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'states-svg', role: 'img', 'aria-label': `Eight machine states; active swaps ${cycleNotation(mask)}` });
  root.append(svg('defs', {}, [
    svg('marker', { id: 'arrow-c', viewBox: '0 0 10 10', refX: 8, refY: 5, markerWidth: 6, markerHeight: 6, orient: 'auto-start-reverse' }, [
      svg('path', { d: 'M0,0 L10,5 L0,10 z', fill: '#c8203f' }),
    ]),
  ]));
  for (let p = 0; p < 4; p++) {
    const x = colX(p);
    const active = Boolean(mask & patternBit(p));
    const g = svg('g', { class: `transposition ${active ? 'active' : 'inactive'}` });
    g.append(svg('text', { x, y: 22, class: 'col-label', 'text-anchor': 'middle' }, `${PATTERNS[p]}!c`));
    // Swap arcs on both sides of the column.
    const y0 = rowY(0) + 22; const y1 = rowY(1) - 22;
    g.append(svg('path', {
      d: `M ${x - 30} ${y0} C ${x - 52} ${y0 + 18}, ${x - 52} ${y1 - 18}, ${x - 30} ${y1}`,
      class: 'swap-arc', 'marker-end': active ? 'url(#arrow-c)' : null,
    }));
    g.append(svg('path', {
      d: `M ${x + 30} ${y1} C ${x + 52} ${y1 - 18}, ${x + 52} ${y0 + 18}, ${x + 30} ${y0}`,
      class: 'swap-arc', 'marker-end': active ? 'url(#arrow-c)' : null,
    }));
    for (const c of [0, 1]) {
      const s = 2 * p + c;
      const isCur = state === s;
      g.append(svg('g', { class: `state-node${isCur ? ' current' : ''}` }, [
        svg('circle', { cx: x, cy: rowY(c), r: 24 }),
        svg('text', { x, y: rowY(c) + 5, 'text-anchor': 'middle', class: 'state-bits' }, stateBits(s)),
      ]));
    }
    g.append(svg('text', { x, y: 222, class: 'col-sub', 'text-anchor': 'middle' }, `(${stateBits(2 * p)} ${stateBits(2 * p + 1)})`));
    root.append(g);
  }
  if (state !== null) {
    const target = applyToState(mask, state);
    const p = state >> 1;
    if (target !== state) {
      root.append(svg('text', { x: colX(p), y: 244, class: 'col-flip', 'text-anchor': 'middle' }, `${stateBits(state)} ↦ ${stateBits(target)}`));
    }
  }
  container.replaceChildren(root);
  if (caption) container.append(h('p', { class: 'figcaption', text: caption }));
}

/** Four mask cells labeled with their input patterns. */
export function renderMaskBits(container, mask, { cancelled = 0 } = {}) {
  const cells = PATTERNS.map((pat, p) => {
    const on = Boolean(mask & patternBit(p));
    return h('div', { class: `mask-cell${on ? ' on' : ''}${cancelled & patternBit(p) ? ' cancelled' : ''}` }, [
      h('span', { class: 'mask-bit', text: on ? '1' : '0' }),
      h('span', { class: 'mask-pat', text: pat }),
    ]);
  });
  container.replaceChildren(h('div', { class: 'mask-row', title: `mask ${maskToString(mask)}` }, cells));
}

export function renderTwoLine(container, mask, base = 'binary') {
  const { top, bottom } = twoLine(mask, base);
  const moved = permutation(mask).map((x, i) => x !== i);
  container.replaceChildren(h('div', { class: 'two-line' }, [
    h('span', { class: 'paren', text: '(' }),
    h('table', {}, [
      h('tr', {}, top.map((t) => h('td', { text: t }))),
      h('tr', {}, bottom.map((t, i) => h('td', { class: moved[i] ? 'moved' : '', text: t }))),
    ]),
    h('span', { class: 'paren', text: ')' }),
  ]));
}

/** Complete input/output mapping table for a transformation. */
export function renderMapping(container, mask, { highlight = null } = {}) {
  const rows = STATES.map((s) => {
    const out = applyToState(mask, s);
    return h('tr', { class: `${out !== s ? 'flip' : ''}${highlight === s ? ' hl' : ''}` }, [
      h('td', { text: s }),
      h('td', { class: 'mono', text: stateBits(s) }),
      h('td', { text: '↦' }),
      h('td', { class: 'mono', text: stateBits(out) }),
      h('td', { text: out }),
      h('td', { class: 'note', text: out !== s ? `c flipped by ${PATTERNS[s >> 1]}!c` : 'fixed' }),
    ]);
  });
  container.replaceChildren(h('table', { class: 'mapping' }, [
    h('thead', {}, h('tr', {}, ['dec', 'abc', '', "a'b'c'", 'dec', ''].map((t) => h('th', { text: t })))),
    h('tbody', {}, rows),
  ]));
}

/** Expanded transpositions with cancelled pairs struck and linked. */
export function renderCancellation(container, steps) {
  const pairOf = new Map();
  steps.cancellations.forEach((c, k) => {
    pairOf.set(c.first, k + 1);
    pairOf.set(c.second, k + 1);
  });
  if (steps.expanded.length === 0) {
    container.replaceChildren(h('p', { class: 'muted', text: 'The program is empty: it is the identity.' }));
    return;
  }
  const chips = steps.expanded.map((t, i) => {
    const k = pairOf.get(i);
    return h('span', {
      class: `chip gen-${t.pattern}${k ? ' cancelled' : ' survivor'}`,
      title: k ? `cancels with its partner (pair ${k})` : 'survives into the normal form',
    }, [t.name, k ? h('sup', { text: `${k}` }) : null]);
  });
  const acc = steps.accumulator.map((m, i) => h('span', { class: 'acc', title: `after transposition ${i + 1}` }, maskToString(m)));
  container.replaceChildren(
    h('div', { class: 'chips' }, chips),
    h('div', { class: 'acc-row' }, [h('span', { class: 'muted', text: 'accumulator: 0000 → ' }), ...acc.flatMap((a, i) => (i ? [' → ', a] : [a]))]),
  );
}

/** Layout of the 16 elements: Petrie projection of the 4-cube. */
export function cayleyLayout(size = 520, pad = 46) {
  const vecs = [0, 45, 90, 135].map((d) => [Math.cos((d * Math.PI) / 180), -Math.sin((d * Math.PI) / 180)]);
  const raw = ELEMENTS.map((m) => {
    let x = 0; let y = 0;
    for (let p = 0; p < 4; p++) if (m & patternBit(p)) { x += vecs[p][0]; y += vecs[p][1]; }
    return [x, y];
  });
  const xs = raw.map((r) => r[0]); const ys = raw.map((r) => r[1]);
  const minX = Math.min(...xs); const maxX = Math.max(...xs);
  const minY = Math.min(...ys); const maxY = Math.max(...ys);
  const scale = (size - 2 * pad) / Math.max(maxX - minX, maxY - minY);
  const offX = (size - (maxX - minX) * scale) / 2;
  const offY = (size - (maxY - minY) * scale) / 2;
  return raw.map(([x, y]) => [offX + (x - minX) * scale, offY + (y - minY) * scale]);
}

export function instructionColor(name, mask) {
  const elem = PATTERNS.findIndex((_, p) => patternBit(p) === mask);
  if (/^[01]{2}!c$/.test(name) && elem >= 0) return GENERATOR_COLORS[elem];
  if (name.includes('?')) return WILDCARD_COLOR;
  return ALIAS_COLOR;
}

/**
 * Cayley graph of G.
 *  instructions  native instructions whose edges are drawn [{name, mask}]
 *  path          walk to highlight [{from, to, name}]
 *  current       vertex to ring
 *  target        destination vertex
 *  selected      vertex selected by the user
 *  onSelect      callback(mask)
 */
export function renderCayley(container, {
  instructions = [], path = [], current = null, target = null, selected = null, onSelect = null, upTo = path.length,
} = {}) {
  const S = 520;
  const pos = cayleyLayout(S);
  const root = svg('svg', { viewBox: `0 0 ${S} ${S}`, class: 'cayley-svg', role: 'img', 'aria-label': 'Cayley graph of the sixteen-element group' });
  root.append(svg('defs', {}, [
    svg('marker', { id: 'arrow-path', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 5, markerHeight: 5, orient: 'auto' }, [
      svg('path', { d: 'M0,0 L10,5 L0,10 z', fill: '#ff4d6a' }),
    ]),
    svg('radialGradient', { id: 'node-glow' }, [
      svg('stop', { offset: '0%', 'stop-color': '#3a1018' }),
      svg('stop', { offset: '100%', 'stop-color': '#1c1718' }),
    ]),
  ]));
  const edges = svg('g', { class: 'edges' });
  for (const e of cayleyEdges(instructions)) {
    const [x1, y1] = pos[e.from]; const [x2, y2] = pos[e.to];
    const elementary = /^[01]{2}!c$/.test(e.name);
    edges.append(svg('line', {
      x1, y1, x2, y2,
      stroke: instructionColor(e.name, e.mask),
      class: `edge${elementary ? '' : ' derived'}`,
    }, [svg('title', {}, `${maskToString(e.from)} —${e.name}— ${maskToString(e.to)}`)]));
  }
  root.append(edges);

  const walk = svg('g', { class: 'walk' });
  path.forEach((step, i) => {
    if (i >= upTo) return;
    const [x1, y1] = pos[step.from]; const [x2, y2] = pos[step.to];
    const dx = x2 - x1; const dy = y2 - y1; const len = Math.hypot(dx, dy) || 1;
    const r = 22;
    const sx = x1 + (dx / len) * r; const sy = y1 + (dy / len) * r;
    const ex = x2 - (dx / len) * (r + 3); const ey = y2 - (dy / len) * (r + 3);
    // Bow the segment slightly so that reversed steps stay visible.
    const mx = (sx + ex) / 2 - (dy / len) * 14; const my = (sy + ey) / 2 + (dx / len) * 14;
    walk.append(svg('path', {
      d: step.from === step.to ? '' : `M ${sx} ${sy} Q ${mx} ${my} ${ex} ${ey}`,
      class: `walk-seg${i === upTo - 1 ? ' last' : ''}`,
      'marker-end': 'url(#arrow-path)',
    }));
    walk.append(svg('text', { x: mx, y: my - 4, class: 'walk-label', 'text-anchor': 'middle' }, `${i + 1}·${step.name}`));
  });
  root.append(walk);

  const nodes = svg('g', { class: 'nodes' });
  for (const m of ELEMENTS) {
    const [x, y] = pos[m];
    const names = elementNames(m);
    const cls = ['cnode'];
    if (m === 0) cls.push('identity');
    if (m === current) cls.push('current');
    if (m === target) cls.push('target');
    if (m === selected) cls.push('selected');
    const g = svg('g', { class: cls.join(' '), tabindex: 0, 'data-mask': m, role: 'button', 'aria-label': `element ${maskToString(m)} ${names.join(' ')}` }, [
      svg('circle', { cx: x, cy: y, r: 21 }),
      svg('text', { x, y: y + 4, 'text-anchor': 'middle', class: 'cnode-mask' }, maskToString(m)),
      names.length ? svg('text', { x, y: y + 35, 'text-anchor': 'middle', class: 'cnode-name' }, names.join('·')) : null,
      svg('title', {}, `${maskToString(m)}  ${cycleNotation(m)}${names.length ? `  = ${names.join(' = ')}` : ''}`),
    ]);
    if (onSelect) {
      g.addEventListener('click', () => onSelect(m));
      g.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); onSelect(m); } });
    }
    nodes.append(g);
  }
  root.append(nodes);
  container.replaceChildren(root);
}

/** Legend of instruction colors. */
export function renderLegend(container, instructions) {
  container.replaceChildren(...instructions.filter((i) => i.mask).map((i) => h('span', { class: 'legend-item' }, [
    h('span', { class: `swatch${/^[01]{2}!c$/.test(i.name) ? '' : ' dashed'}`, style: `--c:${instructionColor(i.name, i.mask)}` }),
    i.name,
  ])));
}
