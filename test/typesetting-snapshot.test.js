import test from 'node:test';
import assert from 'node:assert/strict';
import { snapshotProblems } from './support/typesetting-snapshot.js';

function sample(physical = ['𠮷野', '「家」。']) {
  const source = physical.join('');
  return {
    mode: 'vertical-rl', source, text: source, physical, han: [],
    rects: [...source].map((_, i) => ({ glyph: [0, 16 * i, 16, 16] })),
    lines: physical.map(row => [row, [...row].length * 16]),
  };
}

test('方块字对照的每一版都要有完整正文和行宽，包括代理对和全角空格', () => {
  const row = sample();
  assert.deepEqual(snapshotProblems(row), []);
  const split = { ...row, physical: ['𠮷'[0], '𠮷'[1] + '野', '「家」。'] };
  split.lines = split.physical.map(text => [text, 16]);
  assert.deepEqual(snapshotProblems(split), ['source']);
  assert.deepEqual(snapshotProblems({ ...row, lines: row.lines.slice(1) }), ['lines']);
  for (const width of [null, 0, -1, Infinity, NaN]) {
    assert.deepEqual(snapshotProblems({ ...row, lines: [['𠮷野', width], row.lines[1]] }), ['lines']);
  }
  const spaced = { ...sample(['甲　乙']), physical: ['甲乙'] };
  assert.deepEqual(snapshotProblems(spaced), []);
  assert.deepEqual(snapshotProblems({ ...spaced, text: '甲乙' }), ['source']);
  spaced.rects[1].glyph = [0, 0, 16, 0];
  assert.deepEqual(snapshotProblems(spaced), ['rects']);
});

test('方块字对照拒绝缺失、重复、非有限和空的正文矩形', () => {
  const row = sample();
  const rects = row.rects;
  assert.deepEqual(snapshotProblems({ ...row, rects: rects.slice(1) }), ['rects']);
  assert.deepEqual(snapshotProblems({ ...row, rects: rects.concat(rects[0]) }), ['rects']);
  for (const glyph of [null, [], [NaN, 0, 16, 16], [0, 0, 0, 0], [0, 0, 0, 16], [0, 0, 16, 0]]) {
    assert.deepEqual(snapshotProblems({ ...row, rects: [{ glyph }, ...rects.slice(1)] }), ['rects']);
  }
});

test('行数、行宽和字框数量都对时，仍须拒绝相邻字叠印或顺序颠倒', () => {
  for (const mode of ['horizontal-tb', 'vertical-rl', 'vertical-lr', 'sideways-rl', 'sideways-lr']) {
    const row = { ...sample(['𠮷漢字', '山の音']), mode };
    const box = (start, size) => {
      const pos = mode === 'sideways-lr' ? 100 - start - size : start;
      return { glyph: mode === 'horizontal-tb' ? [pos, 0, size, 16] : [0, pos, 16, size] };
    };
    // A long reading can extend the base's Range over part of a neighbour.
    row.rects = [box(0, 16), box(12, 48), box(56, 16), box(0, 16), box(16, 16), box(32, 16)];
    assert.deepEqual(snapshotProblems(row), []);
    for (const start of [44, 48, 56]) {
      row.rects[1] = box(start, 48);
      assert.deepEqual(snapshotProblems(row), ['overlap']);
    }
    row.rects[1] = box(12, 48);
    row.rects[4] = box(0, 16);
    assert.deepEqual(snapshotProblems(row), ['overlap']);
  }
});

test('纵中横的单个数字可无独立字框，整串文字和外盒都要能量到', () => {
  const row = sample(['12月']);
  const digit = { glyph: [0, 0, 0, 0], cell: [0, 0, 24, 16], run: [4, 0, 16, 16] };
  row.rects[1] = digit;
  assert.deepEqual(snapshotProblems(row), []);
  assert.deepEqual(snapshotProblems({ ...row, mode: 'horizontal-tb' }), ['rects']);
  for (const key of ['cell', 'run']) {
    row.rects[1] = { ...digit, [key]: [0, 0, 0, 0] };
    assert.deepEqual(snapshotProblems(row), ['rects']);
  }
});

test('行文和报告完全一致时仍须拒绝禁则违例、拆开的双标点和违规汉字补白', () => {
  for (const lines of [['甲「', '乙」'], ['「甲', '」乙'], ['甲', '。乙'], ['甲…', '…乙'], ['甲—', '—乙'],
    ['甲', '……乙'], ['甲……', '——乙'], ['甲％', '℃乙']]) {
    assert.deepEqual(snapshotProblems(sample(lines)), ['breaks']);
  }
  const row = { ...sample(), han: [1] };
  assert.deepEqual(snapshotProblems(row), []);
  assert.deepEqual(snapshotProblems(row, { hanFallback: false }), ['han']);
  for (const width of [0, -1, NaN, Infinity]) {
    assert.deepEqual(snapshotProblems({ ...row, han: [width] }), ['han']);
  }
});
