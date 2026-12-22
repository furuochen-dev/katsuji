import test from 'node:test';
import assert from 'node:assert/strict';
import { lineCost, planLines } from '../src/katsuji/modules/process/paragraph/plan.js';
import { scoreLine } from '../src/katsuji/modules/process/paragraph/fit.js';
import { gapBetween, lineRecipe, shiftOf } from '../src/katsuji/modules/process/paragraph/recipe.js';
import { defaultDecider } from '../src/katsuji/modules/core/config.js';
import { applyPunctPreset, mergePunctConfig } from '../src/katsuji/modules/core/punct-config.js';
import { englishOffsets } from '../src/katsuji/modules/process/hyphenation/english.js';

test('置中标点分别记录已用侧空，相邻连写不会占掉另一个标点的半格', (t) => {
  t.after(() => applyPunctPreset('default'));
  mergePunctConfig({ punctAlign: 'center' });
  function available(text, verticalGlyph = false) {
    const units = Array.from(text, ch => ({
      text: ch, kind: /[甲乙]/.test(ch) ? 'square' : 'punct', piece: { em: 20 },
    }));
    const punctuation = new Map();
    const gaps = new Map();
    units.forEach((unit, i) => {
      if (unit.kind === 'punct') punctuation.set(i, { index: i, unit, verticalGlyph, width: 20 });
      const gap = gapBetween(units[i - 1], unit, null, 0);
      if (gap) gaps.set(i, { ...gap, index: i });
    });
    const recipe = lineRecipe(units, { gaps, punctuation }, 0, units.length,
      { hangRight: 'none' }, true, 0, 0, { terminal: true });
    return recipe.gaps.filter(g => g.punct)
      .map(g => [g.punct.index, g.shrink, shiftOf(g.punct, g.shrink)]);
  }
  for (const mark of '，。、：；？！·') assert.deepEqual(available('甲' + mark + '乙'), [[1, 10, -5]]);
  assert.deepEqual(available('甲？！「乙'), [[1, 10, -5]]);
  assert.deepEqual(available('甲」？！乙'), [[3, 10, -5]]);
  assert.deepEqual(available('甲！「乙'), []);
  assert.deepEqual(available('甲？！乙'), [[1, 10, -5], [2, 10, -5]]);
  assert.deepEqual(available('甲，乙', true), [[1, 10, -5]]);
  assert.deepEqual(available('甲：乙', true), []);
  assert.deepEqual(available('？甲'), []);
  assert.deepEqual(available('甲？'), []);
});

test('竖排括号的悬挂量和外侧半格分别记账，行尾句号不能再收一次', () => {
  const units = Array.from('「甲乙」。', text => ({
    text, kind: /[甲乙]/.test(text) ? 'square' : 'punct', piece: { em: 32 },
  }));
  const punctuation = new Map();
  for (const i of [0, 3, 4]) {
    punctuation.set(i, { index: i, unit: units[i], verticalGlyph: true, width: 32 });
  }
  const boxes = { punctuation, gaps: new Map() };
  const hanging = { hangLeft: true, hangRight: 'all' };
  for (const gutter of [8, 16, 24]) {
    const recipe = lineRecipe(units, boxes, 0, 4, hanging, true, 0, gutter);
    const hung = Math.min(gutter, 16);
    assert.deepEqual([...recipe.edited.values()].map(v => [v.width, v.shift]), [[32 - hung, -hung], [32 - hung, 0]]);
    assert.deepEqual(recipe.verticalReserve?.map(g => [g.punct.index, g.shrink]), [[0, 16], [3, 16]]);
    assert.equal(recipe.gaps.length, 0);
  }
  const withStop = lineRecipe(units, boxes, 0, 5, hanging, true, 0, 16);
  assert.equal(withStop.edited.get(4).width, 0);
  assert.deepEqual(withStop.verticalReserve?.map(g => g.punct.index), [0, 3]);
});

test('竖排取整只选最后一个可用的行内偏角句读，不能越过制表位或借用连写的侧空', t => {
  t.after(() => applyPunctPreset('default'));
  function bearing(text, verticalGlyph = true) {
    const units = Array.from(text, ch => ({
      text: ch, kind: /[甲乙]/.test(ch) ? 'square' : 'punct', piece: { em: 20 },
      tabs: ch === '\t' ? [{}] : undefined,
    }));
    const punctuation = new Map();
    units.forEach((unit, index) => {
      if (unit.kind === 'punct' && !unit.tabs) punctuation.set(index, { unit, index, width: 20, verticalGlyph });
    });
    return lineRecipe(units, { punctuation, gaps: new Map() }, 0, units.length,
      { hangRight: 'stops' }, true, 0, 10).cornerStop?.index;
  }
  mergePunctConfig({ punctAlign: 'corner' });
  assert.equal(bearing('甲、乙。甲'), 3);
  assert.equal(bearing('甲、乙。'), 1);
  assert.equal(bearing('甲、乙\t甲'), undefined);
  assert.equal(bearing('甲、乙\t甲，乙'), 5);
  assert.equal(bearing('甲。「乙'), undefined);
  assert.equal(bearing('甲：乙'), undefined);
  assert.equal(bearing('甲、乙', false), undefined);
  mergePunctConfig({ punctAlign: 'center' });
  assert.equal(bearing('甲、乙'), undefined);
});

test('标点缝和西文词距用掉相同比例的伸展容量', () => {
  const gaps = [6, 3, 2, 2].map((stretch) => ({ stretch, shrink: 0 }));
  const fit = scoreLine(100, { width: 93.5, gaps }, false);
  assert.equal(fit.adjustment, 6.5);
  assert.deepEqual(fit.shares, [3, 1.5, 1, 1]);
  assert.equal(fit.residual, 0);
  assert.equal(scoreLine(100, { width: 93.5, gaps }, true).adjustment, 0);
});

