import { expect, test } from '@playwright/test';
import { openHost } from '../support/host.js';

// Keep the normal planner and its browser probes. The reference pass disables
// the width index. Re-measure every bounded candidate *after* planning
// so that the audit cannot populate the caches that speed up the real pass.
const audit = `
  export * from './plan.js?reference';
  import { planLines as plan } from './plan.js?reference';
  import { alignmentTolerance, capacities, fitLine } from './fit.js';
  export function planLines(points, target, measure, policy) {
    const stats = window.widthStats;
    const warm = measure.warm;
    measure.warm = (a, ends, width) => {
      stats.whole += ends.length;
      return warm(a, ends, width);
    };
    const filter = measure.deferLines;
    const pending = [];
    if (stats.reference) delete measure.deferLines;
    else if (filter) measure.deferLines = (a, ends, width) => {
      const omitted = filter(a, ends, width);
      if (omitted?.size) pending.push([a, omitted, width]);
      return omitted;
    };
    const lines = plan(points, target, measure, policy);
    for (const [a, bounds, width] of pending) {
      warm(a, [...bounds.keys()], width);
      for (const [b, bound] of bounds) {
        const row = measure(a, b);
        let available = capacities(row.gaps, policy.em);
        if (row.verticalReserve && row.width - available.shrink > width + alignmentTolerance) {
          available = capacities(row.gaps.concat(row.verticalReserve), policy.em);
        }
        const terminal = ['end', 'hard'].includes(b.type);
        const fit = fitLine(width, row.width, available, terminal && !row.pulledStop, false, policy.em);
        const han = fit?.gap && available.hanWeight && fitLine(width, row.width, available, false, false, policy.em, true);
        const aligned = fit?.gap === 0 ? fit : han;
        if (fit?.gap < bound.gap || (aligned && aligned.cost + 1e-9 < bound.cost) ||
            (terminal && (fit || bound.gap !== Infinity))) {
          throw Error('错误搁置 ' + a.index + '–' + b.index + '，实测 ' + row.width + '，目标 ' + width);
        }
        if (han) stats.han++;
        if (b.glyph) stats.hyphens++;
        if (fit && !fit.gap && bound.cost > 0) stats.aligned++;
        stats.checked++;
      }
    }
    return lines;
  }
`;

test('混排宽度复用与整行实测的断点、评分和实际字框一致', async ({ page }) => {
  await page.route('**/paragraph/plan.js', route => route.fulfill({ contentType: 'text/javascript', body: audit }));
  await openHost(page);
  const cases = await page.evaluate(() => {
    const root = document.querySelector('#host');
    root.lang = 'en';
    const sheet = document.createElement('style');
    document.head.append(sheet);
    const sample = '我们从书里读到过许多关于 typography 的细节，真正试过才明白。<em>Latin text</em> 和汉字之间留出的距离，也影响整段的阅读节奏。';
    const long = '远山最后的积雪还没有完全融化，初春的雨就已经来了';
    const results = [];
    const hanging = { hangRight: 'all', hangLeft: true };
    const checks = [
      ['natural', 461, sample.repeat(2)],
      ['han', 320.375, long + ' <u><em>AVATAR office</em></u> 试着答复“already?” 我们又换了一行。', 'text-indent:1.25em', hanging, '', true],
      ['no han', 320.375, long + ' <u><em>AVATAR office</em></u> 试着答复“already?” 我们又换了一行。', 'text-indent:1.25em', hanging],
      ['split', 277.5, '一段<em>extra&shy;ordi&shy;nary</em>的文字再配上<b>opti&shy;cal</b> design。' + long,
        'writing-mode:vertical-rl;zoom:1.125;font-size:17px;hyphenate-character:"~"', hanging],
      ['space', 348.375, long + ' AVATAR office ' + long + '𠮷，' + sample, 'letter-spacing:.3px'],
      ['vertical', 328.25, '「第一章」' + sample + long + ' CSS ' + long, 'writing-mode:vertical-rl', hanging],
      ['vertical-lr', 272.5, '甲乙丙丁 <b>affine, optical</b> 的字距与调整。' + sample, 'writing-mode:vertical-lr', hanging],
      ['narrow', 184, '“Next?” 她说，「以下这些汉字才是第一部分。」' + sample, 'text-indent:1em', hanging],
      ['mixed styles', 321, '甲' + long + '<em>opti</em>cal <b>AV</b>ATAR' + long + ' 35% 和 19.5kg 的数字。', 'font-size:17.25px'],
      ['hard', 376, '起笔 first，接着是一行文字。<br>' + sample + 'extra&shy;ordinary 的结尾。', 'text-align:justify'],
      ['ruby', 344, long + '<ruby>漢<rt>かん</rt></ruby>字 with ruby。' + sample],
      ['first', 390, sample, '', null, 'p::first-line{font-size:.75em}'],
    ];
    function layout(html, options, reference) {
      window.widthStats = { reference, whole: 0, checked: 0, han: 0, hyphens: 0, aligned: 0 };
      root.innerHTML = '<p>' + html + '</p>';
      Katsuji.apply(root);
      Katsuji.applyHangAvoidance(root, options);
      const block = root.firstChild;
      const plan = Katsuji.measurePlannedLines(block);
      const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
      const rects = [];
      const range = document.createRange();
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        let offset = 0;
        for (const ch of node.data) {
          range.setStart(node, offset);
          offset += ch.length;
          range.setEnd(node, offset);
          const r = range.getBoundingClientRect();
          rects.push([ch, r.x, r.y, r.width, r.height]);
        }
      }
      return { ...window.widthStats, lines: plan.length, signature: JSON.stringify([plan, rects]) };
    }
    for (const [name, size, html, css = '', hangingPunctuation, pseudo = '', hanFallback = false] of checks) {
      sheet.textContent = pseudo;
      root.style.cssText = 'inline-size:' + size + 'px;line-height:1.6;' + css;
      const options = { snapToEm: false, hanFallback, hangingPunctuation };
      const before = layout(html, options, true);
      const after = layout(html, options, false);
      results.push({ name, same: before.signature === after.signature, lines: after.lines,
        checked: after.checked, before: before.whole, after: after.whole,
        han: after.han, hyphens: after.hyphens, aligned: after.aligned });
    }
    return results;
  });
  for (const c of cases) {
    expect(c.same, '几何或选行改变 ' + c.name).toBe(true);
    expect(c.lines, c.name).toBeGreaterThan(0);
    expect(c.after, c.name).toBeLessThanOrEqual(c.before);
  }
  expect(cases.some(c => c.checked > 0 && c.after < c.before), JSON.stringify(cases)).toBe(true);
  for (const key of ['han', 'hyphens', 'aligned']) {
    expect(cases.some(c => c[key] > 0), '未覆盖候选下界 ' + key).toBe(true);
  }
});

