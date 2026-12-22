import { expect, test } from '@playwright/test';
import { EDGE_TOLERANCE, requireEdge } from '../support/alignment.js';
import { openHost } from '../support/host.js';
import { fixtures, profiles, modes } from '../../examples/dom-samples.js';

for (const mode of modes) for (const profile of profiles) for (const snapToEm of [true, false]) {
  const measure = snapToEm ? '整格' : '任意行长';
  test(`复杂文本 DOM 矩阵在 ${mode} ${profile.size}px 测量同一个行尾并可恢复 · ${measure}`, async ({ page }, testInfo) => {
    await openHost(page);
    const results = await page.evaluate(async ({ profile, mode, snapToEm }) => {
      const { fixtures, sampleSection, sampleOptions } = await import('/examples/dom-samples.js');
      const host = document.querySelector('#host');
      const rows = [];
      Katsuji.applyPunctPreset('default');
      Katsuji.setPunctConfig(profile.punct);
      // Keep independent specimens in small batches. No later read should
      // trigger a layout of every previously measured paragraph.
      for (let offset = 0; offset < fixtures.length; offset += 5) {
        host.replaceChildren();
        const batch = fixtures.slice(offset, offset + 5);
        for (const sample of batch) host.append(sampleSection(sample, mode, profile));
        // Give native fallback fonts used by the new DOM a paint before measuring.
        await alignment.afterPaint();
        Katsuji.apply(host);
        const saved = [...host.querySelectorAll('p')].map(p => ({
          p, original: p.cloneNode(true), authored: alignment.authoredAlignment(p),
          nodes: [...p.querySelectorAll('*')].filter(el => !el.matches('.ts-gap')),
        }));
        Katsuji.applyHangAvoidance(host, sampleOptions(profile, snapToEm));
        await alignment.afterPaint();
        for (const { p, original, nodes, authored } of saved) {
          const css = getComputedStyle(p);
          const lines = Katsuji.measurePlannedLines(p);
          const measured = alignment.plannedEdges(p, lines, {
            tightContents: true, hangStops: !!profile.hangingPunctuation, ...authored,
          });
          const visual = Katsuji.measureBlockVisualLines(p).lines;
          const clean = text => text.replace(/[\s\u00ad\u200b]/gu, '');
          const actual = visual.map(line => clean(line.text));
          const expected = lines.map(line => clean(line.text));
          const mismatch = actual.length !== expected.length || expected.some((text, i) => text !== actual[i]);
          for (const row of measured) {
            if (!mismatch) alignment.requireEdge(visual[row.i].renderedResidual,
              p.parentElement.dataset.fixture + ' 第 ' + (row.i + 1) + ' 行', row.actual, 0.03125);
          }
          rows.push({
            name: p.parentElement.dataset.fixture, mode, snapToEm, size: profile.size, ...alignment.lineCoverage(visual),
            mismatch: mismatch ? { actual, expected } : null,
            identity: nodes.every((el) => p.contains(el)), source: p.textContent === original.textContent,
            han: lines.some((line) => line.hanAdjustment > 0) || Boolean(p.querySelector('[data-ts-plan-gap-kind="han"]')),
            probes: host.querySelectorAll('[data-ts-plan-probe]').length,
            anywhere: css.lineBreak, measured,
          });
        }
        Katsuji.resetHangAdjustments(host);
        for (const [i, { p, original }] of saved.entries()) {
          const row = rows[rows.length - saved.length + i];
          row.restored = p.isEqualNode(original);
        }
        Katsuji.unrelaxBuiltinLineBreak(host);
      }
      return rows;
    }, { profile, mode, snapToEm });
    await testInfo.attach('dom-geometry', { body: JSON.stringify(results), contentType: 'application/json' });

    expect(results.map(row => row.name)).toEqual(fixtures.map(([name]) => name));
    const errors = results.filter((row) => !row.identity || !row.source || !row.restored ||
      row.han || row.probes || row.anywhere !== 'anywhere' || row.mismatch || !row.measured.length);
    expect(errors.map(({ measured, ...row }) => row), mode).toEqual([]);
  });
}

