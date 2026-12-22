import { test, expect } from '@playwright/test';
import { openHost } from '../support/host.js';

const passage = '𠮷野的山风吹过茂密的树林远处传来一阵钟声青石铺成的山路一直延伸到云雾深处';

// Run the same DOM twice. In the reference pass remove both width filters
// and count actual candidates sent to the line measurer.
const compare = `
  export * from './plan.js?full';
  import { planLines as plan } from './plan.js?full';
  export function planLines(points, target, measure, policy) {
    const warm = measure.warm;
    measure.warm = (start, ends, width) => {
      window.probes += ends.length;
      warm(start, ends, width);
      if (window.full) for (const end of ends) {
        const row = measure(start, end);
        const gaps = row.gaps.concat(row.verticalReserve || []);
        const minimum = row.width - gaps.reduce((sum, g) => sum + g.shrink, 0);
        window.minimum.set(start.index + ':' + end.index, minimum);
      }
    };
    if (window.full) {
      delete measure.overflows;
      delete measure.deferLines;
    }
    else {
      const filter = measure.overflows;
      measure.overflows = (start, ends, width) => {
        const omitted = filter(start, ends, width);
        for (const end of omitted || []) {
          const key = start.index + ':' + end.index;
          if (!(window.minimum.get(key) > width + 1 / 64)) throw Error('误删或缺少对照 ' + key);
        }
        return omitted;
      };
    }
    return plan(points, target, measure, policy);
  }
`;

test('同一文本节点的行头由实际分片决定，整格估计不会跨过真实行界', async ({ page }) => {
  await openHost(page);
  const cases = await page.evaluate(text => {
    const root = document.querySelector('#host');
    const p = document.createElement('p');
    root.append(p);
    p.textContent = text.repeat(4);
    const results = [];
    for (const mode of ['horizontal-tb', 'vertical-rl', 'vertical-lr', 'sideways-lr']) {
      if (!CSS.supports('writing-mode', mode)) continue;
      for (const spacing of ['0px', '2.25px', '-0.75px']) {
        p.style.cssText = 'writing-mode:' + mode + ';inline-size:17.45em;font-size:17.5px;' +
          'line-height:2;line-break:anywhere;letter-spacing:' + spacing;
        const vertical = mode !== 'horizontal-tb';
        const items = Katsuji.flattenParagraph(p);
        const range = document.createRange();
        let previous;
        const expected = [];
        for (const [i, item] of items.entries()) {
          range.setStart(item.node, item.offset);
          range.setEnd(item.node, item.offset + item.ch.length);
          const rect = range.getBoundingClientRect();
          const pos = vertical ? rect.left + rect.width / 2 : rect.top + rect.height / 2;
          if (previous == null || Math.abs(pos - previous) > 17.5) expected.push(i);
          previous = pos;
        }
        const counts = { reads: 0 };
        const box = Range.prototype.getBoundingClientRect, fragments = Range.prototype.getClientRects;
        Range.prototype.getBoundingClientRect = function () { counts.reads++; return box.call(this); };
        Range.prototype.getClientRects = function () { counts.reads++; return fragments.call(this); };
        try {
          const layout = Katsuji.buildBlockLayout(p);
          results.push({ mode, spacing, expected, heads: layout.heads, reads: counts.reads, length: items.length });
        } finally {
          Range.prototype.getBoundingClientRect = box;
          Range.prototype.getClientRects = fragments;
        }
      }
    }
    return results;
  }, passage);
  expect(cases.length).toBeGreaterThanOrEqual(9);
  for (const row of cases) {
    expect(row.heads, row.mode + ' ' + row.spacing).toEqual(row.expected);
    expect(row.heads.length).toBeGreaterThan(2);
    expect(row.reads).toBeLessThan(row.length);
  }
});

test('汉字候选批量测宽与逐个测量得到相同断点、行宽和逐字位置', async ({ page }) => {
  await page.route('**/paragraph/plan.js', route => route.fulfill({ contentType: 'text/javascript', body: compare }));
  await openHost(page);
  const cases = await page.evaluate(text => {
    const root = document.querySelector('#host');
    const rules = document.createElement('style');
    document.head.append(rules);
    function layout(html, full) {
      window.full = full;
      if (full) window.minimum = new Map();
      window.probes = 0;
      root.innerHTML = '<p>' + html + '</p>';
      Katsuji.apply(root);
      Katsuji.applyHangAvoidance(root, { lineBreakStrategy: 'optimal' });
      const p = root.firstChild;
      const range = document.createRange();
      const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
      const positions = [];
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        let offset = 0;
        for (const ch of node.data) {
          range.setStart(node, offset);
          offset += ch.length;
          range.setEnd(node, offset);
          const r = range.getBoundingClientRect();
          positions.push([ch, r.left, r.top, r.width, r.height]);
        }
      }
      const plan = Katsuji.measurePlannedLines(p);
      return { probes: window.probes, count: plan.length, signature: JSON.stringify([plan, positions]) };
    }
    const checks = [];
    for (const [name, html, style, pseudo] of [
      ['ordinary', text.repeat(2), 'horizontal-tb'],
      ['vertical', text.repeat(2), 'vertical-rl'],
      ['fractional', text, 'vertical-lr;letter-spacing:.43px;font-size:17.13px'],
      ['first-line', text, 'horizontal-tb', 'p::first-line{font-size:0.5em!important}'],
      ['first-letter', text, 'horizontal-tb', 'p::first-letter{font-size:2em!important}'],
      ['inline', text.slice(0, 10) + '<em style="font-size:smaller">江水</em>' + text.slice(10), 'horizontal-tb'],
    ]) {
      root.style.cssText = 'inline-size:21em;writing-mode:' + style;
      rules.textContent = pseudo || '';
      const full = layout(html, true);
      const actual = layout(html, false);
      checks.push({ name, full: full.probes, probes: actual.probes, count: actual.count, same: full.signature === actual.signature });
    }
    return checks;
  }, passage);
  for (const row of cases) {
    expect(row.count, row.name).toBeGreaterThan(0);
    expect(row.same, row.name).toBe(true);
    expect(row.full, row.name).toBeGreaterThan(0);
    if (row.name === 'ordinary') expect(row.probes).toBeLessThan(row.full);
  }
});