test('词距和交界缝允许适度收窄，西文标点旁、很小的词距和数值内部不收', () => {
  const west = { kind: 'west' };
  const square = { kind: 'square' };
  const comma = { westPunctuation: true };
  const space = { piece: { em: 24 } };
  const word = (width, left = west, right = west) => gapBetween(left, right, space, width, { type: 'word' });
  const script = { type: 'script', width: 4 };
  const boundary = gapBetween(square, west, null, 0, script);
  assert.equal(word(6).shrink, 2);
  assert.equal(word(5).shrink, 1);
  assert.equal(word(3).shrink, 0);
  assert.equal(word(6, comma).shrink, 0);
  assert.equal(word(6, west, comma).shrink, 0);
  assert.equal(boundary.shrink, 2);
  assert.equal(gapBetween(comma, square, null, 0, script).shrink, 0);
  assert.equal(word(6, { number: 0 }, { number: 0 }).type, 'number');
  const row = { width: 100, gaps: [word(6), boundary, word(6, comma)] };
  const fit = scoreLine(98.75, row, false);
  assert.deepEqual(fit.shares, [-0.75, -0.5, 0]);
  assert.equal(fit.residual, 0);
  assert.equal(fit.tightSpace, 0);
  const tight = scoreLine(96.95, row, false);
  assert.ok(Math.abs(tight.tightSpace - 0.55) < 1e-8);
  assert.ok(Math.abs(tight.shares[0] + 1.83) < 1e-8);
  assert.ok(Math.abs(tight.shares[1] + 1.22) < 1e-8);
  assert.equal(tight.shares[2], 0);
  assert.equal(scoreLine(96, row, false).shrink, 4);
  assert.equal(scoreLine(95.95, row, false), null);
});

test('齐边和断字相同时，优先选择压缩更少的断点', () => {
  const points = [0, 1, 2, 3].map(index => ({
    index, type: index === 3 ? 'end' : 'normal',
  }));
  const script = gapBetween({}, {}, null, 0, { type: 'script', width: 4 });
  function plan(first) {
    const widths = [0, first, 101.5, 160];
    return planLines(points, () => 100, (a, b) => ({
      width: widths[b.index] - widths[a.index], gaps: [script],
    }), { em: 24 });
  }
  const regular = plan(101);
  assert.deepEqual(regular.map(line => line.end.index), [1, 3]);
  assert.equal(regular[0].fit.tightSpace, 0);
  const tight = plan(65);
  assert.deepEqual(tight.map(line => line.end.index), [2, 3]);
  assert.equal(tight[0].fit.tightSpace, 0.5);
  assert.equal(tight[0].fit.residual, 0);
});

test('过宽时只收有压缩容量的缝', () => {
  const gaps = [{ stretch: 2, shrink: 0 }, { stretch: 5, shrink: 3 }];
  assert.deepEqual(scoreLine(100, { width: 102, gaps }, false).shares, [0, -2]);
  assert.equal(scoreLine(100, { width: 104, gaps }, false), null);
});

test('余白评分的容差不能让已压到极限的候选越过行尾', () => {
  const gaps = [{ stretch: 0, shrink: 9.25 }];
  for (const terminal of [false, true]) {
    const fit = extra => scoreLine(259, { width: 268.25 + extra, gaps }, terminal);
    assert.equal(fit(0).residual, 0);
    assert.equal(fit(1 / 64).residual, -1 / 64);
    for (const over of [1 / 32, 1 / 16, 1 / 8]) assert.equal(fit(over), null);
  }
  const points = ['start', 'normal', 'end'].map((type, index) => ({ index, type }));
  const plan = planLines(points, () => 258.9375, (a, b) => {
    if (b.index - a.index === 2) return { width: 268.25, gaps };
    return { width: a.index === 0 ? 258.9375 : 80, gaps: [] };
  });
  assert.deepEqual(plan.map(line => line.end.index), [1, 2]);
});

test('收回末尾句读时分配行内余量，实在填不满时优先选择能齐边的断点', () => {
  for (const type of ['end', 'hard']) {
    const points = ['start', 'normal', type].map((type, index) => ({ index, type }));
    const plan = (pulledStop, stretch) => planLines(points, () => 100, (a, b) => {
      if (a.index === 0 && b.index === 2) {
        return { width: 95, gaps: [{ stretch, shrink: 0 }], pulledStop };
      }
      return { width: a.index === 0 ? 100 : 60, gaps: [] };
    });
    const natural = plan(false, 8);
    assert.equal(natural.length, 1);
    assert.equal(natural[0].fit.adjustment, 0);
    const pulled = plan(true, 8);
    assert.equal(pulled.length, 1);
    assert.deepEqual(pulled[0].fit.shares, [5]);
    assert.equal(pulled[0].fit.residual, 0);
    assert.deepEqual(plan(true, 0).map(line => line.end.index), [1, 2]);
  }
});

test('短段落的动态规划和全枚举得到相同的最低代价', () => {
  const points = [0, 1, 2, 3, 4, 5].map((index) => ({ index, type: index === 5 ? 'end' : 'normal' }));
  const widths = [0, 35, 79, 118, 152, 181];
  const target = 100;
  const measure = (a, b) => ({ width: widths[b.index] - widths[a.index], gaps: [] });
  const plan = planLines(points, () => target, measure);
  const all = [];
  function visit(path, score) {
    const previous = path.at(-1);
    if (previous === points.length - 1) return all.push({ path, score });
    for (let next = previous + 1; next < points.length; next++) {
      const fit = scoreLine(target, measure(points[previous], points[next]), next === points.length - 1);
      const shortTail = next === points.length - 1 && previous > 0
        ? Math.max(0, 1 - 3 * (widths[next] - widths[previous]) / target) ** 2 : 0;
      if (fit) visit(path.concat(next), score + fit.cost + shortTail + (next === points.length - 1 ? 0 : 1 / 8));
    }
  }
  visit([0], 0);
  all.sort((a, b) => a.score - b.score);
  assert.deepEqual(plan.map((line) => line.end.index), all[0].path.slice(1));
});