test('作者的相对定位跨行时按首尾字形量宽，行中位移和原始声明保留', async ({ page }) => {
  await openHost(page);
  const count = await page.evaluate(modes => {
    const host = document.querySelector('#host');
    const range = document.createRange();
    const { rails, requireEdge } = alignment;
    let count = 0;
    for (const mode of modes) for (const shift of [-2, 2]) for (const side of ['end', 'start', 'both']) {
      const p = document.createElement('p');
      const tag = text => '<span style="position:relative;inset-inline-start:' + shift + 'px">' + text + '</span>';
      const row = side === 'end' ? '甲' + tag('AV To') : tag('AV To') + '甲';
      p.style.cssText = 'font:20px/1.6 monospace;writing-mode:' + mode +
        ';inline-size:max-content;white-space:nowrap;text-autospace:no-autospace';
      host.replaceChildren(p);
      p.innerHTML = row;
      range.selectNodeContents(p);
      const width = rails(p).size(range.getBoundingClientRect()) + 20 / 6 + 6;
      p.style.inlineSize = width + 'px';
      p.style.removeProperty('white-space');
      p.innerHTML = side === 'both' ? tag(Array(4).fill('甲AV To').join('<wbr>')) : Array(4).fill(row).join('<wbr>');
      Katsuji.apply(host);
      const before = p.cloneNode(true);
      const author = p.querySelector('[style]');
      const inset = getComputedStyle(author).insetInlineStart;
      const id = [mode, side, shift].join(' ');
      Katsuji.applyHangAvoidance(host, { snapToEm: false, hyphenate: false, hanFallback: false });
      const plan = Katsuji.measurePlannedLines(p);
      if (plan.length !== 4 || !p.contains(author) || getComputedStyle(author).insetInlineStart !== inset) {
        throw Error(id + ' 断点或定位样式改变 ' + plan.map(line => line.text).join('/'));
      }
      alignment.plannedEdges(p, plan, { flush: true, tightContents: true, label: id });
      const rail = rails(p);
      for (const marker of p.querySelectorAll('[data-ts-plan-break]')) {
        requireEdge(rail.trailing(marker.getClientRects()[0]), id + ' 断点');
      }
      Katsuji.resetHangAdjustments(host);
      if (!before.isEqualNode(p)) throw Error(id + ' 未还原原文');
      count++;
    }
    return count;
  }, modes);
  expect(count).toBe(30);
});

test('内容行存在合法缝时，五种行内方向都在禁用汉字补白时贴齐版心', async ({ page }) => {
  await openHost(page);
  const results = await page.evaluate((modes) => {
    const host = document.querySelector('#host');
    const content = '<span>甲</span><a href="#source"><u><em>AV To</em></u></a><span>乙</span>';
    return modes.map((mode) => {
      host.innerHTML = '<p>' + Array(6).fill(content).join('<wbr>') + '</p>';
      const p = host.firstElementChild;
      const vertical = mode !== 'horizontal-tb';
      p.style.cssText = `font:20px/1.4 monospace;writing-mode:${mode};inline-size:max-content;white-space:nowrap;`;
      const range = new Range();
      range.setStartBefore(p.firstElementChild);
      range.setEndAfter(p.children[2]);
      const native = range.getBoundingClientRect()[vertical ? 'height' : 'width'];
      // The DOM contains two CJK/Western seams and one word space on each row.
      p.style.inlineSize = (native + 20 / 3 + 5.625) + 'px';
      p.style.removeProperty('white-space');
      Katsuji.apply(host);
      Katsuji.applyHangAvoidance(host, { hanFallback: false, hyphenate: false, snapToEm: false });
      const rail = alignment.rails(p);
      const bodies = [...p.querySelectorAll(':scope > a')].map(link => {
        const first = link.previousElementSibling.getBoundingClientRect();
        const last = link.nextElementSibling.getBoundingClientRect();
        return { start: rail.leading(first), end: rail.trailing(last), cross: rail.cross(first) - rail.cross(last) };
      });
      return { mode, bodies, tailGap: rail.width - native - 20 / 3, lines: Katsuji.measurePlannedLines(p), visual: Katsuji.measureBlockVisualLines(p).lines };
    });
  }, modes);
  expect(results).toHaveLength(modes.length);
  for (const { mode, lines, bodies, tailGap, visual } of results) {
    expect(lines.length, mode).toBe(6);
    expect(bodies, mode).toHaveLength(6);
    expect(visual.map(l => l.text), mode).toEqual(Array(6).fill('甲AV To乙'));
    for (const [i, line] of lines.entries()) {
      const key = mode + ' 第 ' + (i + 1) + ' 行';
      expect(line.text, key).toBe('甲AV To乙');
      expect(line.hanAdjustment, key).toBe(0);
      requireEdge(bodies[i].start, key + ' 甲');
      requireEdge(bodies[i].cross, key + ' 首尾同一行');
      if (i === 5) {
        expect(line.breakType, key).toBe('end');
        expect(line.renderedResidual, key).toBeNull();
        expect(visual[i].renderedResidual, key).toBeNull();
        expect(bodies[i].end, key).toBeGreaterThan(5);
        requireEdge(bodies[i].end, key + ' 自然末行', tailGap);
      } else {
        requireEdge(bodies[i].end, key + ' 乙');
        requireEdge(line.renderedResidual, key + ' 断点');
        requireEdge(visual[i].renderedResidual, key + ' 实际行');
      }
    }
  }
});

