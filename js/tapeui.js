// User interface of the Tape Machine tab.

import {
  tryParseTape, TapeMachine, TAPE_EXAMPLES, stepText, stepsText, stepCells, inverseSteps,
  lamplighterNormalForm, permutationStats, truthTable, parseCells, MIN_CELLS, MAX_CELLS, mod,
  execute, hasHalt, isReversible,
} from './tape.js';
import { h, svg } from './visualization.js';

const $ = (sel) => document.querySelector(sel);
const KEY = 'rbm.tape';

const ui = {
  n: 4,
  steps: [],
  error: null,
  initial: [0, 0, 0, 0],
  machine: null,
  timer: null,
  playing: null, // 'forward' | 'backward'
  headAngle: 0,
  ring: null,
};

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify({
      n: ui.n, src: $('#tape-src').value, initial: ui.initial,
      inputs: $('#tape-inputs').value, outputs: $('#tape-outputs').value, delay: $('#tape-delay').value,
    }));
  } catch { /* storage unavailable */ }
}

function load() {
  try { return JSON.parse(localStorage.getItem(KEY)) ?? null; } catch { return null; }
}

// ---------------------------------------------------------------------------
// The ring
// ---------------------------------------------------------------------------

const SIZE = 420;
const C = SIZE / 2;

function cellPos(i, n, r) {
  const a = (2 * Math.PI * i) / n - Math.PI / 2;
  return [C + r * Math.cos(a), C + r * Math.sin(a)];
}

function buildRing() {
  const n = ui.n;
  const R = 150;
  const cellR = Math.max(14, Math.min(30, (Math.PI * R) / n - 6));
  const cells = [];
  const root = svg('svg', { viewBox: `0 0 ${SIZE} ${SIZE}`, class: 'tape-svg', role: 'img', 'aria-label': 'Circular tape' });
  root.append(svg('circle', { cx: C, cy: C, r: R, class: 'tape-track' }));
  for (let i = 0; i < n; i++) {
    const [x, y] = cellPos(i, n, R);
    const [lx, ly] = cellPos(i, n, R + cellR + 16);
    const g = svg('g', { class: 'tape-cell', tabindex: 0, role: 'button', 'aria-label': `cell ${i}` }, [
      svg('circle', { cx: x, cy: y, r: cellR }),
      svg('text', { x, y: y + 1, class: 'bit', 'dominant-baseline': 'middle', 'text-anchor': 'middle' }, '0'),
      svg('text', { x: lx, y: ly + 1, class: 'idx', 'dominant-baseline': 'middle', 'text-anchor': 'middle' }, String(i)),
    ]);
    const toggle = () => {
      stopPlay();
      ui.initial[i] ^= 1;
      ui.machine.reset(ui.initial, 0);
      setHeadAngle(0, false);
      save();
      render();
    };
    g.addEventListener('click', toggle);
    g.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } });
    cells.push(g);
    root.append(g);
  }
  // The head: an arrow on the inside of the ring, rotated around the center.
  const tip = R - cellR - 6;
  const head = svg('g', { class: 'tape-head' }, [
    svg('line', { x1: C, y1: C, x2: C, y2: C - tip + 14 }),
    svg('path', { d: `M ${C} ${C - tip} l -10 18 l 20 0 z` }),
    svg('circle', { cx: C, cy: C, r: 6 }),
  ]);
  root.append(head);
  const label = svg('text', { x: C, y: C + 34, class: 'tape-center', 'text-anchor': 'middle' }, '');
  const sub = svg('text', { x: C, y: C + 54, class: 'tape-center-sub', 'text-anchor': 'middle' }, '');
  root.append(label, sub);
  $('#tape-ring').replaceChildren(root);
  ui.ring = { root, cells, head, label, sub };
  setHeadAngle(ui.machine ? ui.machine.p * (360 / n) : 0, false);
}

function setHeadAngle(angle, animate) {
  ui.headAngle = angle;
  if (!ui.ring) return;
  const { head } = ui.ring;
  const ms = Math.min(400, delayMs() * 0.6);
  head.style.transition = animate ? `transform ${ms}ms ease-in-out` : 'none';
  head.style.transform = `rotate(${angle}deg)`;
}

