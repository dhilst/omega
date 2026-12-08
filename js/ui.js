// User interface: wires the pure engine to the page.

import {
  maskToString, cycleNotation, stateBits, registersOf, PATTERNS, booleanFunction, applyToState,
} from './algebra.js';
import { tryParse, ALIAS_DEFINITIONS, ALIAS_MASKS, instructionMask } from './parser.js';
import { Machine } from './interpreter.js';
import { normalizeWithSteps, normalizeMask } from './normalizer.js';
import {
  costModel, defaultWeights, shortestPrograms, optimize, OBJECTIVES, ALL_INSTRUCTION_NAMES,
  ELEMENTARY_NAMES, WILDCARD_NAMES, hasUniformCosts,
} from './optimizer.js';
import { checkEquivalence } from './equivalence.js';
import {
  h, renderStateDiagram, renderMaskBits, renderTwoLine, renderMapping, renderCancellation,
  renderCayley, renderLegend, elementNames,
} from './visualization.js';
import {
  loadLibrary, saveToLibrary, deleteFromLibrary, loadSession, saveSession,
  encodeFragment, decodeFragment, shareUrl,
} from './storage.js';
import { renderPaper } from './paper.js';

const $ = (sel) => document.querySelector(sel);

const EXAMPLES = [
  ['Toffoli gate (AND)', '# c ← c ⊕ (a ∧ b): the reversible AND\nAND'],
  ['Cancellation', '# 11!c meets itself and vanishes\n11!c * 01!c * 11!c'],
  ['Condition merging', '# four patterns merge into one wildcard\n00!c * 01!c * 10!c * 11!c'],
  ['AND * OR = XOR', '# composition adds Boolean functions\nAND * OR'],
  ['AND * OR * XOR = id', 'AND * OR * XOR'],
  ['OR by complement', '# 0111 = 1111 ⊕ 1000\nOR'],
  ['Wildcard tour', '0?!c 1?!c ?0!c ?1!c ??!c'],
  ['A longer program', '# mixed syntax\n?1!c * 00!c\nNAND  XNOR     // aliases are sugar\n1?!c × 11!c\n01!c · IMPLIES'],
  ['Syntax error', '00!c * 12!c'],
];

// --------------------------------------------------------------------------
// Code editor: a transparent textarea over a highlighted backdrop.
// --------------------------------------------------------------------------

const WORD = /[A-Za-z0-9_?!]+/y;

function tokenClasses(text) {
  const cls = new Array(text.length).fill('');
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '#' || (ch === '/' && text[i + 1] === '/')) {
      while (i < text.length && text[i] !== '\n') cls[i++] = 'tk-comment';
      continue;
    }
    if ('*·×∘⋅'.includes(ch)) { cls[i++] = 'tk-op'; continue; }
    WORD.lastIndex = i;
    const m = WORD.exec(text);
    if (m) {
      const w = m[0];
      let c = 'tk-bad';
      if (/^[01]{2}!c$/.test(w)) c = 'tk-elem';
      else if (/^[01?]{2}!c$/.test(w)) c = 'tk-wild';
      else if (ALIAS_DEFINITIONS[w.toUpperCase()]) c = 'tk-alias';
      else if (w.toLowerCase() === 'id') c = 'tk-alias';
      for (let k = 0; k < w.length; k++) cls[i + k] = c;
      i += w.length;
      continue;
    }
    i++;
  }
  return cls;
}

class CodeEditor {
  constructor(host, { onChange, label }) {
    this.onChange = onChange;
    this.gutter = h('div', { class: 'gutter', 'aria-hidden': 'true' });
    this.backdrop = h('pre', { class: 'backdrop', 'aria-hidden': 'true' });
    this.textarea = h('textarea', {
      spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off', wrap: 'off', 'aria-label': label,
    });
    this.marks = {};
    host.append(this.gutter, h('div', { class: 'editor-body' }, [this.backdrop, this.textarea]));
    this.textarea.addEventListener('input', () => { this.render(); this.onChange?.(this.value); });
    this.textarea.addEventListener('scroll', () => this.sync());
    this.textarea.addEventListener('keydown', (e) => {
      if (e.key === 'Tab' && !e.shiftKey) {
        e.preventDefault();
        document.execCommand?.('insertText', false, '  ');
      }
    });
  }

  get value() { return this.textarea.value; }

  set value(v) {
    this.textarea.value = v;
    this.render();
  }

  setMarks(marks) {
    this.marks = marks;
    this.render();
  }

  sync() {
    this.backdrop.scrollTop = this.textarea.scrollTop;
    this.backdrop.scrollLeft = this.textarea.scrollLeft;
    this.gutter.scrollTop = this.textarea.scrollTop;
  }