test('同段合批得到的全部自动断点与逐词查询一致，保留作者指定的软连和语言', async ({ page }) => {
  await openHost(page);
  const result = await page.evaluate(async () => {
    const { collectSource } = await import('/src/katsuji/modules/process/paragraph/source.js');
    const { annotateConstraints } = await import('/src/katsuji/modules/process/paragraph/constraints.js');
    const { createHyphenator } = await import('/src/katsuji/modules/process/hyphenation/hyphen.js');
    const block = document.createElement('p');
    block.lang = 'en-US';
    block.innerHTML = '字形 typography <i>measurement</i> hyphenation <b>representation</b> ' +
      '<span lang="de">Silbentrennung</span> <span lang="fr">bibliothèque</span> ' +
      '<span style="font-size:15.25px;letter-spacing:.3px">measurement</span> ' +
      '<span style="hyphens:none">invisible</span> o&shy;ri&shy;gi&shy;nal ' +
      'antidisestablishmentarianism'.repeat(2) + ' typography';
    document.querySelector('#host').append(block);
    await document.fonts.ready;
    const calls = [];
    function collect(custom) {
      const source = collectSource(block, {});
      const attach = Element.prototype.attachShadow;
      const probes = [];
      Element.prototype.attachShadow = function (...args) {
        probes.push(this);
        return attach.apply(this, args);
      };
      try {
        annotateConstraints(block, source, createHyphenator(custom));
        return { breaks: [...source.breaks], batches: probes.length, clean: probes.every(p => !p.isConnected) };
      } finally {
        Element.prototype.attachShadow = attach;
      }
    }
    const all = collect();
    const single = collect((word, lang, getDefaults) => {
      calls.push([word, lang]);
      return getDefaults();
    });
    return { all, single, calls };
  });
  expect(result.all.breaks).toEqual(result.single.breaks);
  expect(result.all.breaks.some(([, item]) => item.type === 'auto')).toBe(true);
  expect(result.all.clean && result.single.clean).toBe(true);
  expect(result.all.batches).toBeLessThan(result.single.batches);
  expect(result.calls.filter(([word]) => word === 'typography')).toHaveLength(1);
  expect(result.calls.some(([word]) => ['invisible', 'original'].includes(word))).toBe(false);
  expect(result.calls).toContainEqual(['Silbentrennung', 'de']);
});