function renderRing(last) {
  const m = ui.machine;
  const n = ui.n;
  const cells = m.cells;
  const next = m.current;
  const touched = next ? stepCells(next, m.p, n) : { reads: [], writes: [] };
  const changedCell = last && last.changed ? diffCell(last.before.cells, last.after.cells) : -1;
  ui.ring.cells.forEach((g, i) => {
    g.classList.toggle('one', cells[i] === 1);
    g.classList.toggle('read', touched.reads.includes(i));
    g.classList.toggle('write', touched.writes.includes(i));
    g.classList.toggle('under-head', i === m.p);
    g.classList.remove('changed');
    if (i === changedCell) { void g.getBBox?.(); g.classList.add('changed'); }
    g.querySelector('.bit').textContent = String(cells[i]);
  });
  ui.ring.root.classList.toggle('halted', m.halted);
  let label;
  let sub = '';
  if (m.halted) { label = 'HALTED'; sub = `HALT found a 1 on cell ${m.p}`; }
  else if (m.atStart) { label = 'back at the start'; sub = 'the run is a cycle: it never halts'; }
  else if (m.repeating) { label = 'repeating'; sub = `same configuration as at step ${m.cycle.from}: it never halts`; }
  else if (!next) { label = m.steps.length ? 'finished' : 'empty program'; }
  else {
    label = `next: ${stepText(next)}`;
    if (next.op === 'TOFF') sub = cells[m.p] & cells[(m.p + 1) % n] ? `both controls 1: cell ${(m.p + 2) % n} flips` : 'a control is 0: nothing flips';
    else if (next.op === 'MOVE') sub = `head ${m.p} → ${mod(m.p + next.k, n)}`;
    else if (next.op === 'HALT') sub = cells[m.p] ? `cell ${m.p} is 1: the machine halts` : `cell ${m.p} is 0: go on`;
    else if (next.op === 'SET' || next.op === 'CLEAR') sub = `cell ${m.p} ← ${next.op === 'SET' ? 1 : 0}, the old bit goes to history`;
    else sub = `cell ${m.p} flips`;
  }
  ui.ring.label.textContent = label;
  ui.ring.sub.textContent = sub;
}

function diffCell(a, b) {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return i;
  return -1;
}

// ---------------------------------------------------------------------------
// Machine panel
// ---------------------------------------------------------------------------

function delayMs() {
  const v = Number($('#tape-delay').value);
  return Number.isFinite(v) && v > 0 ? Math.max(50, v * 1000) : 1000;
}