  render() {
    const text = this.value;
    const cls = tokenClasses(text);
    const mark = (r, name) => {
      if (!r) return;
      const end = Math.min(text.length, r.offset + Math.max(1, r.length));
      for (let k = r.offset; k < end; k++) cls[k] = `${cls[k]} ${name}`;
    };
    mark(this.marks.current, 'tk-current');
    mark(this.marks.error, 'tk-error');
    const frag = document.createDocumentFragment();
    let start = 0;
    for (let k = 1; k <= text.length; k++) {
      if (k === text.length || cls[k] !== cls[start] || text[k] === '\n' || text[start] === '\n') {
        const piece = text.slice(start, k);
        frag.append(cls[start] ? h('span', { class: cls[start].trim() }, piece) : document.createTextNode(piece));
        start = k;
      }
    }
    // An error at end of input still needs something to underline.
    if (this.marks.error && this.marks.error.offset >= text.length) frag.append(h('span', { class: 'tk-error' }, ' '));
    frag.append('\n ');
    this.backdrop.replaceChildren(frag);
    const lines = text.split('\n').length;
    const errLine = this.marks.error?.line;
    this.gutter.replaceChildren(...Array.from({ length: lines }, (_, i) => h('div', { class: i + 1 === errLine ? 'err' : '' }, String(i + 1))));
    this.sync();
  }
}

// --------------------------------------------------------------------------
// Application state.
// --------------------------------------------------------------------------

const app = {
  program: [],
  parseError: null,
  machine: new Machine([]),
  regs: { a: 0, b: 0, c: 0 },
  objective: 'instructions',
  weights: defaultWeights(),
  model: null,
  table: null,
  report: null,
  selected: null,
  cayleyMode: 'optimized',
  cayleyStep: null,
  twoLineBase: 'binary',
  playing: null,
};

let mainEditor; let pEditor; let qEditor;

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('show'), 2200);
}

const code = (text, cls = '') => h('code', { class: cls }, text);
const progText = (names) => (names.length ? names.join(' * ') : 'id');

// --------------------------------------------------------------------------
// Parsing and model updates.
// --------------------------------------------------------------------------

function onMainChange() {
  const r = tryParse(mainEditor.value);
  if (r.ok) {
    app.program = r.program;
    app.parseError = null;
  } else {
    app.parseError = r.error;
  }
  stopPlay();
  app.machine = new Machine(app.parseError ? [] : app.program, app.regs);
  app.selected = null;
  app.cayleyStep = null;
  refreshAll();
  persist();
}

function rebuildModel() {
  try {
    app.model = costModel(app.objective, app.weights);
  } catch (e) {
    toast(e.message);
    app.weights = defaultWeights();
    app.model = costModel(app.objective, app.weights);
  }
  app.table = shortestPrograms(app.model);
}

function refreshAll() {
  renderParseStatus();
  renderLab();
  renderNormal();
  renderOptimizer();
  renderCayleyView();
  renderEquivalence();
}

function renderParseStatus() {
  const st = $('#parse-status');
  if (app.parseError) {
    const e = app.parseError;
    st.className = 'status error';
    st.textContent = `Syntax error at line ${e.line}, column ${e.col}: ${e.reason}`;
  } else {
    const n = app.program.length;
    st.className = 'status ok';
    st.textContent = `${n} instruction${n === 1 ? '' : 's'} · normal form ${maskToString(normalizeMask(app.program))}`;
  }
  document.body.classList.toggle('has-error', Boolean(app.parseError));
}

// --------------------------------------------------------------------------
// Laboratory.
// --------------------------------------------------------------------------