test('西文回退使用 TeX 英语模式和原词例外', () => {
  assert.deepEqual(englishOffsets('hyphenation'), [2, 6]);
  assert.deepEqual(englishOffsets('internationalization'), [2, 5, 7, 11, 13, 16]);
  assert.deepEqual(englishOffsets('project'), []);
});

test('同样宽的行尾缺口在宽栏和窄栏代价相同', () => {
  const measure = (target) => scoreLine(target, { width: target - 12, gaps: [] }, false, false, 20);
  assert.equal(measure(160).cost, measure(380).cost);
  assert.equal(measure(160).residual, 12);
});

test('齐边程度相同时末行保留整个词，不留下自动断字残片', () => {
  const points = [
    { index: 0, type: 'start' },
    { index: 1, type: 'normal' },
    { index: 2, type: 'auto', wordEnd: 3 },
    { index: 3, type: 'end', contentEnd: 3 },
  ];
  const widths = [0, 94, 96, 125];
  const lines = planLines(points, () => 100, (a, b) => ({
    width: widths[b.index] - widths[a.index],
    gaps: a.index === 0 ? [{ stretch: 8, shrink: 0 }] : [],
  }));
  assert.deepEqual(lines.map((line) => line.end.type), ['normal', 'end']);
});

test('有一整段可按缝宽齐边时优先选齐边路径', () => {
  const points = [
    { index: 0, type: 'start' },
    { index: 1, type: 'normal' },
    { index: 2, type: 'normal' },
    { index: 3, type: 'end' },
  ];
  const widths = [0, 62, 95, 145];
  const measure = (a, b) => ({
    width: widths[b.index] - widths[a.index],
    gaps: b.index === 2 ? [{ stretch: 5, shrink: 0 }] : [],
  });
  const lines = planLines(points, () => 100, measure);
  assert.deepEqual(lines.map((line) => line.end.index), [2, 3]);
  assert.equal(lines[0].fit.residual, 0);
});

test('中西文缝与词距按基准宽度同比例增加，包括超过优先范围时', () => {
  const gaps = [
    { stretch: 3, shrink: 0, spaceWeight: 4, type: 'word' },
    { stretch: 2.25, shrink: 0, spaceWeight: 3, type: 'script' },
  ];
  const moderate = scoreLine(100, { width: 96.5, gaps }, false);
  assert.deepEqual(moderate.shares, [2, 1.5]);
  assert.equal(moderate.scriptAdjustment, 1.5);
  const large = scoreLine(100, { width: 86, gaps }, false);
  assert.deepEqual(large.shares, [8, 6]);
  assert.equal(large.residual, 0);
  assert.ok(large.cost > moderate.cost);
  assert.equal(scoreLine(100, { width: 86, gaps }, true).scriptAdjustment, 0);
});

test('自动断词仍是短行时保留能排下的整词，不能误删有用的断点', () => {
  // Splitting the word would slightly improve the worst gap on a later line.
  const points = ['start', 'auto', 'normal', 'normal', 'end'].map((type, index) =>
    ({ index, visibleEnd: index, nextVisibleStart: index, type }));
  points[1].wordEnd = 2;
  function choose(first, whole, continuation, kind = 'auto') {
    points[1].type = kind;
    const widths = { '01': first, '02': whole, '13': 10, '23': continuation, '34': 3 };
    const plan = planLines(points, () => 10, (a, b) => ({
      width: widths['' + a.index + b.index] ?? 20, gaps: [],
    }));
    return plan[0].end.index;
  }
  assert.equal(choose(8, 9, 4), 2);
  assert.equal(choose(10, 9, 4), 1);
  assert.equal(choose(8, 11, 4), 1);
  assert.equal(choose(8, 9, 12), 1);
  assert.equal(choose(8, 9, 4, 'soft'), 1);
});

test('同一最大缺口下不为几像素反复拆词，保留能显著改善齐边的断点', () => {
  function choose(saved, { fragment = false, type = 'auto', first = 50 } = {}) {
    const points = ['start', 'normal', 'normal', type, 'end'].map((type, index) => ({ index, type }));
    points[3].wordEnd = 5;
    points[4].contentEnd = fragment ? 5 : 8;
    const widths = { '01': first, '12': 100 - saved, '13': 100, '24': 88, '34': 40 };
    const lines = planLines(points, () => 100, (a, b) => ({
      width: widths['' + a.index + b.index] ?? 120, gaps: [],
    }), { em: 20 });
    return lines[1].end.type;
  }
  assert.equal(choose(12), 'normal');
  assert.equal(choose(24), 'auto');
  assert.equal(choose(24, { fragment: true }), 'normal');
  assert.equal(choose(44, { fragment: true }), 'auto');
  assert.equal(choose(12, { type: 'soft' }), 'soft');
  assert.equal(choose(12, { first: 100 }), 'auto');
});

test('无法全部齐边时，选择整段最大缺口最小的路径', () => {
  const points = [0, 1, 2, 3, 4, 5].map((index) => ({ index, type: index === 5 ? 'end' : 'normal' }));
  const edges = { '0:1': 89, '1:3': 100, '3:5': 30, '0:2': 92, '2:4': 92, '4:5': 30 };
  const measure = (a, b) => ({ width: edges[a.index + ':' + b.index] ?? 500, gaps: [] });
  const lines = planLines(points, () => 100, measure);
  assert.deepEqual(lines.map((line) => line.end.index), [2, 4, 5]);
});