function render(last = null) {
  const m = ui.machine;
  $('#tape-pc').textContent = String(m.pc);
  $('#tape-len').textContent = String(m.steps.length);
  $('#tape-head').textContent = String(m.p);
  $('#tape-bits').textContent = m.cells.join('');
  $('#tape-next').textContent = m.current ? stepText(m.current) + (m.current.via ? ` (in ${m.current.via})` : '') : '—';
  $('#tape-time').textContent = m.loops ? `${m.time} (pass ${m.passes + 1})` : String(m.time);
  const st = $('#tape-run-status');
  let state;
  if (m.halted) state = ['halted', `halted after ${m.time} steps`];
  else if (m.atStart) state = ['cycle', `back at the start after ${m.time} steps: never halts`];
  else if (m.repeating) state = ['cycle', `step ${m.time} repeats step ${m.cycle.from}: never halts`];
  else if (m.done) state = ['done', m.steps.length ? 'finished' : 'empty'];
  else if (m.time === 0) state = ['ready', m.loops ? 'ready · loops until HALT sees a 1' : 'ready · runs once'];
  else state = ['running', 'running'];
  st.textContent = state[1];
  st.className = `mono run-${state[0]}`;
  $('#tape-history').textContent = m.reversible ? 'none needed' : `${m.erased.length} erased bit${m.erased.length === 1 ? '' : 's'}${m.erased.length ? `: ${m.erased.slice(-24).join('')}` : ''}`;
  renderRing(last);

  // Listing: one chip per primitive step.
  const list = $('#tape-listing');
  if (list.childElementCount !== m.steps.length + 1) {
    list.replaceChildren(...m.steps.map((s, i) => h('button', {
      class: `ins op-${s.op.toLowerCase()}`, title: s.via ? `from ${s.via}, line ${s.line}` : `line ${s.line}`,
      onclick: () => { stopPlay(); seek(i); },
    }, [h('span', { class: 'idx' }, String(i)), ' ', stepText(s)])), h('span', { class: 'ins end' }, m.loops ? '↺ back to 0' : 'end'));
  }
  [...list.children].forEach((el, i) => {
    el.classList.toggle('done', i < m.pc);
    el.classList.toggle('current', i === m.pc && !m.done);
    el.classList.toggle('halted-at', m.halted && i === m.pc);
  });
  list.children[m.pc]?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });

  // Highlight the source text of the next step.
  const ta = $('#tape-src');
  if (m.current && document.activeElement !== ta) ta.setSelectionRange(m.current.offset, m.current.offset + m.current.length);

  // Trace.
  const trace = $('#tape-trace');
  if (!m.trace.length) {
    trace.replaceChildren(h('li', { class: 'muted' }, 'No steps executed yet.'));
  } else {
    trace.replaceChildren(...m.trace.slice(-60).map((e) => h('li', { class: `${e.direction} ${e.changed || e.halted ? 'flipped' : ''}` }, [
      h('span', { class: 'dir' }, e.direction === 'forward' ? '→' : '←'),
      h('span', { class: 'mono' }, `${e.index}: ${e.direction === 'forward' || e.step.op === 'HALT' ? stepText(e.step) : (e.step.op === 'SET' || e.step.op === 'CLEAR' ? `undo ${e.step.op}` : `${stepText(e.step)}⁻¹`)}`),
      h('span', { class: 'mono' }, `${e.before.cells.join('')} @${e.before.p} → ${e.after.cells.join('')} @${e.after.p}`),
      h('span', { class: 'note' }, describe(e)),
    ])));
    trace.scrollTop = trace.scrollHeight;
  }
  updateButtons();
}

function describe(e) {
  if (e.step.op === 'MOVE') return `head ${e.before.p} → ${e.after.p}`;
  if (e.step.op === 'FLIP') return `cell ${e.before.p} flipped`;
  if (e.step.op === 'SET' || e.step.op === 'CLEAR') {
    return e.direction === 'forward' ? `cell ${e.before.p} ← ${e.step.op === 'SET' ? 1 : 0}` : `cell ${e.before.p} restored from history`;
  }
  if (e.step.op === 'HALT') {
    if (e.halted) return e.direction === 'forward' ? `cell ${e.before.p} is 1: halt` : 'un-halt';
    return `cell ${e.before.p} is 0: go on`;
  }
  return e.changed ? `cell ${(e.before.p + 2) % ui.n} flipped` : 'no flip';
}

function updateButtons() {
  const m = ui.machine;
  const ok = !ui.error;
  $('#tape-step').disabled = !ok || m.done;
  $('#tape-run').disabled = !ok || m.done;
  $('#tape-step-back').disabled = !ok || m.time === 0;
  $('#tape-run-back').disabled = !ok || m.time === 0;
  $('#tape-play').disabled = !ok || (m.done && ui.playing !== 'forward');
  $('#tape-play-back').disabled = !ok || (m.time === 0 && ui.playing !== 'backward');
  $('#tape-play').textContent = ui.playing === 'forward' ? '❚❚ Pause' : '▷ Play';
  $('#tape-play-back').textContent = ui.playing === 'backward' ? '❚❚ Pause' : '◁ Play back';
}

function forward() {
  const e = ui.machine.stepForward();
  if (e) setHeadAngle(ui.headAngle + (e.step.op === 'MOVE' ? e.step.k : 0) * (360 / ui.n), true);
  render(e);
  return e;
}

function backward() {
  const e = ui.machine.stepBackward();
  if (e) setHeadAngle(ui.headAngle - (e.step.op === 'MOVE' ? e.step.k : 0) * (360 / ui.n), true);
  render(e);
  return e;
}