test('作者自定义元素可断行，重排与撤销保留原对象和作者更新', async ({ page }) => {
  await openHost(page);
  const result = await page.evaluate(() => {
    const counts = { created: 0, connected: 0, disconnected: 0, attributes: 0 };
    customElements.define('text-chip', class extends HTMLElement {
      static observedAttributes = ['data-ts-plan-probe-style'];
      constructor() { super(); counts.created++; }
      connectedCallback() { counts.connected++; }
      disconnectedCallback() { counts.disconnected++; }
      attributeChangedCallback() { counts.attributes++; }
    });
    const host = document.querySelector('#host');
    host.style.lineBreak = 'anywhere';
    host.innerHTML = `<style>#host > p > text-chip { font:italic 24px Georgia; }</style>
      <p style="font:18px Georgia;inline-size:132px">甲<text-chip><u>AV To</u> optical typography flow</text-chip>乙、office spacing。</p>`;
    const p = host.querySelector('p');
    const chip = p.querySelector('text-chip');
    const u = chip.querySelector('u');
    chip.style.textDecoration = 'underline';
    Katsuji.apply(host);
    const options = { relaxBuiltinLineBreak: false, hanFallback: false, hyphenate: false };
    Katsuji.applyHangAvoidance(host, options);
    const narrow = alignment.plannedEdges(p, Katsuji.measurePlannedLines(p));
    const inside = chip.querySelectorAll('[data-ts-plan-break]').length;
    chip.style.color = 'green';
    p.style.inlineSize = '220px';
    Katsuji.applyHangAvoidance(host, options);
    const wide = alignment.plannedEdges(p, Katsuji.measurePlannedLines(p));
    Katsuji.resetHangAdjustments(host);
    return {
      counts, inside, narrow: narrow.length, wide: wide.length,
      same: p.querySelector('text-chip') === chip && chip.querySelector('u') === u,
      text: chip.textContent, color: chip.style.color, decoration: chip.style.textDecoration,
      generated: Boolean(host.querySelector('[data-ts-plan-probe], [data-ts-plan-break]')),
    };
  });
  expect(result.counts).toEqual({ created: 1, connected: 1, disconnected: 0, attributes: 0 });
  expect(result.inside).toBeGreaterThan(0);
  expect(result.wide).toBeLessThan(result.narrow);
  expect(result.wide).toBeGreaterThan(0);
  expect(result).toMatchObject({
    same: true, text: 'AV To optical typography flow', color: 'green', decoration: 'underline', generated: false,
  });
});

