import test from 'node:test';
import assert from 'node:assert/strict';
import { checkChoice } from './support/break-choice.js';

// Every proposed line accurately reports its own gap. The error to catch
// is accepting those gaps when another set of breaks would do better.
function sample(widths, type = 'regular') {
  const points = Array.from({ length: 4 }, (_, i) => ({
    index: i, nextVisibleStart: i, visibleEnd: i,
    type: i === 3 ? 'end' : i === 1 ? type : 'regular',
    wordEnd: i === 1 && type === 'auto' ? 2 : undefined,
  }));
  const measure = (start, end) => ({
    width: widths[start.index + '-' + end.index] ?? 30, gaps: [],
  });
  measure.lowerBound = () => { throw Error('复查不得跳过候选'); };
  return (...path) => {
    const chosen = path.length ? path.slice(1).map((index, i) => {
      const start = points[path[i]], end = points[index];
      return { start, end, measured: measure(start, end) };
    }) : null;
    return checkChoice(points, () => 20, measure, 16, chosen);
  };
}

test('断点复查会检出漏掉的可行路径和本可补齐的短行', () => {
  const check = sample({ '0-1': 19, '1-3': 14, '0-2': 20, '2-3': 7 });
  assert.throws(() => check(), /可行性/);
  assert.throws(() => check(0, 1, 3), /最大缺口/);
  assert.equal(check(0, 2, 3), 6);
});

test('最大缺口不变时仍能检出多留的一处缺口和不必做的应急断行', () => {
  const check = sample({ '0-1': 18, '1-2': 18, '0-2': 18, '2-3': 4 });
  assert.throws(() => check(0, 1, 2, 3), /整段代价/);
  assert.equal(check(0, 2, 3), 6);
  const split = sample({ '0-1': 20, '1-3': 20, '0-2': 18, '2-3': 4 }, 'emergency');
  assert.throws(() => split(0, 1, 3), /应急断点数/);
  assert.equal(split(0, 2, 3), 6);
});

test('复查拒绝为短行拆开能放下的词，区分自动断字和作者软连字符', () => {
  const widths = { '0-1': 17, '1-3': 14, '0-2': 19, '2-3': 7 };
  const auto = sample(widths, 'auto');
  assert.throws(() => auto(0, 1, 3), /短行拆开/);
  assert.equal(auto(0, 2, 3), 6);
  assert.throws(() => sample(widths, 'soft')(0, 1, 3), /最大缺口/);
  assert.equal(sample({ ...widths, '2-3': 25 }, 'auto')(0, 1, 3), 6);
});

test('即使两条路径全齐，也能发现末行拆词或不必要的自动断字', () => {
  const check = sample({ '0-1': 20, '1-3': 10, '0-2': 20, '2-3': 8 }, 'auto');
  assert.throws(() => check(0, 1, 3), /整段代价/);
  assert.equal(check(0, 2, 3), 6);
});