function renderLab() {
  const m = app.machine;
  const regs = m.registers;
  for (const r of ['a', 'b', 'c']) {
    const el = document.querySelector(`.reg[data-reg="${r}"] .bit`);
    el.textContent = regs[r];
    el.classList.toggle('one', regs[r] === 1);
  }
  $('#pc').textContent = m.pc;
  $('#pc-len').textContent = m.program.length;
  $('#state-bits').textContent = `${stateBits(m.state)} (${m.state})`;
  $('#next-ins').textContent = m.current ? `${m.current.name}  ${maskToString(m.current.mask)}` : '— end —';
  const prefix = m.program.slice(0, m.pc).reduce((acc, ins) => acc ^ ins.mask, 0);
  $('#prefix-mask').textContent = maskToString(prefix);

  const disabled = Boolean(app.parseError);
  $('#btn-step').disabled = disabled || m.atEnd;
  $('#btn-run').disabled = disabled || m.atEnd;
  $('#btn-play').disabled = disabled || (m.atEnd && !app.playing);
  $('#btn-step-back').disabled = disabled || m.atStart;
  $('#btn-run-back').disabled = disabled || m.atStart;
  $('#btn-play').textContent = app.playing ? '❚❚ Pause' : '▷ Play';

  const cur = m.current;
  mainEditor.setMarks({
    current: cur && !app.parseError ? { offset: cur.offset, length: cur.length } : null,
    error: app.parseError ? { offset: app.parseError.offset, length: app.parseError.length, line: app.parseError.line } : null,
  });

  // Listing.
  const listing = $('#listing');
  listing.replaceChildren(...m.program.map((ins, i) => h('button', {
    class: `ins${i === m.pc ? ' current' : ''}${i < m.pc ? ' done' : ''} kind-${ins.kind}`,
    title: `${ins.name} = ${maskToString(ins.mask)} = ${cycleNotation(ins.mask)} (line ${ins.line}, column ${ins.col})`,
    onclick: () => seek(i),
  }, [h('span', { class: 'idx', text: i }), ins.text])));
  if (m.atEnd && m.program.length) listing.append(h('span', { class: 'ins end current', text: 'end' }));
  if (!m.program.length) listing.append(h('span', { class: 'muted', text: app.parseError ? 'fix the syntax error to run' : 'empty program = id' }));

  // States.
  const mask = cur ? cur.mask : 0;
  let caption;
  if (cur) {
    const fires = applyToState(cur.mask, m.state) !== m.state;
    caption = `Next: ${cur.name} = ${cycleNotation(cur.mask)}. On state ${stateBits(m.state)} it ${fires ? 'flips c' : 'does nothing'}.`;
  } else if (m.program.length) {
    const prev = m.previous;
    caption = `End of program. Stepping back applies the inverse of ${prev.name}, which is ${prev.name} itself.`;
  } else {
    caption = 'Empty program.';
  }
  renderStateDiagram($('#lab-states'), { mask, state: m.state });
  $('#states-caption').textContent = caption;

  // Trace.
  const trace = $('#trace');
  trace.replaceChildren(...m.trace.map((t) => h('li', { class: `${t.direction}${t.flipped ? ' flipped' : ''}` }, [
    h('span', { class: 'dir', text: t.direction === 'forward' ? '→' : '←' }),
    h('span', { class: 'mono', text: `#${t.index} ${t.direction === 'forward' ? t.instruction.name : `${t.instruction.name}⁻¹`}` }),
    h('span', { class: 'mono', text: `${stateBits(t.before)} ↦ ${stateBits(t.after)}` }),
    h('span', { class: 'note', text: t.flipped ? 'c flipped' : 'no swap' }),
  ])));
  if (!m.trace.length) trace.append(h('li', { class: 'muted', text: 'No steps yet.' }));
  trace.scrollTop = trace.scrollHeight;
}

/** Move the program counter to i by stepping (forward or backward). */
function seek(i) {
  const m = app.machine;
  while (m.pc < i && m.stepForward());
  while (m.pc > i && m.stepBackward());
  renderLab();
}

function setRegister(r) {
  stopPlay();
  const regs = { ...app.machine.registers };
  regs[r] ^= 1;
  app.regs = regs;
  app.machine = new Machine(app.machine.program, regs);
  renderLab();
  persist();
}

function stopPlay() {
  if (app.playing) clearInterval(app.playing);
  app.playing = null;
}

function togglePlay() {
  if (app.playing) { stopPlay(); renderLab(); return; }
  if (app.machine.atEnd) return;
  app.playing = setInterval(() => {
    if (!app.machine.stepForward()) stopPlay();
    if (app.machine.atEnd) stopPlay();
    renderLab();
  }, 650);
  renderLab();
}

// --------------------------------------------------------------------------
// Normal form.
// --------------------------------------------------------------------------

function renderNormal() {
  const prog = app.parseError ? [] : app.program;
  const steps = normalizeWithSteps(prog);
  $('#nf-original').textContent = app.parseError ? '(syntax error)' : progText(prog.map((i) => i.text));
  $('#nf-expanded').textContent = progText(steps.expanded.map((t) => t.name));
  $('#nf-canonical').textContent = steps.canonicalText;
  renderMaskBits($('#nf-mask'), steps.mask);
  $('#nf-cycles-bin').textContent = cycleNotation(steps.mask, 'binary');
  $('#nf-cycles-dec').textContent = cycleNotation(steps.mask, 'decimal');
  const f = booleanFunction(steps.mask);
  const names = elementNames(steps.mask);
  $('#nf-function').replaceChildren(
    h('span', { class: 'mono', text: `c ← c ⊕ f(a,b),  ${PATTERNS.map((p, i) => `f(${p})=${f[i]}`).join('  ')}` }),
    names.length ? h('span', { class: 'tag', text: names.join(' = ') }) : null,
  );
  renderCancellation($('#nf-cancel'), steps);
  renderTwoLine($('#nf-twoline'), steps.mask, app.twoLineBase);
  renderStateDiagram($('#nf-states'), { mask: steps.mask });
  renderMapping($('#nf-mapping'), steps.mask);
}

// --------------------------------------------------------------------------
// Optimizer.
// --------------------------------------------------------------------------