function seek(i) {
  const m = ui.machine;
  if (m.loops) {
    // Go forward to the next time the program counter reaches i.
    for (let k = 0; k < m.steps.length && m.pc !== i && !m.done; k++) m.stepForward();
  } else {
    while (m.pc < i) m.stepForward();
    while (m.pc > i) m.stepBackward();
  }
  setHeadAngle(m.p * (360 / ui.n), false);
  render();
}

function stopPlay() {
  clearTimeout(ui.timer);
  ui.timer = null;
  ui.playing = null;
  if (ui.machine) updateButtons();
}

function play(direction) {
  if (ui.playing === direction) { stopPlay(); return; }
  stopPlay();
  const m = ui.machine;
  if (direction === 'forward' && m.done) return;
  if (direction === 'backward' && m.time === 0) return;
  ui.playing = direction;
  const tick = () => {
    const e = direction === 'forward' ? forward() : backward();
    const more = direction === 'forward' ? !ui.machine.done && !ui.machine.repeating : ui.machine.time > 0;
    if (!e || !more) { stopPlay(); return; }
    ui.timer = setTimeout(tick, delayMs());
  };
  updateButtons();
  tick();
}

// ---------------------------------------------------------------------------
// Program, analysis, truth table
// ---------------------------------------------------------------------------

function onSource() {
  stopPlay();
  const r = tryParseTape($('#tape-src').value);
  const status = $('#tape-status');
  if (r.ok) {
    ui.error = null;
    ui.steps = r.steps;
    const defs = Object.keys(r.defs);
    status.className = 'status ok';
    status.textContent = `${r.steps.length} primitive step${r.steps.length === 1 ? '' : 's'}${defs.length ? ` · definitions: ${defs.join(', ')}` : ''}`;
  } else {
    ui.error = r.error;
    ui.steps = [];
    status.className = 'status error';
    status.textContent = r.error.message;
  }
  ui.machine = new TapeMachine(ui.steps, ui.n, ui.initial, 0);
  setHeadAngle(0, false);
  $('#tape-listing').replaceChildren();
  render();
  renderAnalysis();
  save();
}

function setN(n) {
  stopPlay();
  ui.n = Math.min(MAX_CELLS, Math.max(MIN_CELLS, Math.trunc(n) || 4));
  $('#tape-n').value = String(ui.n);
  ui.initial = Array.from({ length: ui.n }, (_, i) => ui.initial[i] ?? 0);
  ui.machine = new TapeMachine(ui.steps, ui.n, ui.initial, 0);
  buildRing();
  render();
  renderAnalysis();
  save();
}