test('整段逐行处理少读远处的行头，断点、实字位置与公开单步结果一致', async ({ page }) => {
  await openHost(page);
  const checks = await page.evaluate(text => {
    const root = document.querySelector('#host');
    const results = [];
    function layout(html, step) {
      Katsuji.resetHangAdjustments(root);
      root.innerHTML = '<p>' + html + '</p>';
      Katsuji.apply(root);
      const block = root.firstChild;
      let reads = 0, initial;
      const box = Range.prototype.getBoundingClientRect;
      Range.prototype.getBoundingClientRect = function () { reads++; return box.call(this); };
      try {
        if (step) {
          for (let i = 0; ; i++) {
            const hit = Katsuji.stepHangAvoidance(root);
            if (!hit) break;
            if (!i) initial = hit.headCharCounts?.length;
            if (i > 200) throw Error('逐行处理未结束');
          }
        } else Katsuji.applyHangAvoidance(root);
      } finally {
        Range.prototype.getBoundingClientRect = box;
      }
      const items = Katsuji.flattenParagraph(block);
      const range = document.createRange();
      const positions = items.filter(item => item.type === 'char').map(item => {
        range.setStart(item.node, item.offset);
        range.setEnd(item.node, item.offset + item.ch.length);
        const r = box.call(range);
        return [item.ch, r.left, r.top, r.width, r.height];
      });
      const lines = Katsuji.measureBlockVisualLines(block).lines.map(line => line.text);
      return { reads, initial, signature: JSON.stringify([lines, positions, block.innerHTML]) };
    }
    for (const mode of ['horizontal-tb', 'vertical-rl', 'vertical-lr']) {
      root.style.cssText = 'writing-mode:' + mode + ';inline-size:12.55em';
      for (const [name, html] of [
        ['long', text.repeat(5)],
        ['edits', text + '。「真的？！」他说。<br>　' + text + '。' + text + '——等一等……'],
        ['inline', text + '<b>「<em>山道</em>」</b>长长的。' + text + '。<br>' + text],
      ]) {
        const step = layout(html, true);
        const all = layout(html, false);
        results.push({ mode, name, same: step.signature === all.signature,
          initial: step.initial, step: step.reads, all: all.reads });
      }
    }
    return results;
  }, passage);
  for (const c of checks) {
    expect(c.same, JSON.stringify(c)).toBe(true);
    if (c.name === 'long') {
      expect(c.initial, c.mode).toBeGreaterThan(5);
      expect(c.all, c.mode).toBeLessThan(c.step);
    }
  }
});

test('整数行长核对整段字形，单个大字不能被相邻的小字掩盖', async ({ page }) => {
  await openHost(page);
  const result = await page.evaluate(async text => {
    const root = document.querySelector('#host');
    const checks = [];
    for (const mode of ['horizontal-tb', 'vertical-rl', 'vertical-lr']) {
      root.style.cssText = 'writing-mode:' + mode + ';inline-size:10.875em;font-size:16px';
      for (const size of ['1em', '10.5em']) {
        root.innerHTML = '<p><span style="font-size:' + size + '">山</span>' + text + '</p>';
        const p = root.firstChild;
        await document.fonts.ready;
        const axis = mode === 'horizontal-tb' ? 'width' : 'height';
        const natural = p.firstChild.getBoundingClientRect()[axis];
        const outer = p.getBoundingClientRect()[axis];
        Katsuji.apply(root);
        Katsuji.applyHangAvoidance(root, { hangingPunctuation: false });
        const css = getComputedStyle(p);
        const body = p.getBoundingClientRect()[axis] - parseFloat(css.paddingInlineStart) - parseFloat(css.paddingInlineEnd);
        checks.push({ mode, size, natural, outer, body });
      }
    }
    return checks;
  }, passage);
  for (const c of result) {
    expect(c.body, JSON.stringify(c)).toBeGreaterThanOrEqual(Math.min(c.natural, c.outer) - 1 / 32);
    if (c.size === '1em') expect(c.body, c.mode).toBe(160);
    else expect(c.natural, c.mode).toBeGreaterThan(160);
  }
});