function renderWeights() {
  const weighted = app.objective === 'weighted';
  const notes = {
    transpositions: 'Only the four elementary transpositions are native, each costing 1. The optimum is the canonical normal form. Wildcards and aliases are expanded.',
    instructions: 'Elementary and wildcard instructions are native, each costing 1. Aliases are syntactic sugar and expand to their definitions. Breadth-first search is exact.',
    weighted: 'Set the cost of each instruction. Tick “native” to let an alias or wildcard be executed as one instruction. Elementary transpositions are always native, so every element stays reachable. Dijkstra’s algorithm is exact for nonnegative costs.',
  };
  $('#objective-note').textContent = notes[app.objective];
  const fixed = costModel(app.objective, app.weights);
  const rows = ALL_INSTRUCTION_NAMES.map((n) => {
    const elementary = ELEMENTARY_NAMES.includes(n);
    const native = fixed.native.has(n);
    const kind = elementary ? 'elementary' : WILDCARD_NAMES.includes(n) ? 'wildcard' : 'alias';
    const cost = h('input', {
      type: 'number', min: '0', step: '0.25', value: native ? fixed.costOf(n) : (app.weights[n] ?? ''),
      disabled: !weighted || !native, 'aria-label': `cost of ${n}`, placeholder: '—',
    });
    cost.addEventListener('change', () => {
      const v = Number(cost.value);
      if (!(v >= 0) || cost.value === '') { toast('Costs must be nonnegative numbers.'); cost.value = app.weights[n] ?? 1; return; }
      app.weights[n] = v;
      onModelChange();
    });
    const box = h('input', { type: 'checkbox', checked: native, disabled: !weighted || elementary, 'aria-label': `${n} native` });
    box.addEventListener('change', () => {
      app.weights[n] = box.checked ? (defaultWeights()[n] ?? 1) : null;
      onModelChange();
    });
    return h('tr', { class: `kind-${kind}${native ? '' : ' off'}` }, [
      h('td', { class: 'mono', text: n }),
      h('td', { class: 'mono muted', text: maskToString(instructionMask(n)) }),
      h('td', { text: kind }),
      h('td', {}, box),
      h('td', {}, cost),
    ]);
  });
  $('#weights').replaceChildren(h('table', { class: 'weights-table' }, [
    h('thead', {}, h('tr', {}, ['instruction', 'mask', 'kind', 'native', 'cost'].map((t) => h('th', { text: t })))),
    h('tbody', {}, rows),
  ]));
}

function onModelChange() {
  rebuildModel();
  renderWeights();
  renderOptimizer();
  renderCayleyView();
  persist();
}

function fmt(x) {
  return Number.isInteger(x) ? String(x) : x.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}

function renderOptimizer() {
  const out = $('#opt-report');
  $('#opt-use-canonical').disabled = Boolean(app.parseError);
  $('#opt-use-optimized').disabled = Boolean(app.parseError);
  if (app.parseError) {
    app.report = null;
    out.replaceChildren(h('p', { class: 'status error', text: 'Fix the syntax error in the laboratory first.' }));
    return;
  }
  const r = optimize(app.program, app.model, app.table);
  app.report = r;
  const objectiveLabel = OBJECTIVES[app.objective];
  const metricRow = (label, key) => h('tr', {}, [
    h('th', { text: label }),
    h('td', { text: fmt(r.original.metrics[key]) }),
    h('td', { text: fmt(r.canonical.metrics[key]) }),
    h('td', { class: 'emph', text: fmt(r.optimized.metrics[key]) }),
  ]);
  const passNames = ['', 'Cancellation', 'Condition merging', 'Algebraic rewriting', 'Exact minimization'];
  const passResults = [null, r.passes.cancellation, r.passes.merging, r.passes.rewriting, r.passes.exact];
  const passes = [1, 2, 3, 4].map((k) => h('li', {}, [
    h('div', { class: 'pass-head' }, [h('span', { class: 'pass-num', text: `Pass ${k}` }), ` ${passNames[k]}`]),
    code(progText(passResults[k])),
    h('ul', { class: 'identities' }, r.identities.filter((i) => i.pass === k).map((i) => h('li', {}, [h('span', { class: 'rule', text: i.rule }), ' ', code(i.text)]))),
  ]));
  const proofRows = r.proof.exhaustive.rows.map((row) => h('span', { class: `proof-cell${row.agree ? ' ok' : ' bad'}`, title: `${stateBits(row.input)} ↦ ${stateBits(row.left)} / ${stateBits(row.right)}` }, `${stateBits(row.input)}↦${stateBits(row.left)}`));
  const reduction = r.reduction;
  out.replaceChildren(
    h('dl', { class: 'facts' }, [
      h('dt', { text: 'Objective' }), h('dd', { text: objectiveLabel }),
      h('dt', { text: 'Original program' }), h('dd', {}, [code(r.original.text)]),
      h('dt', { text: 'As native instructions' }), h('dd', {}, [code(progText(r.original.lowered))]),
      h('dt', { text: 'Canonical normal form' }), h('dd', {}, [code(r.canonical.text), ' ', h('span', { class: 'muted', text: `mask ${r.maskString}` })]),
      h('dt', { text: 'Optimized program' }), h('dd', {}, [code(r.optimized.text, 'emph big')]),
    ]),
    h('table', { class: 'metrics' }, [
      h('thead', {}, h('tr', {}, ['', 'original', 'canonical', 'optimized'].map((t) => h('th', { text: t })))),
      h('tbody', {}, [
        metricRow('executable instructions', 'instructions'),
        metricRow('elementary transpositions', 'transpositions'),
        metricRow('weighted cost', 'cost'),
      ]),
    ]),
    h('p', { class: 'reduction' }, [
      h('span', { class: 'big-num', text: `${fmt(Math.round(reduction * 10) / 10)}%` }),
      ` reduction in ${app.objective === 'weighted' ? 'weighted cost' : app.objective === 'transpositions' ? 'elementary transpositions' : 'executable instructions'}`,
    ]),
    h('h3', { text: 'Passes and applied identities' }),
    h('ol', { class: 'passes' }, passes),
    h('p', { class: r.greedyOptimal ? 'muted' : 'note-warn' }, r.greedyOptimal
      ? 'The greedy passes 1–3 already reached the optimum.'
      : `The greedy passes stopped at ${progText(r.passes.rewriting)}; exact search found a cheaper program.`),
    h('h3', { text: 'Proof of semantic equivalence' }),
    h('p', {}, [
      'Algebraic: ', code(`normalize(original) = ${r.maskString} = normalize(optimized)`), r.proof.maskEqual ? ' ✓' : ' ✗',
    ]),
    h('p', {}, ['Exhaustive: both programs agree on all eight states ', r.proof.exhaustive.agree ? '✓' : '✗']),
    h('div', { class: 'proof-grid' }, proofRows),
    h('h3', { text: 'Optimality' }),
    h('p', {}, [h('span', { class: 'tag ok', text: 'guaranteed' }), ' ', r.optimalityNote]),
    h('p', { class: 'caveat', text: 'Optimality is relative to this abstract cost model. It does not guarantee a wall-clock speed-up.' }),
  );
}