function renderAnalysis() {
  const facts = $('#tape-facts');
  const n = ui.n;
  if (ui.error) {
    facts.replaceChildren(h('dt', {}, 'Program'), h('dd', { class: 'status error' }, 'does not parse'));
    $('#tape-truth').replaceChildren();
    return;
  }
  const steps = ui.steps;
  const shift = mod(steps.reduce((d, s) => d + (s.op === 'MOVE' ? s.k : 0), 0), n);
  const nf = lamplighterNormalForm(steps, n);
  const stats = permutationStats(steps, n);
  const inv = inverseSteps(steps);
  const clip = (t) => (t.length > 400 ? `${t.slice(0, 400)} …` : t);
  const loops = hasHalt(steps);
  const reversible = isReversible(steps);
  const run = execute(steps, n, ui.initial, 0, 200_000);
  const runText = {
    finished: `runs once and stops after ${run.steps} steps`,
    halted: `halts after ${run.steps} steps, with the head on cell ${run.p}`,
    cycle: reversible
      ? `never halts: after ${run.steps} steps it is back at its start (the run is a cycle)`
      : `never halts: after ${run.steps} steps it repeats a configuration`,
    limit: `has not halted after ${run.steps.toLocaleString()} steps`,
  }[run.status];
  const rows = [
    ['Reversible?', reversible
      ? 'yes: every step is a bijection of the states'
      : h('span', { class: 'emph' }, 'no: SET and CLEAR erase bits, so the program is not a permutation. The debugger can still step back only because it stores every erased bit.')],
    ['Control', loops ? 'loops: after the last instruction it jumps back to the first, until a HALT finds a 1' : 'straight line: runs once'],
    ['From the initial tape', runText],
    ['States', `${n} · 2^${n} = ${(n * 2 ** n).toLocaleString()}`],
    ['Primitive steps', String(steps.length)],
    ['Net head shift', `${shift} (mod ${n})`],
    ['Lamplighter normal form', nf
      ? h('span', {}, [h('code', { class: 'emph' }, nf.text), h('span', { class: 'muted' }, ` · flips cells at offsets {${nf.offsets.join(', ')}} from the start, then stops ${nf.shift} cells on`)])
      : h('span', { class: 'muted' }, reversible
        ? 'The program uses TOFF, so it reads the tape. It is no longer a lamplighter element, and no flip pattern describes it.'
        : 'The program erases bits, so it is not a group element.')],
  ];
  if (stats) {
    rows.push(
      ['Identity?', stats.identity ? h('strong', { class: 'emph' }, 'yes: the program does nothing') : 'no'],
      ['Order', `${stats.order} (running the program this many times gives id)`],
      ['Cycles', `${stats.cycles.toLocaleString()} cycles, ${stats.fixed.toLocaleString()} fixed states`],
      ['Parity', stats.even ? 'even permutation' : 'odd permutation'],
    );
  } else {
    rows.push(['Permutation', h('span', { class: 'muted' }, reversible ? 'too large to tabulate for this n and length' : 'not a permutation')]);
  }
  if (stats && loops) rows.splice(rows.findIndex((r) => r[0] === 'Identity?'), 0, ['One pass', h('span', { class: 'muted' }, 'The rows below describe one pass through the program, with HALT as a no-op.')]);
  rows.push(['Inverse program', reversible ? h('code', {}, clip(stepsText(inv))) : h('span', { class: 'muted' }, 'none: an erased bit cannot be recomputed')]);
  facts.replaceChildren(...rows.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]));
  renderTruth();
}

function renderTruth() {
  const host = $('#tape-truth');
  if (ui.error) { host.replaceChildren(); return; }
  const n = ui.n;
  const ins = parseCells($('#tape-inputs').value, n);
  const outs = parseCells($('#tape-outputs').value, n);
  if (!ins.ok || !outs.ok) {
    host.replaceChildren(h('p', { class: 'status error' }, (ins.ok ? outs : ins).error));
    return;
  }
  if (ins.cells.length > 6) {
    host.replaceChildren(h('p', { class: 'status error' }, 'at most 6 input cells (64 rows)'));
    return;
  }
  const rows = truthTable(ui.steps, n, ins.cells, outs.cells);
  const allClean = rows.every((r) => r.clean);
  host.replaceChildren(
    h('table', { class: 'mapping' }, [
      h('thead', {}, h('tr', {}, [
        ...ins.cells.map((c) => h('th', {}, `in ${c}`)),
        ...outs.cells.map((c) => h('th', {}, `out ${c}`)),
        h('th', {}, 'tape before → after'),
        h('th', {}, 'head'),
        h('th', {}, 'run'),
        h('th', {}, 'clean'),
        h('th', {}, ''),
      ])),
      h('tbody', {}, rows.map((r) => h('tr', { class: r.clean ? '' : 'diff' }, [
        ...r.inputs.map((b) => h('td', { class: 'mono' }, String(b))),
        ...r.outputs.map((b) => h('td', { class: 'mono emph' }, String(b))),
        h('td', { class: 'mono' }, `${r.before.join('')} → ${r.after.join('')}`),
        h('td', { class: 'mono' }, String(r.head)),
        h('td', { class: 'note' }, { finished: `${r.steps} steps`, halted: `halts, ${r.steps} steps`, cycle: 'never halts', limit: 'no halt yet' }[r.status]),
        h('td', {}, r.clean ? '✓' : '✗'),
        h('td', {}, h('button', {
          class: 'ghost small',
          title: 'Load this row as the initial tape',
          onclick: () => { stopPlay(); ui.initial = r.before.slice(); ui.machine.reset(ui.initial, 0); setHeadAngle(0, false); save(); render(); },
        }, 'load')),
      ]))),
    ]),
    h('p', { class: 'hint' }, allClean
      ? 'Every row is clean: the program leaves no garbage.'
      : 'Rows marked ✗ never halt, leave a non-output cell changed, or leave the head away from cell 0.'),
  );
}