test('一行必有缺口时，其他行仍要尽量贴边，即使要动用补齐量', () => {
  const points = [0, 1, 2, 3, 4].map(index => ({ index, type: index === 4 ? 'end' : 'normal' }));
  const plain = width => ({ width, gaps: [] });
  const edges = {
    '0:1': plain(84), // All paths leave 16px here.
    '1:2': plain(97), '2:4': plain(85),
    '1:3': { width: 82, gaps: [{ type: 'punct', stretch: 7.5, shrink: 0 }] }, '3:4': plain(70),
  };
  const plan = planLines(points, () => 100, (a, b) => edges[a.index + ':' + b.index] || plain(500), { em: 20 });
  assert.deepEqual(plan.map(line => line.end.index), [1, 3, 4]);
  assert.deepEqual(plan.map(line => line.fit.residual), [16, 0, 30]);
  assert.equal(plan[1].fit.punctReserve, 3);
});

test('整段排不齐时，把空白从行尾搬到词间也有代价，能全部贴边时仍优先贴边', () => {
  const points = ['start', 'normal', 'normal', 'auto', 'end'].map((type, index) => ({ type, index }));
  const word = gapBetween({}, {}, { piece: { em: 20 } }, 4, { type: 'word' });
  function choose(first, gap, stretch) {
    const widths = { '01': first, '12': 100 - gap, '13': 100 - stretch, '24': 85, '34': 70 };
    const lines = planLines(points, () => 100, (a, b) => ({
      width: widths['' + a.index + b.index] ?? 200, gaps: b.type === 'auto' ? [word] : [],
    }), { em: 20 });
    return lines[1].end.type;
  }
  // The split saves 26px but costs one em. Stretching by 13px also
  // moves 10px beyond the normal 3px allowance into a single word space.
  assert.equal(choose(65, 26, 13), 'normal');
  assert.equal(choose(65, 26, 3), 'auto');
  assert.equal(choose(100, 26, 13), 'auto');
});

test('最大缺口相同时兼顾剩余距离与未贴边行数，字距和断字上限不变', () => {
  const points = [0, 1, 2, 3, 4, 5].map(index => ({ index, type: index === 5 ? 'hard' : 'normal' }));
  function choose(gap, em) {
    const edges = { '0:1': 80, '1:2': 96, '2:4': 96, '1:3': 100, '3:4': 100 - gap, '4:5': 12 };
    const measure = (a, b) => ({ width: edges[a.index + ':' + b.index] ?? 500, gaps: [] });
    return planLines(points, () => 100, measure, { em }).map(line => line.end.index);
  }
  assert.deepEqual(choose(9, 16), [1, 3, 4, 5]);
  assert.deepEqual(choose(11, 16), [1, 2, 4, 5]);
  assert.deepEqual(choose(11, 32), [1, 3, 4, 5]);
});

test('最后才把无法分掉的空间均匀分给汉字间，每行采用次数尽量少', () => {
  const hanGaps = [
    { type: 'han', stretch: 0, shrink: 0, hanWeight: 1 },
    { type: 'han', stretch: 0, shrink: 0, hanWeight: 1 },
    { type: 'script', stretch: 2.25, shrink: 0, spaceWeight: 3 },
  ];
  const measured = { width: 80, gaps: hanGaps };
  assert.equal(scoreLine(100, measured, false).residual, 20);
  const fit = scoreLine(100, measured, false, false, 20, true);
  assert.equal(fit.residual, 0);
  assert.deepEqual(fit.shares, [2.5, 2.5, 15]);
  assert.equal(scoreLine(100, measured, true, false, 20, true).hanAdjustment, 0);

  const points = [0, 1, 2, 3].map((index) => ({ index, type: index === 3 ? 'end' : 'normal' }));
  const widths = [0, 90, 99, 140];
  const result = planLines(points, () => 100, (a, b) => ({
    width: widths[b.index] - widths[a.index],
    gaps: b.index === 1 ? [{ stretch: 10, shrink: 0 }]
      : b.index === 2 ? [{ type: 'han', stretch: 0, shrink: 0, hanWeight: 1 }] : [],
  }));
  assert.deepEqual(result.map((line) => line.end.index), [1, 3]);
  assert.equal(result[0].fit.hanAdjustment, 0);
});

test('应急段落内不为了补齐而多拆一个普通词', () => {
  const points = [0, 1, 2, 3, 4, 5].map((index) => ({
    index, type: index === 5 ? 'end' : index === 2 || index === 4 ? 'emergency' : 'normal',
  }));
  const edges = { '0:1': 85, '1:4': 100, '4:5': 30, '0:2': 100, '2:4': 100 };
  const measure = (a, b) => ({ width: edges[a.index + ':' + b.index] ?? 500, gaps: [] });
  const lines = planLines(points, () => 100, measure);
  assert.deepEqual(lines.map((line) => line.end.index), [1, 4, 5]);
});

test('相同候选的逐行挤推函数能选择不同断点，只有实际经过的行才调用', () => {
  const points = [0, 1, 2, 3].map(index => ({ index, type: index === 3 ? 'end' : 'normal' }));
  const widths = [0, 94, 103, 150];
  const measure = (a, b) => ({
    width: widths[b.index] - widths[a.index],
    gaps: [{ stretch: 8, shrink: 4 }, { stretch: 5, shrink: 0 }],
  });
  for (const [decision, expected] of [['pull', [2, 3]], ['push', [1, 3]], ['none', [1, 3]]]) {
    const calls = [];
    const rows = planLines(points, () => 100, measure, {
      em: 20, strategyDecider: (...args) => { calls.push(args); return decision; },
    });
    assert.deepEqual(calls, [[0.15, 1, 0.3, 2]]);
    assert.deepEqual(rows.map(row => row.end.index), expected);
    assert.equal(rows[0].fit.adjustment, { pull: -3, push: 6, none: 0 }[decision]);
  }
});