// --------------------------------------------------------------------------
// Cayley graph.
// --------------------------------------------------------------------------

function walkOf(masksWithNames) {
  const path = [];
  let v = 0;
  for (const { name, mask } of masksWithNames) {
    path.push({ from: v, to: v ^ mask, name });
    v ^= mask;
  }
  return path;
}

function renderCayleyView() {
  const prog = app.parseError ? [] : app.program;
  const target = normalizeMask(prog);
  const dest = app.selected ?? target;
  let path;
  if (app.cayleyMode === 'program') {
    path = walkOf(prog.map((i) => ({ name: i.name, mask: i.mask })));
  } else {
    path = walkOf(app.table[dest].names.map((n) => ({ name: n, mask: instructionMask(n) })));
  }
  const slider = $('#cayley-step');
  slider.max = path.length;
  if (app.cayleyStep === null || app.cayleyStep > path.length) app.cayleyStep = path.length;
  slider.value = app.cayleyStep;
  $('#cayley-step-out').textContent = `${app.cayleyStep}/${path.length}`;
  const current = app.cayleyStep === 0 ? 0 : path[app.cayleyStep - 1].to;
  renderCayley($('#cayley'), {
    instructions: app.model.instructions,
    path,
    upTo: app.cayleyStep,
    current,
    target: app.cayleyMode === 'program' ? target : dest,
    selected: app.selected,
    onSelect: (m) => {
      app.selected = app.selected === m ? null : m;
      app.cayleyStep = null;
      if (app.selected !== null && app.cayleyMode !== 'optimized') {
        app.cayleyMode = 'optimized';
        document.querySelector('input[name="cayley-mode"][value="optimized"]').checked = true;
      }
      renderCayleyView();
    },
  });
  renderLegend($('#cayley-legend'), app.model.instructions);

  // Inspection panel.
  const show = app.cayleyStep > 0 ? path[app.cayleyStep - 1] : null;
  const focus = app.selected ?? current;
  const e = app.table[focus];
  const names = elementNames(focus);
  $('#cayley-info').replaceChildren(
    h('dl', { class: 'facts' }, [
      h('dt', { text: 'Path' }), h('dd', { text: app.cayleyMode === 'program' ? 'walk of the program, one edge per instruction' : `shortest path from id to ${maskToString(dest)}${app.selected !== null ? ' (selected)' : ' (program)'}` }),
      h('dt', { text: 'Step' }), h('dd', {}, show
        ? [code(`${maskToString(show.from)} ⊕ ${maskToString(instructionMask(show.name))} = ${maskToString(show.to)}`), ' via ', code(show.name)]
        : [code('start at id = 0000')]),
      h('dt', { text: 'Vertex' }), h('dd', {}, [code(maskToString(focus), 'emph'), names.length ? h('span', { class: 'tag', text: names.join(' = ') }) : null]),
      h('dt', { text: 'Cycles' }), h('dd', {}, [code(cycleNotation(focus)), ' ', code(cycleNotation(focus, 'decimal'), 'muted')]),
      h('dt', { text: 'Optimal program' }), h('dd', {}, [code(progText(e.names)), h('span', { class: 'muted', text: ` cost ${fmt(e.cost)}, ${e.length} instr.` })]),
    ]),
    app.selected !== null ? h('button', { class: 'ghost small', onclick: () => { app.selected = null; app.cayleyStep = null; renderCayleyView(); } }, 'Clear selection') : null,
  );

  $('#cayley-table-note').textContent = `${hasUniformCosts(app.model) ? 'Breadth-first search' : 'Dijkstra'} under “${OBJECTIVES[app.objective]}”, precomputed for all sixteen elements.`;
  $('#cayley-table').replaceChildren(h('table', { class: 'mapping optimal-table' }, [
    h('thead', {}, h('tr', {}, ['mask', 'name', 'optimal program', 'cost'].map((t) => h('th', { text: t })))),
    h('tbody', {}, app.table.map((row) => h('tr', {
      class: `${row.mask === target ? 'hl' : ''}${row.mask === app.selected ? ' sel' : ''}`,
      onclick: () => { app.selected = row.mask; app.cayleyStep = null; app.cayleyMode = 'optimized'; document.querySelector('input[name="cayley-mode"][value="optimized"]').checked = true; renderCayleyView(); },
    }, [
      h('td', { class: 'mono', text: maskToString(row.mask) }),
      h('td', { text: elementNames(row.mask).join(' = ') }),
      h('td', { class: 'mono', text: progText(row.names) }),
      h('td', { text: fmt(row.cost) }),
    ]))),
  ]));
}

