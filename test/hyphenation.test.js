import test from 'node:test';
import assert from 'node:assert/strict';
import { createHyphenator } from '../src/katsuji/modules/process/hyphenation/hyphen.js';
import { annotateConstraints } from '../src/katsuji/modules/process/paragraph/constraints.js';

// Offer every possible UTF-16 offset, even those inside letters. Observe
// which ones reach the planner as actual automatic break opportunities.
function accepted(text, limit, hyphens = 'auto') {
  const style = { hyphens, getPropertyValue: name => name === 'hyphenate-limit-chars' ? limit : '' };
  const piece = { style, lang: 'en', kind: 'text' };
  const units = [...new Intl.Segmenter('en').segment(text)].map(({ segment, index }) => ({
    text: segment, index, end: index + segment.length, kind: 'west', piece, parts: [{ text: true }],
  }));
  const breaks = new Map();
  const dictionary = createHyphenator((word, lang) => {
    assert.equal(word, text);
    assert.equal(lang, 'en');
    return Array.from({ length: word.length + 1 }, (_, i) => i);
  });
  annotateConstraints(null, { text, units, breaks, spacing: new Map() }, dictionary);
  return [...breaks].filter(([, rule]) => rule.type === 'auto').map(([i]) => units[i].index);
}

test('断字限制按完整字母计算两侧长度，词典偏移仍对应原文', () => {
  assert.deepEqual(accepted('co\u0308perate', '6 3 3'), [4, 5, 6]);
  assert.deepEqual(accepted('co\u0308perate', '9 2 2'), []);
  assert.deepEqual(accepted('abcde\u0301f', '6 3 3'), [3]);
  assert.deepEqual(accepted('a\u{1df00}bcd', '5 3 2'), [4]);
  assert.deepEqual(accepted('a\u{1df00}bcd', 'auto'), [3, 4]);
});

test('断字长度允许显式调低，省略的末侧限制和显式 auto 分开处理', () => {
  assert.deepEqual(accepted('able', 'auto'), []);
  assert.deepEqual(accepted('able', '4 2'), [2]);
  assert.deepEqual(accepted('it', '0 0 0'), [1]);
  assert.deepEqual(accepted('abcdefgh', 'auto 3'), [3, 4, 5]);
  assert.deepEqual(accepted('abcdefgh', 'auto 3 auto'), [3, 4, 5, 6]);
  assert.deepEqual(accepted('abcdefgh', 'auto 3 auto', 'none'), []);
});

test('自定义词典可以直接替换、禁断或在缺少语言时补充，不必访问 DOM', () => {
  const piece = { style: { getPropertyValue: () => '' }, lang: 'en' };
  const units = [...'example'].map((text, index) => ({ text, index, piece }));
  assert.deepEqual(createHyphenator(() => [4, 2, 4, 1])(units, null), [2, 4]);
  assert.deepEqual(createHyphenator(() => [])(units, null), []);
  assert.deepEqual(createHyphenator(() => undefined)(units, null), []);
  piece.lang = '';
  assert.deepEqual(createHyphenator((word, lang, defaults) => [...defaults(), 3])(units, null), [3]);
});