test('启用最后兜底时，只有缺少普通可调缝的候选行使用汉字间补白', async ({ page }) => {
  await openHost(page);
  const count = await page.evaluate(modes => {
    const host = document.querySelector('#host');
    const { requireEdge, rails, plainAdvance } = alignment;
    const range = new Range();
    let count = 0;
    for (const mode of modes) {
      host.innerHTML = `<p style="font:20px monospace;inline-size:97px">甲乙丙丁戊己庚辛壬癸、AV To 黃玄。</p>
        <p style="font:20px monospace;inline-size:111px">甲<em>AV To</em>乙<wbr>丙<em>AV To</em>丁<wbr>戊<em>AV To</em>己</p>`;
      const [dense, flexible] = host.querySelectorAll('p');
      for (const p of [dense, flexible]) p.style.writingMode = mode;
      const text = dense.textContent;
      const widths = [1, 2, 3, 4, 5].map(n => plainAdvance(dense, text.slice(0, n)));
      Katsuji.apply(host);
      const saved = host.cloneNode(true);
      for (const snapToEm of [true, false]) for (const fallback of [false, true]) {
        const options = { snapToEm };
        if (!fallback) options.hanFallback = false;
        Katsuji.applyHangAvoidance(host, options);
        const key = [mode, snapToEm, fallback].join(' ');
        const rail = rails(dense);
        requireEdge(rail.width, key + ' 行长', snapToEm ? 80 : 97);
        const lines = Katsuji.measurePlannedLines(dense);
        const rows = alignment.plannedEdges(dense, lines, { allowHan: fallback });
        // A vertical comma needs its whole cell. The 80px case can fit
        // 3 + 4 + (3 and a comma), with at most 10px per Han gap. Other
        // fonts can fit only three glyphs per line. Check this upper bound
        // and the advance of the actual prefix, not a greedy break.
        const n = rows[0].text.length;
        if (n < 2 || n > widths.length || rows[0].text !== text.slice(0, n)) throw Error(key + ' 首行正文异常');
        const slack = rail.width - widths[n - 1];
        if (slack < -1 / 64 || slack > (n - 1) * 10 + 1 / 64) throw Error(key + ' 首行断点留下 ' + slack + 'px');
        requireEdge(rows[0].actual, key + ' 实际首行末边', fallback ? 0 : slack);
        requireEdge(rows[0].han, key + ' 首行实际补白', fallback ? slack : 0);
        const walker = document.createTreeWalker(dense, NodeFilter.SHOW_TEXT);
        const letters = [];
        while (letters.length < n && walker.nextNode()) {
          const node = walker.currentNode;
          for (let i = 0; i < node.length && letters.length < n; i++) {
            if (node.data[i] !== text[letters.length]) throw Error(key + ' 首行文字改变');
            letters.push({ node, offset: i });
          }
        }
        if (letters.length !== n) throw Error(key + ' 缺字');
        range.setStart(letters[0].node, 0);
        range.setEnd(letters[n - 1].node, letters[n - 1].offset + 1);
        requireEdge(rail.size(range.getBoundingClientRect()), key + ' 首行字幅合计', fallback ? rail.width : widths[n - 1]);
        // WebKit rounds partial ranges outwards. With no expansion the full
        // run above must retain its native advance and have no spacing boxes.
        // With expansion compare every box to the two adjacent whole glyphs.
        for (let i = 1; i < n; i++) {
          const box = dense.querySelector('[data-ts-plan-gap-kind="han"][data-ts-plan-gap="' + i + '"]');
          if (!fallback || slack <= 1 / 64) {
            if (box) throw Error(key + ' 密排行中出现汉字间距');
            continue;
          }
          if (!box) throw Error(key + ' 缺少第 ' + i + ' 处汉字间距');
          const gap = box.getBoundingClientRect();
          requireEdge(rail.size(gap), key + ' 第 ' + i + ' 处汉字间距', slack / (n - 1));
          range.selectNodeContents(letters[i - 1].node);
          requireEdge(rail.trailing(range.getBoundingClientRect()) + rail.leading(gap), key + ' 前字与缝', rail.width);
          range.selectNodeContents(letters[i].node);
          requireEdge(rail.leading(range.getBoundingClientRect()) + rail.trailing(gap), key + ' 后字与缝', rail.width);
        }
        for (const row of rows) if (row.han > 0) {
          const pairs = [...row.text.matchAll(/\p{Ideographic}(?=\p{Ideographic})/gu)].length;
          if (row.han > pairs * 10 + 1 / 64) throw Error(key + ' 汉字补白过大 ' + row.text);
          requireEdge(row.actual, row.text);
        }
        const regular = Katsuji.measurePlannedLines(flexible);
        alignment.plannedEdges(flexible, regular, { flush: true });
        if (regular.some(line => line.hanAdjustment)) throw Error(key + ' 还有可调缝时动用了汉字补白');
        Katsuji.resetHangAdjustments(host);
        Katsuji.unrelaxBuiltinLineBreak(host);
        if (!host.isEqualNode(saved)) throw Error(key + ' 复位有误');
        count++;
      }
    }
    return count;
  }, modes);
  expect(count).toBe(20);
});

test('竖排尊重直立和纵中横，整段侧转时这些字按侧转西文量', async ({ page }) => {
  await openHost(page);
  const result = await page.evaluate(() => {
    const host = document.querySelector('#host');
    const text = '甲<span style="text-orientation:upright">AV</span>乙<em>To</em>丙<span style="text-combine-upright:all">34</span>丁';
    host.innerHTML = ['vertical-rl', 'sideways-rl', 'sideways-lr'].map((mode) =>
      `<p style="font:20px Georgia;writing-mode:${mode};inline-size:300px">${text}</p>`).join('');
    Katsuji.apply(host);
    Katsuji.applyHangAvoidance(host, { hanFallback: false });
    return [...host.querySelectorAll('p')].map((p) => [...p.querySelectorAll('[data-ts-plan-gap-kind="script"]')]
      .map((space) => space.getBoundingClientRect().height));
  });
  expect(result.map((widths) => widths.length)).toEqual([2, 6, 6]);
  for (const width of result.flat()) expect(width).toBeCloseTo(20 / 6, 1);
});

