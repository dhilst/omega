// Parser for the Reversible Boolean Machine language. Pure: no DOM.
//
//   program     ::= ε | term ( '*'? term )*
//   term        ::= instruction | alias | 'id'
//   instruction ::= [01?] [01?] '!' 'c'
//   alias       ::= AND | OR | XOR | NAND | NOR | XNOR | IMPLIES | NOT | NOTA | NOTB | TRUE | FALSE
//
// Juxtaposition (whitespace or newline) and the signs  *  ·  ×  ∘  all denote
// the group product. Comments start with '#' or '//' and run to end of line.
// Keywords are case-insensitive.

import { PATTERNS, patternBit, product } from './algebra.js';

export class ParseError extends Error {
  constructor(message, line, col, offset, length = 1) {
    super(`${message} (line ${line}, column ${col})`);
    this.name = 'ParseError';
    this.reason = message;
    this.line = line;
    this.col = col;
    this.offset = offset;
    this.length = length;
  }
}

/** Mask of a two-symbol pattern over {0, 1, ?}. */
export function patternMask(pattern) {
  if (!/^[01?]{2}$/.test(pattern)) throw new RangeError(`bad pattern ${pattern}`);
  let m = 0;
  for (let p = 0; p < 4; p++) {
    const a = String(p >> 1);
    const b = String(p & 1);
    if ((pattern[0] === '?' || pattern[0] === a) && (pattern[1] === '?' || pattern[1] === b)) {
      m |= patternBit(p);
    }
  }
  return m;
}

/** Elementary pattern indices matched by a wildcard pattern, in canonical order. */
export function patternExpansion(pattern) {
  const m = patternMask(pattern);
  return [0, 1, 2, 3].filter((p) => m & patternBit(p));
}

export const WILDCARD_PATTERNS = Object.freeze(['0?', '1?', '?0', '?1', '??']);

/**
 * Boolean aliases as products of executable instructions, exactly as defined
 * in the language reference. They are syntactic sugar.
 */
export const ALIAS_DEFINITIONS = Object.freeze({
  AND: ['11!c'],
  OR: ['01!c', '10!c', '11!c'],
  XOR: ['01!c', '10!c'],
  NAND: ['00!c', '01!c', '10!c'],
  NOR: ['00!c'],
  XNOR: ['00!c', '11!c'],
  IMPLIES: ['00!c', '01!c', '11!c'],
  NOT: ['??!c'],
  NOTA: ['0?!c'],
  NOTB: ['?0!c'],
  TRUE: ['??!c'],
  FALSE: [],
});

export const ALIAS_NAMES = Object.freeze(Object.keys(ALIAS_DEFINITIONS));

export function instructionMask(name) {
  const m = /^([01?]{2})!c$/.exec(name);
  if (m) return patternMask(m[1]);
  const def = ALIAS_DEFINITIONS[name];
  if (def) return product(def.map(instructionMask));
  if (name === 'id') return 0;
  throw new RangeError(`unknown instruction ${name}`);
}

export const ALIAS_MASKS = Object.freeze(
  Object.fromEntries(ALIAS_NAMES.map((n) => [n, instructionMask(n)])),
);

const MUL_SIGNS = new Set(['*', '·', '×', '∘', '⋅']);
const WORD_CHAR = /[A-Za-z0-9_?!]/;

/**
 * Build an instruction object.
 *  kind      'elementary' | 'wildcard' | 'alias' | 'identity'
 *  name      canonical spelling ('10!c', '?1!c', 'OR', 'id')
 *  mask      4-bit group element
 *  expansion elementary pattern indices, in order of definition
 */
export function makeInstruction(name, loc = {}) {
  let kind;
  let expansion;
  const m = /^([01?]{2})!c$/.exec(name);
  if (m) {
    kind = m[1].includes('?') ? 'wildcard' : 'elementary';
    expansion = patternExpansion(m[1]);
  } else if (name === 'id') {
    kind = 'identity';
    expansion = [];
  } else if (ALIAS_DEFINITIONS[name]) {
    kind = 'alias';
    expansion = ALIAS_DEFINITIONS[name].flatMap((d) => makeInstruction(d).expansion);
  } else {
    throw new RangeError(`unknown instruction ${name}`);
  }
  return {
    kind,
    name,
    mask: instructionMask(name),
    expansion,
    text: loc.text ?? name,
    line: loc.line ?? 0,
    col: loc.col ?? 0,
    offset: loc.offset ?? 0,
    length: loc.length ?? name.length,
  };
}