test('固定断点的逐行选择也按半倍缝计算推出份额', t => {
  t.after(() => applyPunctPreset('default'));
  const points = [0, 1, 2, 3].map(index => ({ index, type: index === 3 ? 'end' : 'normal' }));
  const widths = [0, 96, 106, 150];
  function choose(punctAlign) {
    mergePunctConfig({ punctAlign });
    const gap = gapBetween({ kind: 'punct', text: '，', piece: { em: 20 } }, { kind: 'square' }, null, 0);
    const measure = (a, b) => ({
      width: widths[b.index] - widths[a.index],
      gaps: [{ ...gap, shrink: 0 }, { shrink: 10, stretch: 0 }],
    });
    return planLines(points, () => 100, measure, { em: 20, strategyDecider: defaultDecider })[0].end.index;
  }
  assert.equal(choose('corner'), 1);
  assert.equal(choose('center'), 2);
});

test('逐行策略选择压入时仍不能拆保护组或选择排不完的后缀', () => {
  const points = [0, 1, 2, 3, 4].map(index => ({ index, type: index === 4 ? 'end' : 'normal' }));
  const widths = { '0:1': 90, '0:2': 103, '1:3': 95, '3:4': 42 };
  const rows = planLines(points, () => 100, (a, b) => ({
    width: widths[a.index + ':' + b.index] ?? 202, gaps: [{ stretch: 10, shrink: 5 }],
  }), { strategyDecider: () => 'pull' });
  assert.deepEqual(rows.map(row => row.end.index), [1, 3, 4]);
});

test('普通标点缝用尽后只在能补齐整行时再加，置中单侧按半权，硬断不撑满', () => {
  const punct = { type: 'punct', stretch: 7.5, shrink: 0 };
  const measure = (width, gaps = [punct], terminal = false) =>
    scoreLine(100, { width, gaps }, terminal, false, 20, true);
  const fit = measure(82);
  assert.equal(fit.punctReserve, 3);
  assert.equal(fit.residual, 0);
  assert.deepEqual(fit.shares, [18]);
  assert.equal(fit.hanAdjustment, 0);
  assert.equal(measure(80).shares[0], 20);
  assert.equal(measure(70).shares[0], 0);
  assert.equal(measure(82, [punct], true).adjustment, 0);
  assert.equal(measure(82, [{ type: 'word', spaceWeight: 5, stretch: 3.75, shrink: 0 }]).residual, 18);
  const centered = { ...punct, stretch: punct.stretch / 2 };
  assert.deepEqual(measure(73, [punct, centered]).shares, [18, 9]);
  const withHan = measure(82, [punct, { type: 'han', hanWeight: 1, stretch: 0, shrink: 0 }]);
  assert.deepEqual(withHan.shares, [18, 0]);
});

test('补齐量按各缝已有留白同比分担，够不到版心时不把西文间距继续撑大', () => {
  const word = { type: 'word', width: 6, spaceWeight: 6, stretch: 4.5, shrink: 0 };
  const script = { type: 'script', width: 4, spaceWeight: 4, stretch: 3, shrink: 0 };
  const punct = { type: 'punct', stretch: 7.5, shrink: 0 };
  const fit = (n, gaps = [word, script], terminal = false) =>
    scoreLine(140, { width: 140 - n, gaps }, terminal, false, 20);
  const near = fit(31);
  assert.ok(Math.abs(near.spaceReserve - 1) < 1e-9);
  assert.equal(near.punctReserve, 0);
  assert.equal(near.residual, 0);
  assert.ok(Math.abs(near.shares[0] - 18.6) < 1e-9);
  assert.ok(Math.abs(near.shares[1] - 12.4) < 1e-9);
  assert.equal(fit(32.5).residual, 0);
  assert.equal(fit(33).residual, 0);
  assert.deepEqual(fit(33).shares, [19.5, 13.5]);
  assert.equal(fit(36).residual, 36);
  assert.deepEqual(fit(36).shares, [0, 0]);
  assert.equal(fit(36).spaceReserve, 0);
  assert.equal(fit(31, [word, script], true).adjustment, 0);
  const all = fit(48, [word, script, punct]);
  assert.equal(all.punctReserve, 5);
  assert.equal(all.spaceReserve, 0);
  assert.equal(all.residual, 0);
  assert.equal(all.shares.reduce((s, w) => s + w, 0), 48);
});

test('只差一点能齐时才放宽到局部的一格，仍按比例分配，不动汉字间距', () => {
  const script = gapBetween({}, {}, null, 0, { type: 'script', width: 3.5 });
  const word = gapBetween({}, {}, { piece: { em: 15 } }, 3, { type: 'word' });
  const han = { type: 'han', hanWeight: 1, stretch: 0, shrink: 0 };
  const fit = (amount, gaps, terminal = false, fallback = false) =>
    scoreLine(180, { width: 180 - amount, gaps }, terminal, false, 32, fallback);
  // At 5x natural width the smaller word space has reached its local em.
  // The paragraph em and the CJK em would both allow more.
  const pair = fit(26, [script, word, han], false, true);
  assert.deepEqual(pair.shares, [14, 12, 0]);
  assert.equal(pair.wideSpace, 4.875);
  assert.equal(pair.hanAdjustment, 0);
  assert.equal(pair.residual, 0);
  // Only the script space still has room. Changing source order must
  // not change either the capacity or the per-space allocation.
  assert.deepEqual(fit(26.125, [script, word]).shares, [14.125, 12]);
  assert.deepEqual(fit(26.125, [word, script]).shares, [12, 14.125]);
  assert.deepEqual(fit(29.5, [script, word]).shares, [17.5, 12]);
  const beyond = fit(29.625, [script, word]);
  assert.equal(beyond.wideSpace, 0);
  assert.deepEqual(beyond.shares, [0, 0]);
  assert.equal(beyond.residual, 29.625);
  assert.equal(fit(17.5, [script]).residual, 0);
  assert.equal(fit(18, [script]).residual, 18);
  assert.equal(fit(15, [script], true).adjustment, 0);
  const thin = gapBetween({}, {}, { piece: { em: 20 } }, 1, { type: 'word' });
  assert.equal(fit(5, [thin]).residual, 0);
  assert.equal(fit(5.25, [thin]).residual, 5.25);
  const punct = { type: 'punct', stretch: 7.5, shrink: 0 };
  assert.deepEqual(fit(34, [punct, script]).shares, [20, 14]);
});