test('组合缩进通过作者硬断重启，软断沿用段内缩进', async ({ page }) => {
  await openHost(page);
  const results = await page.evaluate(() => {
    const host = document.querySelector('#host');
    const segment = '甲<em>AV To</em>乙<wbr>丙<em>AV To</em>丁<wbr>戊<em>AV To</em>己';
    host.innerHTML = `<p style="font:20px monospace;inline-size:124px;text-indent:calc(4px + 5%) each-line">${segment}<br>${segment}</p>`;
    const p = host.querySelector('p');
    Katsuji.apply(host);
    const original = p.cloneNode(true);
    const authored = alignment.authoredAlignment(p);
    return [true, false].map(snap => {
      const options = { hanFallback: false, hangingPunctuation: false };
      if (!snap) options.snapToEm = false;
      Katsuji.applyHangAvoidance(host, options);
      const lines = Katsuji.measurePlannedLines(p);
      alignment.plannedEdges(p, lines, authored);
      const width = alignment.rails(p).width;
      const markerWidths = [...p.querySelectorAll('[data-ts-plan-gap="indent"]')].map(el => el.getBoundingClientRect().width);
      Katsuji.resetHangAdjustments(host);
      if (!p.isEqualNode(original)) throw Error('复位没有恢复作者行长和缩进');
      return { width, targets: lines.map(line => line.target), breaks: lines.map(line => line.breakType), markerWidths };
    });
  });
  expect(results.map(result => result.width)).toEqual([120, 124]);
  for (const { width, targets, breaks, markerWidths } of results) {
    const indent = 4 + width * 0.05;
    const afterHard = breaks.indexOf('hard') + 1;
    expect(afterHard).toBeGreaterThan(1);
    expect(targets.length).toBeGreaterThan(afterHard + 1);
    for (const [i, target] of targets.entries()) {
      requireEdge(target, width + 'px 第 ' + (i + 1) + ' 行', width - (i === 0 || i === afterHard ? indent : 0));
    }
    expect(markerWidths).toHaveLength(2);
    for (const rendered of markerWidths) requireEdge(rendered, width + 'px 缩进标记', indent);
  }
});

// Release the probe trees between isolation styles. Each case still checks
// every combination of inline content, gutter, padding and zoom.
for (const [name, markup] of [
  ['bdi dir', '<bdi dir="ltr">AV 12</bdi>'],
  ['span dir', '<span dir="ltr">AV 12</span>'],
  ['bdi', '<bdi>AV 12</bdi>'],
  ['embed', '<em style="unicode-bidi:embed">AV 12</em>'],
]) test('反向侧排中双向隔离前后的标点、图片和行内块与同文对照重合 · ' + name, async ({ page }) => {
  await openHost(page);
  const count = await page.evaluate(run => {
    const host = document.querySelector('#host');
    const inline = [
      '<span style="display:inline-block;margin-inline:2px">词</span>',
      '<img alt="江" width="13" height="16" src="data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22/%3E">',
      '<ruby>字<rt>じ</rt></ruby>',
    ];
    let count = 0;
    for (const item of inline) {
      for (const [hang, end, zoom] of [[true, 0, 1], [false, 5.375, 1], [true, 5.625, 1.125], [false, 0, 1]]) {
        const key = [run, item, hang, end, zoom].join(' ');
        const render = isolate => {
          const p = document.createElement('p');
          host.replaceChildren(p);
          p.style.cssText = 'font:18px/1.5 Georgia,serif;writing-mode:sideways-lr;inline-size:213.5px;zoom:' +
            zoom + ';padding-inline:2px ' + end + 'px;box-sizing:border-box';
          p.innerHTML = '甲' + run + '乙<em>layout flow</em>丙。后段，' + item +
            '秋，冬。漫长的句子，春去秋来。<br>春风，春风，字距，秋分。';
          const context = p.firstElementChild;
          const widget = p.children[2];
          // All characters in this specimen are LTR. Changing only the
          // isolate must leave body, punctuation and authored boxes in place.
          if (!isolate) context.style.setProperty('unicode-bidi', 'normal', 'important');
          const bidi = getComputedStyle(context).unicodeBidi;
          Katsuji.apply(host);
          const source = p.cloneNode(true);
          Katsuji.applyHangAvoidance(host, { hanFallback: false, lineBreakStrategy: 'optimal', hangingPunctuation: hang });
          if (getComputedStyle(context).unicodeBidi !== bidi || !p.contains(context) || !p.contains(widget) ||
              p.querySelector('[data-ts-plan-edge-hang="probe"]')) throw Error(key + ' 改写了作者隔离或遗留探针');
          const plan = Katsuji.measurePlannedLines(p);
          alignment.plannedEdges(p, plan, { label: key, tightContents: true });
          const rail = alignment.rails(p);
          const cells = [...p.querySelectorAll('[data-ts-plan-punct],[data-ts-plan-glyph]'), widget];
          const points = cells.map(el => {
            const box = el.getBoundingClientRect();
            return [rail.leading(box), rail.trailing(box), box.left - p.getBoundingClientRect().left];
          });
          Katsuji.resetHangAdjustments(host);
          if (!p.isEqualNode(source) || !p.contains(widget)) throw Error(key + ' 复位未恢复原标签');
          return { points, text: plan.map(l => l.text) };
        };
        const baseline = render(false);
        const result = render(true);
        if (result.points.length < 5 || result.points.length !== baseline.points.length ||
            result.text.join('|') !== baseline.text.join('|')) throw Error(key + ' 行文或盒数不同');
        for (const [i, point] of result.points.entries()) for (const [j, value] of point.entries()) {
          alignment.requireEdge(value, key + ' 盒号 ' + i + ' 坐标 ' + j, baseline.points[i][j]);
        }
        count++;
      }
    }
    return count;
  }, markup);
  expect(count).toBe(12);
});