function loadExample(ex) {
  $('#tape-src').value = ex.source;
  $('#tape-inputs').value = ex.inputs.join(' ');
  $('#tape-outputs').value = ex.outputs.join(' ');
  ui.n = ex.n;
  $('#tape-n').value = String(ex.n);
  ui.initial = ex.initial ? ex.initial.slice() : new Array(ex.n).fill(0);
  if (!ex.initial) for (const c of ex.inputs) ui.initial[c] = 1;
  ui.machine = new TapeMachine([], ui.n, ui.initial, 0);
  buildRing();
  onSource();
}

// ---------------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------------

function init() {
  const sel = $('#tape-examples');
  sel.append(h('option', { value: '', text: 'choose…' }), ...TAPE_EXAMPLES.map((e, i) => h('option', { value: i, text: `${i + 1}. ${e.name}` })));
  sel.addEventListener('change', () => {
    if (sel.value === '') return;
    loadExample(TAPE_EXAMPLES[Number(sel.value)]);
    sel.value = '';
  });

  const saved = load();
  if (saved && typeof saved.src === 'string') {
    ui.n = Math.min(MAX_CELLS, Math.max(MIN_CELLS, Number(saved.n) || 4));
    ui.initial = Array.from({ length: ui.n }, (_, i) => (saved.initial?.[i] === 1 ? 1 : 0));
    $('#tape-src').value = saved.src;
    $('#tape-n').value = String(ui.n);
    if (typeof saved.inputs === 'string') $('#tape-inputs').value = saved.inputs;
    if (typeof saved.outputs === 'string') $('#tape-outputs').value = saved.outputs;
    if (saved.delay) $('#tape-delay').value = saved.delay;
    ui.machine = new TapeMachine([], ui.n, ui.initial, 0);
    buildRing();
    onSource();
  } else {
    loadExample(TAPE_EXAMPLES[2]);
  }

  $('#tape-src').addEventListener('input', onSource);
  $('#tape-n').addEventListener('change', (e) => setN(Number(e.target.value)));
  $('#tape-delay').addEventListener('change', save);
  $('#tape-inputs').addEventListener('input', () => { renderTruth(); save(); });
  $('#tape-outputs').addEventListener('input', () => { renderTruth(); save(); });

  $('#tape-step').addEventListener('click', () => { stopPlay(); forward(); });
  $('#tape-step-back').addEventListener('click', () => { stopPlay(); backward(); });
  $('#tape-run').addEventListener('click', () => {
    stopPlay();
    const m = ui.machine;
    m.runForward(500_000);
    setHeadAngle(m.p * (360 / ui.n), false);
    render();
    if (!m.done && !m.repeating) $('#tape-run-status').textContent = `still running after ${m.time} steps (press Run again to continue)`;
  });
  $('#tape-run-back').addEventListener('click', () => { stopPlay(); ui.machine.runBackward(); setHeadAngle(ui.machine.p * (360 / ui.n), false); render(); });
  $('#tape-reset').addEventListener('click', () => { stopPlay(); ui.machine.reset(ui.initial, 0); setHeadAngle(0, false); render(); });
  $('#tape-play').addEventListener('click', () => play('forward'));
  $('#tape-play-back').addEventListener('click', () => play('backward'));

  document.addEventListener('keydown', (e) => {
    if ($('#tab-tape').hidden || e.target.closest('textarea, input, select')) return;
    if (e.key === 'ArrowRight') { stopPlay(); forward(); } else if (e.key === 'ArrowLeft') { stopPlay(); backward(); }
  });
}

try {
  init();
} catch (e) {
  let bar = document.querySelector('#error-bar');
  if (!bar) {
    bar = h('div', { id: 'error-bar', class: 'error-bar', role: 'alert' });
    document.body.prepend(bar);
  }
  bar.textContent = `Tape machine failed to start: ${e.message}`;
  throw e;
}