function classifyWord(word, line, col, offset) {
  const loc = { text: word, line, col, offset, length: word.length };
  if (/^[01?]{2}!c$/.test(word)) return makeInstruction(word, loc);
  const upper = word.toUpperCase();
  if (upper === 'ID') return makeInstruction('id', loc);
  if (ALIAS_DEFINITIONS[upper]) return makeInstruction(upper, loc);

  const err = (msg) => new ParseError(msg, line, col, offset, word.length);
  const bang = word.indexOf('!');
  if (bang >= 0) {
    const pat = word.slice(0, bang);
    const target = word.slice(bang + 1);
    if (/[^01?]/.test(pat)) {
      const bad = [...pat].findIndex((ch) => !/[01?]/.test(ch));
      throw new ParseError(
        `invalid pattern symbol '${pat[bad]}': patterns use only 0, 1 and ?`,
        line, col + bad, offset + bad, 1,
      );
    }
    if (pat.length !== 2) {
      throw err(`pattern '${pat}' must have exactly two symbols (one for a, one for b)`);
    }
    if (target === 'a' || target === 'b') {
      throw err(`register ${target} is immutable; only c may be the target`);
    }
    if (target === '') throw err(`missing target register after '!' (expected '${pat}!c')`);
    throw err(`unknown target register '${target}'; only c may be the target`);
  }
  if (/^[01?]+$/.test(word)) {
    throw err(`incomplete instruction '${word}': expected the form '${word.slice(0, 2).padEnd(2, '?')}!c'`);
  }
  throw err(`unknown identifier '${word}'`);
}

/** Parse source text into a list of instructions; throws ParseError. */
export function parse(source) {
  const instructions = [];
  let i = 0;
  let line = 1;
  let col = 1;
  let pendingMul = null; // location of a '*' still waiting for its right operand

  const advance = (n = 1) => {
    for (let k = 0; k < n; k++) {
      if (source[i] === '\n') {
        line++;
        col = 1;
      } else {
        col++;
      }
      i++;
    }
  };

  while (i < source.length) {
    const ch = source[i];
    if (ch === '\n' || ch === ' ' || ch === '\t' || ch === '\r') {
      advance();
      continue;
    }
    if (ch === '#' || (ch === '/' && source[i + 1] === '/')) {
      while (i < source.length && source[i] !== '\n') advance();
      continue;
    }
    if (MUL_SIGNS.has(ch)) {
      if (instructions.length === 0) {
        throw new ParseError(`'${ch}' needs an instruction on its left`, line, col, i);
      }
      if (pendingMul) {
        throw new ParseError(`'${ch}' follows another product sign; an instruction is missing`, line, col, i);
      }
      pendingMul = { line, col, offset: i, ch };
      advance();
      continue;
    }
    if (WORD_CHAR.test(ch)) {
      const start = i;
      const sl = line;
      const sc = col;
      while (i < source.length && WORD_CHAR.test(source[i])) advance();
      const word = source.slice(start, i);
      instructions.push(classifyWord(word, sl, sc, start));
      pendingMul = null;
      continue;
    }
    throw new ParseError(`unexpected character '${ch}'`, line, col, i);
  }
  if (pendingMul) {
    throw new ParseError(
      `'${pendingMul.ch}' needs an instruction on its right`,
      pendingMul.line, pendingMul.col, pendingMul.offset,
    );
  }
  return instructions;
}

/** Non-throwing variant. */
export function tryParse(source) {
  try {
    return { ok: true, program: parse(source), error: null };
  } catch (e) {
    if (e instanceof ParseError) return { ok: false, program: null, error: e };
    throw e;
  }
}

/** Instructions from names, without source locations. */
export function programFromNames(names) {
  return names.map((n) => makeInstruction(n));
}

/** Render a program back to source. */
export function programToText(program) {
  if (program.length === 0) return 'id';
  return program.map((ins) => ins.name).join(' * ');
}

export { PATTERNS };