test('DOM 样张在同一栏宽切换断字，刷新和还原后实际断点可复现', async ({ page }) => {
  await page.goto('/examples/dom.html?fixture=inline-geometry-slice&mode=horizontal-tb&profile=158.75&snap=1');
  const control = page.locator('#hyphenate');
  const read = async value => {
    await expect(page.locator('body')).toHaveAttribute('data-status', 'ready');
    await expect(control).toHaveValue(value);
    expect(new URL(page.url()).searchParams.get('hyphenate')).toBe(value === 'preset' ? null : value);
    return page.evaluate(async () => {
      const { default: Katsuji } = await import('/src/katsuji/index.js');
      const { plannedEdges, rails } = await import('/test/support/alignment.js');
      const p = document.querySelector('#host p');
      const plan = Katsuji.measurePlannedLines(p);
      const rows = plannedEdges(p, plan);
      const visual = Katsuji.measureBlockVisualLines(p).lines;
      if (visual.length !== plan.length || p.querySelector('[data-ts-plan-gap-kind="han"]')) throw Error('多断行或汉字补白');
      return {
        text: p.textContent, width: rails(p).width, marked: p.querySelectorAll('[data-ts-plan-hyphen]').length,
        breaks: visual.map(row => row.text), auto: plan.filter(line => line.breakType === 'auto').length,
        gaps: rows.map(row => row.actual),
      };
    });
  };
  const off = await read('preset');
  expect(off.auto).toBe(0);
  expect(off.marked).toBe(0);
  await control.selectOption('auto');
  const auto = await read('auto');
  expect(auto.width).toBe(off.width);
  expect(auto.text).toBe(off.text);
  expect(auto.auto).toBeGreaterThan(0);
  expect(auto.marked).toBe(auto.auto);
  expect(auto.breaks).not.toEqual(off.breaks);
  expect(Math.max(...auto.gaps)).toBeLessThan(Math.max(...off.gaps) + EDGE_TOLERANCE);
  await page.reload();
  expect(await read('auto')).toEqual(auto);
  await control.selectOption('off');
  expect(await read('off')).toEqual(off);
  await control.selectOption('preset');
  expect(await read('preset')).toEqual(off);
});

test('DOM 样张在字体或窗口变化后按新字宽重排，表格与实排一致', async ({ page }) => {
  await page.goto('/examples/dom.html?fixture=independent-boxes&mode=horizontal-tb&profile=158.75&snap=1');
  const read = async () => {
    await expect(page.locator('body')).toHaveAttribute('data-status', 'ready');
    return page.evaluate(async () => {
      const { default: Katsuji } = await import('/src/katsuji/index.js');
      const { plannedEdges, requireEdge } = await import('/test/support/alignment.js');
      const p = document.querySelector('#host p');
      const plan = Katsuji.measurePlannedLines(p);
      const rows = plannedEdges(p, plan, { tightContents: true, hangStops: false });
      const table = document.querySelector('#results').rows;
      if (table.length !== plan.length || !rows.length) throw Error('漏行');
      for (const row of rows) {
        requireEdge(parseFloat(table[row.i].cells[2].title), '表格 ' + row.text, row.actual);
      }
      return { code: p.querySelector('code').getBoundingClientRect().width, text: p.textContent };
    });
  };
  const before = await read();
  // Make the width change deterministic even on systems without web fonts.
  const rule = await page.addStyleTag({ content: '#host code { letter-spacing:1px }' });
  await page.evaluate(() => document.fonts.dispatchEvent(new Event('loadingdone')));
  const changed = await read();
  expect(changed.text).toBe(before.text);
  expect(changed.code).toBeGreaterThan(before.code + 5);
  await rule.evaluate(node => node.remove());
  await page.evaluate(() => window.dispatchEvent(new Event('resize')));
  expect(await read()).toEqual(before);
});