// --------------------------------------------------------------------------
// Equivalence.
// --------------------------------------------------------------------------

function renderEquivalence() {
  const rp = tryParse(pEditor.value);
  const rq = tryParse(qEditor.value);
  const status = (el, r, ed) => {
    el.className = `status ${r.ok ? 'ok' : 'error'}`;
    el.textContent = r.ok
      ? `${r.program.length} instruction${r.program.length === 1 ? '' : 's'} · mask ${maskToString(normalizeMask(r.program))}`
      : `Syntax error at line ${r.error.line}, column ${r.error.col}: ${r.error.reason}`;
    ed.setMarks({ error: r.ok ? null : { offset: r.error.offset, length: r.error.length, line: r.error.line } });
  };
  status($('#status-p'), rp, pEditor);
  status($('#status-q'), rq, qEditor);
  const out = $('#eq-result');
  if (!rp.ok || !rq.ok) {
    out.replaceChildren(h('p', { class: 'status error', text: 'Both programs must parse.' }));
    return;
  }
  const r = checkEquivalence(rp.program, rq.program);
  const rows = r.rows.map((row) => h('tr', { class: row.agree ? '' : 'diff' }, [
    h('td', { class: 'mono', text: stateBits(row.input) }),
    h('td', { class: 'mono', text: stateBits(row.p) }),
    h('td', { class: 'mono', text: stateBits(row.q) }),
    h('td', { text: row.agree ? '✓' : '✗' }),
  ]));
  const cancelHost = h('div');
  renderCancellation(cancelHost, r.productSteps);
  const ce = r.counterexample;
  out.replaceChildren(
    h('div', { class: `verdict ${r.equivalent ? 'yes' : 'no'}` }, r.equivalent ? 'P ≡ Q — equivalent' : 'P ≢ Q — not equivalent'),
    h('div', { class: 'grid two' }, [
      h('div', {}, [
        h('h3', { text: 'Algebraic proof' }),
        h('p', {}, [code(r.explanation)]),
        h('p', { class: 'muted', text: 'Q⁻¹ is Q reversed with every instruction inverted; each is its own inverse. Cancellation in P * Q⁻¹:' }),
        cancelHost,
        ce ? h('p', { class: 'counterexample' }, [
          'Counterexample: on input ', code(stateBits(ce.input), 'emph'), ' P gives ', code(stateBits(ce.p)), ' but Q gives ', code(stateBits(ce.q)),
          `. They differ on the pattern ab = ${PATTERNS[ce.input >> 1]}, where ${maskToString(r.productMask)} has a 1.`,
        ]) : h('p', {}, ['Every transposition cancels, so ', code('P * Q⁻¹ = id'), ' and ', code('P = Q'), '.']),
      ]),
      h('div', {}, [
        h('h3', { text: 'Exhaustive verification over all eight states' }),
        h('table', { class: 'mapping' }, [
          h('thead', {}, h('tr', {}, ['input', 'P', 'Q', ''].map((t) => h('th', { text: t })))),
          h('tbody', {}, rows),
        ]),
      ]),
    ]),
  );
}