test('普通断点不足以齐边时才借竖排括号的外侧空白，测量缓存保持原样', () => {
  const points = [0, 1, 2, 3].map(index => ({
    index, type: index === 3 ? 'end' : 'normal',
  }));
  const bracket = { shrink: 10, stretch: 0 };
  const mark = { shrink: 10, stretch: 0 };
  const candidate = { width: 120, gaps: [mark], verticalReserve: [bracket] };
  const choose = width => planLines(points, () => 100, (a, b) => {
    if (a.index) return { width: 60, gaps: [] };
    if (b.index === 2) return candidate;
    return { width: b.index === 1 ? width : 180, gaps: [] };
  });
  const compressed = choose(98);
  assert.deepEqual(compressed.map(line => line.end.index), [2, 3]);
  assert.deepEqual(compressed[0].fit.shares, [-10, -10]);
  assert.deepEqual(candidate.gaps, [mark]);
  assert.deepEqual(choose(100).map(line => line.end.index), [1, 3]);
  candidate.width = 110;
  assert.deepEqual(choose(98)[0].fit.shares, [-10]);
  candidate.width = 120.04;
  assert.deepEqual(choose(98).map(line => line.end.index), [1, 3]);
});

test('行尾同样齐时较小的交界缝增量胜出', () => {
  const points = [0, 1, 2, 3].map(index => ({
    index, type: index === 3 ? 'end' : 'normal',
  }));
  const widths = [0, 86, 89, 160];
  const script = gapBetween({}, {}, null, 0, { type: 'script', width: 3.5 });
  const plan = planLines(points, () => 100, (a, b) => ({
    width: widths[b.index] - widths[a.index], gaps: [script],
  }), { em: 21 });
  assert.deepEqual(plan.map(line => line.end.index), [2, 3]);
  assert.ok(plan[0].fit.spaceReserve > 0);
  assert.equal(plan[0].fit.wideSpace, 0);
});

test('有常规缝可以齐边时，优先改断点，省去额外标点补齐', () => {
  const points = [0, 1, 2, 3].map(index => ({ index, type: index === 3 ? 'end' : 'normal' }));
  const widths = [0, 82, 94, 161];
  const plan = planLines(points, () => 100, (a, b) => ({
    width: widths[b.index] - widths[a.index],
    gaps: [{ type: 'punct', stretch: 7.5, shrink: 0 }],
  }), { em: 20 });
  assert.deepEqual(plan.map(line => line.end.index), [2, 3]);
  assert.ok(plan.every(line => !line.fit.punctReserve));
});

test('兜底行数相同时优先减少汉字间补白，不能为了省一次标点补齐而留下大空格', () => {
  const points = ['start', 'normal', 'normal', 'normal', 'end'].map((type, index) => ({ type, index }));
  const han = { type: 'han', stretch: 0, shrink: 0, hanWeight: 1 };
  const punct = { type: 'punct', stretch: 7.5, shrink: 0 };
  const candidates = {
    '0-1': { width: 40, gaps: [han] },
    '0-2': { width: 60, gaps: [han, han] },
    '1-3': { width: 80, gaps: [] },
    '2-3': { width: 64, gaps: [punct] },
    '3-4': { width: 40, gaps: [] },
  };
  const result = planLines(points, () => 80, (a, b) =>
    candidates[a.index + '-' + b.index] ?? { width: 101, gaps: [] }, { em: 20 });
  assert.deepEqual(result.map(row => row.end.index), [2, 3, 4]);
  assert.deepEqual(result[0].fit.shares, [10, 10]);
  assert.equal(result[1].fit.punctReserve, 1);
  assert.deepEqual(result.map(row => row.fit.residual), [0, 0, 40]);
});

test('整段寻优只量可能胜出的起点，找不到全齐路径时复用已量的行', () => {
  const points = Array.from({ length: 13 }, (_, index) => ({
    index, type: index === 12 ? 'end' : 'normal',
  }));
  for (const target of [40, 39]) {
    const starts = [];
    const measure = (a, b) => ({ width: (b.index - a.index) * 10, gaps: [] });
    measure.warm = a => starts.push(a.index);
    const lines = planLines(points, () => target, measure);
    assert.deepEqual(lines.map(line => line.end.index), target === 40 ? [4, 8, 12] : [3, 6, 9, 12]);
    assert.deepEqual(starts, target === 40 ? [0, 4, 8] : points.slice(0, -1).map(p => p.index));
  }
});

test('暂缓的候选在全齐搜索失败后按原顺序参与评分，每条边只量一次', () => {
  const points = Array.from({ length: 14 }, (_, index) => ({
    index, type: index === 13 ? 'end' : 'normal',
  }));
  for (const target of [40, 39, 42]) for (const han of [false, true]) {
    const measured = new Set();
    const size = (a, b) => (b.index - a.index) * 10;
    const sample = (a, b) => ({
      width: size(a, b),
      gaps: han && b.index > a.index + 1 ? [{ type: 'han', hanWeight: 1, shrink: 0, stretch: 0 }] : [],
    });
    const measure = (a, b) => {
      const key = a.index + ':' + b.index;
      assert.ok(!measured.has(key), key);
      measured.add(key);
      return sample(a, b);
    };
    measure.deferLines = (a, ends, width) => new Map(ends.filter(b =>
      b.type !== 'end' && Math.abs(size(a, b) - width) > 3).map(b => {
      const gap = width - size(a, b);
      return [b, { gap: gap < 0 ? Infinity : gap, cost: han && gap > 0 ? gap / 16 : Infinity }];
    }));
    const actual = planLines(points, () => target, measure);
    assert.deepEqual(actual, planLines(points, () => target, sample));
    if (target === 40) assert.ok(!measured.has('0:3'));
    else assert.ok(measured.has('0:3'));
  }
});