test('DOM 样张的两条框线、逐行读数和地址栏跟随当前排版', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/examples/dom.html?fixture=ruby&mode=vertical-rl&profile=158.75&snap=1');
  const samples = [
    ['ruby', 'vertical-rl', '158.75', true],
    ['inline-styles', 'horizontal-tb', '158.75', true],
    ['box-border-fractional', 'vertical-lr', '278.25', true],
    ['orientation', 'sideways-rl', '213.5', false],
    ['zoom-selector', 'sideways-lr', '213.5', true],
  ];
  let short = 0;
  for (const [i, sample] of samples.entries()) {
    if (i > 0) await page.evaluate(([name, mode, profile, snap]) => {
      const select = id => document.getElementById(id);
      select('fixture').value = name;
      select('mode').value = mode;
      select('profile').value = profile;
      select('snap').checked = snap;
      select('fixture').dispatchEvent(new Event('change', { bubbles: true }));
    }, sample);
    await page.waitForFunction(() => ['ready', 'error'].includes(document.body.dataset.status));
    const result = await page.evaluate(async () => {
      if (document.body.dataset.status !== 'ready') throw Error(document.getElementById('readout').textContent);
      const { plannedEdges, rails, requireEdge } = await import('/test/support/alignment.js');
      const { default: Katsuji } = await import('/src/katsuji/index.js');
      window.Katsuji = Katsuji;
      const p = document.querySelector('#host p');
      const { writingMode } = getComputedStyle(p);
      const plan = Katsuji.measurePlannedLines(p);
      const rows = plannedEdges(p, plan, { tightContents: true });
      const rail = rails(p);
      const point = name => {
        const { left, top } = document.querySelector('#guide .' + name).getBoundingClientRect();
        return new DOMRect(left, top, 0, 0);
      };
      requireEdge(rail.leading(point('first')), writingMode + ' 起边虚线');
      requireEdge(rail.trailing(point('last')), writingMode + ' 末边虚线');
      const labels = document.querySelectorAll('#results tr');
      const gaps = [...document.querySelectorAll('#guide .gap')];
      if (labels.length !== plan.length) throw Error('读数行数不符');
      const horizontal = writingMode === 'horizontal-tb';
      const checked = new Set(rows.map(row => row.i));
      const summary = document.querySelector('#readout');
      function check() {
        let n = 0, peak = 0, line = 0;
        for (const [i, tr] of labels.entries()) {
          if (checked.has(i)) continue;
          const cell = tr.lastElementChild;
          if (cell.textContent !== '自然收尾' || cell.title || cell.classList.contains('warn')) {
            throw Error('自然收尾显示错误 ' + (i + 1));
          }
        }
        for (const row of rows) {
          const cell = labels[row.i].lastElementChild;
          if (!cell.title.endsWith(' px')) throw Error('缺少读数 ' + row.text);
          const value = parseFloat(cell.title);
          requireEdge(value, row.text, row.actual);
          const unfilled = Math.abs(row.actual) >= 0.05;
          const display = unfilled ? value.toFixed(2) : value === 0 ? '0' : '≈0';
          if (cell.textContent !== display || cell.classList.contains('warn') !== unfilled) {
            throw Error('偏差显示错误 ' + row.text);
          }
          if (!unfilled) continue;
          if (Math.abs(value) > Math.abs(peak)) {
            peak = value;
            line = row.i + 1;
          }
          const mark = gaps[n++];
          if (!mark?.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) {
            throw Error('缺口红线不可见 ' + row.text);
          }
          const gap = mark.getBoundingClientRect();
          requireEdge(rail.size(gap), row.text + ' 缺口长度', row.actual);
          requireEdge(rail.trailing(gap), row.text + ' 缺口终点');
          requireEdge(horizontal ? gap.bottom : gap.left, row.text + ' 缺口所在行', row.crossEdge);
        }
        if (n !== gaps.length) throw Error('多出标记');
        const worst = rows.reduce((max, row) => Math.max(max, Math.abs(row.actual)), 0);
        const label = summary.querySelector('.worst');
        if (worst >= 0.05) {
          requireEdge(Math.abs(peak), '最大行尾偏差', worst);
          if (!label?.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) ||
              label.textContent !== '最大偏差在第 ' + line + ' 行（' + peak.toFixed(2) + 'px）') {
            throw Error('最大偏差显示错误');
          }
        } else if (label) throw Error('已贴边的段落不应提示缺口');
      }
      check();
      const errors = [];
      if (gaps.length) {
        const mark = gaps[0];
        const cell = labels[rows.find(row => Math.abs(row.actual) >= 0.05).i].lastElementChild;
        const perturb = (target, key, value) => {
          const before = target[key];
          target[key] = value;
          try { check(); } catch (error) { errors.push(error.message); }
          finally { target[key] = before; }
        };
        perturb(mark.style, 'transform', horizontal ? 'translateY(1px)' : 'translateX(1px)');
        perturb(mark.style, 'opacity', '0');
        perturb(cell, 'textContent', '0');
        perturb(summary.querySelector('.worst'), 'textContent', '最大偏差在第 1 行（0.00px）');
        check();
      }
      const viewport = document.querySelector('.viewport').getBoundingClientRect();
      const bounds = p.getBoundingClientRect();
      const rightToLeft = writingMode.endsWith('-rl');
      const margin = rightToLeft ? viewport.right - bounds.right : bounds.left - viewport.left;
      if (margin < 15.9) throw Error('首行外沿不足 ' + margin);
      const values = new URLSearchParams(location.search);
      return {
        n: gaps.length, errors, width: document.documentElement.scrollWidth,
        current: [p.parentNode.dataset.fixture, writingMode, values.get('profile'), values.get('snap') === '1'],
        address: [values.get('fixture'), values.get('mode')],
      };
    });
    expect(result.current).toEqual(sample);
    expect(result.address).toEqual(sample.slice(0, 2));
    expect(result.width).toBeLessThanOrEqual(390);
    if (result.n) expect(result.errors).toEqual([
      expect.stringContaining('缺口所在行'), expect.stringContaining('缺口红线不可见'), expect.stringContaining('偏差显示错误'),
      expect.stringContaining('最大偏差显示错误'),
    ]);
    short += result.n;
  }
  expect(short).toBeGreaterThan(0);
});

