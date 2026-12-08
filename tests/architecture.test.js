// The mathematical engine must stay independent of the DOM, and sharing must round-trip.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { encodeFragment, decodeFragment } from '../js/storage.js';

const ENGINE = ['algebra', 'parser', 'interpreter', 'normalizer', 'optimizer', 'equivalence', 'tape'];

test('engine modules do not touch the DOM or browser globals', () => {
  for (const name of ENGINE) {
    const src = readFileSync(new URL(`../js/${name}.js`, import.meta.url), 'utf8')
      .replace(/\/\/.*$/gm, '');
    assert.doesNotMatch(src, /\b(document|window|localStorage|navigator|HTMLElement)\b/, name);
    for (const m of src.matchAll(/from '\.\/([a-z]+)\.js'/g)) {
      assert.ok(ENGINE.includes(m[1]), `${name} imports non-engine module ${m[1]}`);
    }
  }
});

test('URL fragments round-trip programs, including comments and unicode', () => {
  const p = '# c ← c ⊕ (a ∧ b)\nAND * ?1!c & 00!c = ok';
  const frag = encodeFragment({ p, r: '101' });
  assert.deepEqual(decodeFragment(frag), { p, r: '101' });
  assert.deepEqual(decodeFragment('#r=999&p=%E0%A4%A'), {}, 'malformed input is ignored');
});