test('完整单词的后续行缺口较大，也能否决看似更齐的自动断词', () => {
  const points = ['start', 'auto', 'normal', 'normal', 'hard'].map((type, index) =>
    ({ type, index, nextVisibleStart: index, visibleEnd: index }));
  points[1].wordEnd = 2;
  const widths = [[0, 30, 35], [0, 0, 0, 0, 40], [0, 0, 0, 20], [0, 0, 0, 0, 40]];
  function measure(a, b) {
    return { width: widths[a.index][b.index] || 100, gaps: [] };
  }
  measure.deferLines = (a, ends, target) => new Map(ends.flatMap(b => {
    const gap = target - measure(a, b).width;
    return gap > 0 ? [[b, { gap, cost: Infinity }]] : [];
  }));
  const plan = planLines(points, () => 40, measure);
  assert.deepEqual(plan.map(line => line.end.index), [2, 3, 4]);
});

test('汉字补白和自然缺口两种路径均可跳过不可能胜出的整行探针', () => {
  for (const hanWeight of [0, 1]) {
    const points = Array.from({ length: 49 }, (_, i) => ({ index: i, type: i === 48 ? 'end' : 'normal' }));
    const cell = { hanWeight, shrink: 0, stretch: 0 };
    const sample = (a, b) => ({ width: (b.index - a.index) * 10, gaps: Array(b.index - a.index - 1).fill(cell) });
    const seen = new Set();
    const measure = (a, b) => {
      seen.add(a.index + ':' + b.index);
      return sample(a, b);
    };
    measure.deferLines = (a, ends, target) => new Map(ends.flatMap(b => {
      const gap = target - sample(a, b).width;
      if (b.type === 'end' || gap < 1) return [];
      return [[b, { gap: gap - 1, cost: hanWeight ? (gap - 1) / 16 : Infinity }]];
    }));
    const target = a => a.index === 0 ? 125 : 120;
    assert.deepEqual(planLines(points, target, measure), planLines(points, target, sample));
    assert.ok(seen.has('0:12'));
    assert.ok(!seen.has('0:2'));
  }
});

test('相同总代价按原文断点顺序决胜，不受起点量宽顺序影响', () => {
  const points = ['start', 'normal', 'normal', 'hard'].map((type, index) => ({ type, index }));
  const gap = { type: 'punct', stretch: 6, shrink: 0 };
  const widths = [[0, 36, 40, 60], [0, 0, 4, 40], [0, 0, 0, 44]];
  // Both paths pay for a 4px adjustment, on opposite sides of the break.
  const measure = (a, b) => {
    const width = widths[a.index][b.index];
    return { width, gaps: [width === 44 ? { ...gap, shrink: 8 } : gap] };
  };
  const lines = planLines(points, () => 40, measure);
  assert.deepEqual(lines.map(line => line.end.index), [1, 3]);
});