test('等宽等样式的文本分散到多个节点后，断点和实际行边保持不变', async ({ page }) => {
  await openHost(page);
  const pairs = await page.evaluate(async () => {
    const { profiles, sampleOptions } = await import('/examples/dom-samples.js');
    const host = document.querySelector('#host');
    const text = '活字与 printing types，合计 12.5%。印刷用纸（paper stock）和装订。';
    const result = [];
    for (const mode of ['horizontal-tb', 'vertical-rl']) for (const profile of profiles) {
      Katsuji.applyPunctPreset('default');
      Katsuji.setPunctConfig(profile.punct);
      const plain = document.createElement('p');
      plain.lang = 'en';
      // Isolate segmentation from changes to shaping at inline boundaries.
      plain.style.cssText = 'font:18px/1.5 monospace;font-kerning:none;font-variant-ligatures:none';
      plain.style.writingMode = mode;
      plain.style.inlineSize = profile.size + 'px';
      plain.textContent = text;
      const split = plain.cloneNode(false);
      for (const chunk of text.match(/.{1,3}/gu)) {
        const span = document.createElement('span');
        span.textContent = chunk;
        split.append(span);
      }
      host.replaceChildren(plain, split);
      await alignment.afterPaint();
      Katsuji.apply(host);
      Katsuji.applyHangAvoidance(host, sampleOptions(profile, true));
      await alignment.afterPaint();
      const read = p => {
        const lines = Katsuji.measurePlannedLines(p);
        const edges = alignment.plannedEdges(p, lines, { tightContents: true, hangStops: !!profile.hangingPunctuation });
        const visual = Katsuji.measureBlockVisualLines(p).lines;
        return { breaks: lines.map(l => [l.text, l.breakType, l.hyphen]), text: visual.map(l => l.text),
          distances: edges.flatMap(row => [row.start, row.actual]) };
      };
      result.push({ mode, size: profile.size, plain: read(plain), split: read(split) });
      Katsuji.resetHangAdjustments(host);
    }
    return result;
  });
  for (const { mode, size, plain, split } of pairs) {
    const label = mode + ' ' + size;
    expect(split.breaks, label).toEqual(plain.breaks);
    expect(split.text, label).toEqual(plain.text);
    expect(split.distances.length, label).toBe(plain.distances.length);
    split.distances.forEach((distance, i) => requireEdge(distance, label, plain.distances[i]));
  }
});
