import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { collectLineEndHangGaps } from '../src/katsuji/modules/measure/paragraph-items.js';

const char = ch => ({ type: 'char', ch });
const gap = name => ({ type: 'gap', el: { getAttribute: key => name === key ? '1' : null } });

function candidate(items, last, removed) {
  return collectLineEndHangGaps(items, { startIndex: 0, endIndex: items.length - 1 }, last, removed);
}

describe('第 5 步只用候选行内保留的缝', () => {
  it('原行尾后面一条缝在未压入时不参与，抽进下行首组后参与', () => {
    const seam = gap();
    const items = [char('汉'), char('字'), char('」'), seam, char('下')];
    assert.deepEqual(candidate(items, 2), { interiorGaps: [], trailingGaps: [seam.el] });
    assert.deepEqual(candidate(items, 4), { interiorGaps: [seam.el], trailingGaps: [] });
  });

  it('抽入后保留两条缝，连写要删掉的一条在试算时就排除', () => {
    const inside = gap();
    const seam = gap();
    const items = [char('汉'), char('，'), inside, char('字'), char('」'), seam, char('。')];
    assert.deepEqual(candidate(items, 4), { interiorGaps: [inside.el], trailingGaps: [seam.el] });
    assert.deepEqual(candidate(items, 6).interiorGaps, [inside.el, seam.el]);
    assert.deepEqual(candidate(items, 6, new Set([seam.el])).interiorGaps, [inside.el]);
  });

  it('行尾是汉字、后面没有缝', () => {
    const items = [char('汉'), char('字'), char('下')];
    for (const last of [1, 2]) assert.deepEqual(candidate(items, last), { interiorGaps: [], trailingGaps: [] });
  });

  it('推出开括号时不摊它前面的缝和新行尾后的缝', () => {
    const inside = gap();
    const after = gap();
    const before = gap();
    const items = [char('汉'), char('，'), inside, char('字'), char('：'), after, before, char('（')];
    assert.deepEqual(candidate(items, 7).interiorGaps, [inside.el, after.el, before.el]);
    assert.deepEqual(candidate(items, 4), { interiorGaps: [inside.el], trailingGaps: [after.el, before.el] });
  });

  it('不推字时排除行尾后缝，行内缝仍可用', () => {
    const inside = gap();
    const after = gap();
    const items = [char('汉'), char('，'), inside, char('字'), after];
    assert.deepEqual(candidate(items, 3), { interiorGaps: [inside.el], trailingGaps: [after.el] });
  });

  it('推完没有留下字时没有可调缝', () => {
    const before = gap();
    const items = [char('「'), before, char('（')];
    assert.deepEqual(candidate(items, 2).interiorGaps, [before.el]);
    assert.deepEqual(candidate(items, -1).interiorGaps, []);
  });

  it('连写已删的缝不会重建', () => {
    const items = [char('汉'), char('」'), char('。')];
    for (const last of [1, 2]) assert.deepEqual(candidate(items, last).interiorGaps, []);
  });

  it('行首、原行尾已锁的缝和新行尾需要锁住的前缝都不能用', () => {
    const inside = gap();
    const before = gap();
    const items = [char('「'), gap('data-ts-line-start-open-gap'), char('汉'), char('，'), inside,
      char('字'), gap('data-ts-line-end-gap'), char('下'), before, char('。')];
    assert.deepEqual(candidate(items, 9, new Set([before.el])).interiorGaps, [inside.el]);
  });
});