test('带标点、词距、应急点和可选汉字补白时，整段选择与穷举所有短路径一致', () => {
  const em = 20;
  const unitWidths = [24, 21, 16.25, 30, 19.5, 15, 26, 25];
  const punct = { type: 'punct', stretch: 7.5, shrink: 0 };
  const word = { type: 'word', stretch: 3.75, spaceWeight: 5, shrink: 0 };
  const han = { type: 'han', stretch: 0, shrink: 0, hanWeight: 1 };
  const script = gapBetween({}, {}, null, 0, { type: 'script', width: 3 });

  // The exhaustive search shares scoreLine with the planner. Reconstruct
  // occupied width from individual gaps so both cannot agree on a false zero.
  function checkWidth(target, measured, fit) {
    assert.equal(fit.shares.length, measured.gaps.length);
    assert.ok([...fit.shares, fit.adjustment, fit.residual, fit.cost].every(Number.isFinite));
    const distributed = fit.shares.reduce((sum, share) => sum + share, 0);
    assert.ok(Math.abs(distributed - fit.adjustment) < 1e-9);
    assert.ok(Math.abs(target - measured.width - distributed - fit.residual) < 1e-9);
  }

  // Reconstruct the adjustment energy from the actual shares. No use
  // of the planner's state, accumulated cost or selected tier counters.
  function rank(path) {
    let emergency = 0, worst = 0, hanLines = 0, cost = 0, auto = 0;
    for (const [i, { measured, fit, end }] of path.entries()) {
      if (end.type === 'emergency') emergency++;
      if (end.type === 'auto') {
        auto++;
        cost += path[i - 1]?.end.type === 'auto' ? 2 : 1;
      }
      if (end.type === 'hard') continue;
      cost += 1 / 8;
      const gap = Math.abs(fit.residual) > 1 / 64 ? Math.abs(fit.residual) : 0;
      worst = Math.max(worst, gap);
      if (gap) cost += gap / em + 1 / 8;
      let han = 0;
      for (const [j, g] of measured.gaps.entries()) {
        let change = fit.shares[j];
        if (g.type === 'han') {
          han += change;
          continue;
        }
        const w = g.spaceWeight || g.stretch * 4 / 3;
        if (g.spaceWeight) cost += Math.max(0, change - g.stretch, -change - w / 4) / em;
        cost += change ** 2 / (w * 8 * em);
      }
      if (han > 0) {
        hanLines++;
        const scale = han / em / measured.gaps.filter(g => g.type === 'han').length;
        cost += han / em + scale ** 2;
      }
    }
    return { emergency, worst, hanLines, cost, auto };
  }

  for (const split of ['normal', 'emergency']) for (const finalSpace of [word, script]) for (let width = 48; width <= 124; width += 0.5) {
    const points = ['start', 'normal', split, 'normal', 'auto', 'normal', 'normal', split, 'hard']
      .map((type, index) => ({ index, type }));
    const edges = [punct, word, han, punct, han, finalSpace, punct];
    function measure(a, b) {
      const width = unitWidths.slice(a.index, b.index).reduce((sum, n) => sum + n, 0);
      return { width: width + (b.type === 'auto' ? 6 : 0), gaps: edges.slice(a.index, b.index - 1) };
    }
    const target = start => width - (start.index === 0 ? 5.25 : 0);
    const paths = [];
    function enumerate(i, path) {
      if (i === points.length - 1) {
        paths.push(rank(path));
        return;
      }
      for (let j = i + 1; j < points.length; j++) {
        const end = points[j];
        const measured = measure(points[i], end);
        const fit = scoreLine(target(points[i]), measured, end.type === 'hard', false, em);
        if (!fit) continue;
        checkWidth(target(points[i]), measured, fit);
        enumerate(j, [...path, { end, measured, fit }]);
        if (end.type !== 'hard' && fit.residual > 1 / 64 && measured.gaps.includes(han)) {
          const withHan = scoreLine(target(points[i]), measured, false, false, em, true);
          checkWidth(target(points[i]), measured, withHan);
          enumerate(j, [...path, { end, measured, fit: withHan }]);
        }
      }
    }
    enumerate(0, []);
    let best = paths;
    for (const key of ['emergency', 'worst', 'hanLines', 'cost', 'auto']) {
      const min = Math.min(...best.map(value => value[key]));
      const epsilon = key === 'cost' ? 1e-9 : 0;
      best = best.filter(value => value[key] <= min + epsilon);
    }
    const plan = planLines(points, target, measure, { em });
    const bounded = (a, b) => measure(a, b);
    bounded.deferLines = (a, ends, width) => new Map(ends.flatMap(b => {
      if (b.type === 'hard') return [];
      const row = measure(a, b);
      const slack = width - row.width;
      const growth = row.gaps.reduce((sum, g) => sum + (g.spaceWeight ? 5 * g.spaceWeight : g.stretch * 8 / 3), 0);
      if (slack <= growth + 0.5) return [];
      return [[b, { gap: slack - 0.5, cost: row.gaps.includes(han) ? (slack - growth - 0.5) / em : Infinity }]];
    }));
    assert.deepEqual(planLines(points, target, bounded, { em }), plan);
    for (const { start, end, fit } of plan) checkWidth(target(start), measure(start, end), fit);
    const selected = rank(plan);
    assert.ok(best.some(value => JSON.stringify(value) === JSON.stringify(selected)), 'width=' + width);
  }
});

test('同比缩放不改变路径和代价，前面新增一条不可补齐的行不改变后文评分', () => {
  function run(scale, prefix) {
    const points = ['start', 'normal', 'normal', 'auto', 'end']
      .map((type, index) => ({ type, index, wordEnd: 4 }));
    const widths = { '01': 50, '12': 66, '13': 93, '24': 61, '34': 43 };
    const space = gapBetween({}, {}, null, 0, { type: 'script', width: 4 * scale });
    const measure = (a, b) => ({
      width: scale * (widths['' + a.index + b.index] ?? 120),
      gaps: b.index === 2 ? [space, space] : b.index === 3 ? [space] : [],
    });
    const path = planLines(prefix ? points : points.slice(1), () => scale * 100, measure, { em: 18 * scale });
    return path.slice(prefix ? 1 : 0).map(line => [line.end.index, lineCost(line)]);
  }
  // Both variants have a fully justifiable continuation. Only its prefix
  // is ragged. Changing a remote gap must not switch the suffix tariff.
  const reference = run(1, false);
  assert.deepEqual(reference.map(([index]) => index), [3, 4]);
  for (const scale of [0.5, 1, 2, 4]) for (const prefix of [false, true]) {
    assert.deepEqual(run(scale, prefix), reference);
  }
});

test('收窄到舒适范围之内也有代价，压缩代价连续增加', () => {
  const gaps = [gapBetween({}, {}, null, 0, { type: 'script', width: 4 })];
  const cost = n => scoreLine(100, { width: 100 + n, gaps }, false, false, 24).cost;
  assert.equal(cost(0), 0);
  assert.ok(cost(0.5) > 0 && cost(0.5) < cost(1));
  assert.ok(cost(1) < cost(1.5));
  assert.ok(Math.abs(cost(1.000001) - cost(0.999999)) < 1e-6);
});

test('全角侧空、半权侧空和词距按已有留白伸展，达到物理上限才分流', () => {
  const punct = weight => ({ type: 'punct', width: 0, stretch: 7.5 * weight, shrink: 0 });
  const gaps = [punct(1), punct(0.5), gapBetween({}, {}, { piece: { em: 20 } }, 5, { type: 'word' })];
  const shares = amount => scoreLine(100 + amount, { width: 100, gaps }, false, false, 20).shares;
  // Basis 10:5:5. Punctuation caps at +20 and +10.
  for (const [amount, expected] of [[8, [4, 2, 2]], [20, [10, 5, 5]], [32.5, [16.25, 8.125, 8.125]],
    [40, [20, 10, 10]], [45, [20, 10, 15]]]) {
    shares(amount).forEach((actual, i) => assert.ok(Math.abs(actual - expected[i]) < 1e-8, amount + '/' + i));
  }
});

test('标点已有侧空不重复加上可折叠空格', () => {
  const mark = { kind: 'punct', text: '。', piece: { em: 18 } };
  const next = { kind: 'square', text: '後' };
  const direct = gapBetween(mark, next, null, 0);
  assert.equal(direct.type, 'punct');
  assert.deepEqual(gapBetween(mark, next, { kind: 'space' }, 5), direct);
});