// --------------------------------------------------------------------------
// Library, sharing, persistence.
// --------------------------------------------------------------------------

function regString() {
  const { a, b, c } = app.machine.registers;
  return `${a}${b}${c}`;
}

function fragmentFor() {
  const frag = encodeFragment({ p: mainEditor.value, r: regString() });
  const eq = `&eqp=${encodeURIComponent(pEditor.value)}&eqq=${encodeURIComponent(qEditor.value)}`;
  return frag + eq;
}

let persistTimer;
function persist() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    saveSession({
      main: mainEditor.value, p: pEditor.value, q: qEditor.value, regs: app.regs,
      objective: app.objective, weights: app.weights,
    });
    const frag = fragmentFor();
    history.replaceState(null, '', frag);
    $('#share-url').value = shareUrl(frag);
  }, 250);
}

function renderLibrary() {
  const lib = loadLibrary();
  const list = $('#lib-list');
  if (!lib.length) {
    list.replaceChildren(h('li', { class: 'muted', text: 'Nothing saved yet.' }));
    return;
  }
  list.replaceChildren(...lib.map((e) => h('li', {}, [
    h('div', { class: 'lib-head' }, [h('strong', { text: e.name }), h('span', { class: 'muted', text: new Date(e.saved).toLocaleString() })]),
    h('pre', { class: 'lib-src', text: e.source }),
    h('div', { class: 'toolbar' }, [
      h('button', { class: 'small', onclick: () => { loadMain(e.source); selectTab('lab'); toast(`Loaded “${e.name}”.`); } }, 'Load'),
      h('button', { class: 'small ghost', onclick: () => { deleteFromLibrary(e.name); renderLibrary(); } }, 'Delete'),
    ]),
  ])));
}

function loadMain(source) {
  mainEditor.value = source;
  onMainChange();
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('Link copied.');
  } catch {
    toast('Copy failed; select the link and copy it manually.');
  }
}

// --------------------------------------------------------------------------
// Tabs and wiring.
// --------------------------------------------------------------------------

function selectTab(name) {
  for (const b of document.querySelectorAll('[role="tab"]')) b.setAttribute('aria-selected', String(b.dataset.tab === name));
  for (const p of document.querySelectorAll('[role="tabpanel"]')) p.hidden = p.dataset.panel !== name;
  if (name === 'library') renderLibrary();
  sessionStorage.setItem('rbm.tab', name);
}

