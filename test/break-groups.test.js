import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planLineEndCandidates } from '../src/katsuji/modules/process/break-groups.js';

function plan(left, right, heads = [0, left.length]) {
  const items = left.concat(right).map(item => typeof item === 'string' ? { type: 'char', ch: item } : item);
  const indices = items.map((item, i) => item.type === 'char' ? i : -1).filter(i => i >= 0);
  return planLineEndCandidates({ items, heads }, indices.filter(i => i < left.length), indices.filter(i => i >= left.length));
}

test('不可拆分组保留普通标点挤推的候选位置', () => {
  assert.deepEqual(plan(['甲', '「'], ['𠮷', '野', '家', '」']), {
    branch: '5.2', pull: [2], push: [1], stayEnd: 0,
  });
  assert.deepEqual(plan(['甲', '乙'], ['。', '」', '丙']), {
    branch: '5.1', pull: [2, 3], push: [1], stayEnd: 0,
  });
});

test('挤进整颗 ruby、紧邻的禁则字符，并在作者硬断行处停止', () => {
  const ruby = {};
  const base = ch => ({ type: 'char', ch, node: { parentElement: { closest: () => ruby } } });
  assert.deepEqual(plan(['甲', '乙'], ['「', base('東'), base('京'), '」', '丙']), {
    branch: '5.2', pull: [2, 3, 4, 5], push: [], stayEnd: 1,
  });
  assert.deepEqual(plan(['甲', '乙'], ['丙', '。', { type: 'br' }, '」']), {
    branch: '5.2', pull: [2, 3], push: [], stayEnd: 1,
  });
});