function init() {
  // The paper depends only on the engine: render it first so nothing else can blank it.
  renderPaper(document.querySelector('#paper'));

  mainEditor = new CodeEditor($('#editor-main'), { onChange: onMainChange, label: 'Program source' });
  pEditor = new CodeEditor($('#editor-p'), { onChange: () => { renderEquivalence(); persist(); }, label: 'Program P' });
  qEditor = new CodeEditor($('#editor-q'), { onChange: () => { renderEquivalence(); persist(); }, label: 'Program Q' });

  const sel = $('#examples');
  sel.append(h('option', { value: '', text: 'choose…' }), ...EXAMPLES.map(([name], i) => h('option', { value: i, text: name })));
  sel.addEventListener('change', () => {
    if (sel.value === '') return;
    loadMain(EXAMPLES[Number(sel.value)][1]);
    sel.value = '';
  });

  // Restore: URL fragment first, then the saved session, then a default.
  const fromHash = decodeFragment(location.hash);
  const extra = new URLSearchParams(location.hash.replace(/^#/, '').split('&').filter((s) => s.startsWith('eq')).join('&'));
  const session = loadSession() ?? {};
  if (session.objective && OBJECTIVES[session.objective]) app.objective = session.objective;
  if (session.weights && typeof session.weights === 'object') app.weights = { ...defaultWeights(), ...session.weights };
  $('#objective').value = app.objective;
  rebuildModel();

  const regStr = fromHash.r ?? (session.regs ? `${session.regs.a}${session.regs.b}${session.regs.c}` : '000');
  app.regs = registersOf(parseInt(/^[01]{3}$/.test(regStr) ? regStr : '000', 2));
  pEditor.value = extra.get('eqp') ?? session.p ?? 'OR';
  qEditor.value = extra.get('eqq') ?? session.q ?? '??!c * 00!c';
  mainEditor.value = fromHash.p ?? session.main ?? EXAMPLES[7][1];
  renderWeights();
  onMainChange();

  // Tabs.
  for (const b of document.querySelectorAll('[role="tab"]')) b.addEventListener('click', () => selectTab(b.dataset.tab));
  selectTab(sessionStorage.getItem('rbm.tab') ?? 'paper');

  // Registers.
  for (const r of ['a', 'b', 'c']) document.querySelector(`.reg[data-reg="${r}"] .bit`).addEventListener('click', () => setRegister(r));

  // Machine controls.
  $('#btn-step').addEventListener('click', () => { app.machine.stepForward(); renderLab(); });
  $('#btn-step-back').addEventListener('click', () => { stopPlay(); app.machine.stepBackward(); renderLab(); });
  $('#btn-run').addEventListener('click', () => { stopPlay(); app.machine.runForward(); renderLab(); });
  $('#btn-run-back').addEventListener('click', () => { stopPlay(); app.machine.runBackward(); renderLab(); });
  $('#btn-reset').addEventListener('click', () => { stopPlay(); app.machine.reset(app.regs); renderLab(); });
  $('#btn-play').addEventListener('click', togglePlay);
  $('#btn-as-output').addEventListener('click', () => {
    stopPlay();
    app.machine.loadAsOutput();
    renderLab();
    toast('Registers are now the output. Step or run backward to find the input.');
  });
  document.addEventListener('keydown', (e) => {
    if ($('#tab-lab').hidden || e.target.closest('textarea, input, select')) return;
    if (e.key === 'ArrowRight') { app.machine.stepForward(); renderLab(); }
    else if (e.key === 'ArrowLeft') { app.machine.stepBackward(); renderLab(); }
    else if (e.key === 'r' || e.key === 'R') { app.machine.reset(app.regs); renderLab(); }
  });

  // Normal form.
  $('#nf-replace').addEventListener('click', () => {
    if (app.parseError) return;
    loadMain(normalizeWithSteps(app.program).canonicalText);
    toast('Program replaced by its canonical normal form.');
  });
  for (const r of document.querySelectorAll('input[name="tl-base"]')) {
    r.addEventListener('change', () => { app.twoLineBase = r.value; renderNormal(); });
  }

  // Optimizer.
  $('#objective').addEventListener('change', (e) => { app.objective = e.target.value; onModelChange(); });
  $('#weights-reset').addEventListener('click', () => { app.weights = defaultWeights(); onModelChange(); });
  $('#opt-use-canonical').addEventListener('click', () => {
    if (!app.report) return;
    loadMain(app.report.canonical.text);
    toast('Program replaced by its canonical normal form.');
  });
  $('#opt-use-optimized').addEventListener('click', () => {
    if (!app.report) return;
    loadMain(app.report.optimized.text);
    toast('Program replaced by its optimized form.');
  });

  // Cayley.
  for (const r of document.querySelectorAll('input[name="cayley-mode"]')) {
    r.addEventListener('change', () => { app.cayleyMode = r.value; app.cayleyStep = null; if (r.value === 'program') app.selected = null; renderCayleyView(); });
  }
  $('#cayley-step').addEventListener('input', (e) => { app.cayleyStep = Number(e.target.value); renderCayleyView(); });
  $('#cayley-prev').addEventListener('click', () => { app.cayleyStep = Math.max(0, app.cayleyStep - 1); renderCayleyView(); });
  $('#cayley-next').addEventListener('click', () => { app.cayleyStep = Math.min(Number($('#cayley-step').max), app.cayleyStep + 1); renderCayleyView(); });

  // Equivalence.
  $('#eq-from-main').addEventListener('click', () => { pEditor.value = mainEditor.value; renderEquivalence(); persist(); });
  $('#eq-swap').addEventListener('click', () => {
    const t = pEditor.value; pEditor.value = qEditor.value; qEditor.value = t; renderEquivalence(); persist();
  });

  // Library and sharing.
  $('#lib-save').addEventListener('click', () => {
    const name = $('#lib-name').value.trim() || `program ${new Date().toLocaleString()}`;
    if (saveToLibrary(name, mainEditor.value)) toast(`Saved “${name}”.`);
    else toast('Could not save: localStorage is unavailable.');
    $('#lib-name').value = '';
    renderLibrary();
  });
  $('#share-copy').addEventListener('click', () => copyText($('#share-url').value));
  $('#btn-share').addEventListener('click', () => copyText(shareUrl(fragmentFor())));
  $('#share-url').value = shareUrl(fragmentFor());

  window.addEventListener('hashchange', () => {
    const f = decodeFragment(location.hash);
    if (f.p !== undefined && f.p !== mainEditor.value) loadMain(f.p);
  });
}

// Never fail silently: show any startup or runtime error on the page.
function reportError(message) {
  let bar = document.querySelector('#error-bar');
  if (!bar) {
    bar = h('div', { id: 'error-bar', class: 'error-bar', role: 'alert' });
    document.body.prepend(bar);
  }
  bar.textContent = `Something went wrong: ${message}. If the site was just updated, a hard refresh (Ctrl+Shift+R) loads the matching files.`;
}
window.addEventListener('error', (e) => reportError(e.message));
window.addEventListener('unhandledrejection', (e) => reportError(String(e.reason?.message ?? e.reason)));

try {
  init();
} catch (e) {
  reportError(e.message);
  throw e;
}
