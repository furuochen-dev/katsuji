import { expect, test } from '@playwright/test';
import { cjkModes } from '../support/cjk-samples.js';
import { requireEdge } from '../support/alignment.js';
import { openExactHost, openHost } from '../support/host.js';

test('源码换行和缩进不抬高行框，作者保留的空行仍占一行', async ({ page }) => {
  await openHost(page);
  const results = await page.evaluate(() => {
    const host = document.querySelector('#host');
    const range = new Range();
    const rows = [];
    const lead = 36;
    for (const mode of ['horizontal-tb', 'vertical-rl', 'vertical-lr']) {
      const vertical = mode !== 'horizontal-tb';
      for (const [html, whiteSpace = 'normal', blank = false] of [
        ['\n    春风到，<em>Type</em> 乙。\n   '],
        ['甲\n  英文\n\n   word\n  phrase\n   乙'],
        ['first\n   second\n   third\n  fourth'],
        ['\n  甲<em>\n </em><a>alpha beta</a>乙<br>\n  丙丁\n\n '],
        ['甲A<br><br>乙B', 'normal', true],
        ['甲A\n\n乙B', 'pre-line', true],
      ]) {
        const p = document.createElement('p');
        host.replaceChildren(p);
        p.style.cssText = 'margin:0;font:18px/' + lead + 'px serif;inline-size:134px;writing-mode:' +
          mode + ';white-space:' + whiteSpace;
        p.innerHTML = html;
        const text = p.textContent;
        Katsuji.apply(host);
        const original = p.innerHTML;
        Katsuji.applyHangAvoidance(host, { hanFallback: false, hyphenate: false });
        const planned = Katsuji.measurePlannedLines(p);
        alignment.plannedEdges(p, planned, { allowShort: true });
        const box = p.getBoundingClientRect();
        const size = vertical ? box.width : box.height;
        // A zero-size inline block can displace every glyph on its line.
        // Count physical line boxes as well as the lines containing letters.
        const seen = [];
        for (const item of Katsuji.flattenParagraph(p)) {
          if (item.type !== 'char' || !item.ch.trim()) continue;
          range.setStart(item.node, item.offset);
          range.setEnd(item.node, item.offset + item.ch.length);
          const r = range.getBoundingClientRect();
          const mid = vertical ? (r.left + r.right) / 2 : (r.top + r.bottom) / 2;
          const pos = mode === 'vertical-rl' ? box.right - mid : mid - (vertical ? box.left : box.top);
          const line = Math.floor(pos / lead);
          seen[line] = (seen[line] || '') + item.ch;
        }
        const expected = planned.map(line => line.text.replace(/\s/g, ''));
        const preserved = text === p.textContent;
        Katsuji.resetHangAdjustments(host);
        rows.push({ mode, html, blank, size, lead, expected, preserved, restored: original === p.innerHTML,
          actual: Array.from(seen, line => line || '') });
      }
    }
    return rows;
  });
  expect(results).toHaveLength(18);
  for (const { mode, html, blank, size, lead, expected, actual, preserved, restored } of results) {
    const key = mode + ' ' + JSON.stringify(html);
    expect(expected.length, key).toBeGreaterThan(0);
    if (blank) expect(expected, key).toEqual(['甲A', '', '乙B']);
    expect(Math.abs(size - lead * expected.length), key).toBeLessThan(0.1);
    expect(actual, key).toEqual(expected);
    expect(preserved && restored, key).toBe(true);
  }
});

test('页面统一设置 span 字体、缩放、盒模型或伪元素时，实际断点、断字符和字距不变', async ({ page }) => {
  await openHost(page);
  const results = await page.evaluate(() => {
    const host = document.querySelector('#host');
    const rules = document.createElement('style');
    document.head.append(rules);
    const range = new Range();
    const rows = [];
    for (const mode of ['horizontal-tb', 'vertical-rl', 'vertical-lr', 'sideways-rl', 'sideways-lr']) {
      const vertical = mode !== 'horizontal-tb';
      const cross = vertical ? 'left' : 'top';
      const advance = vertical ? 'height' : 'width';
      const thickness = vertical ? 'width' : 'height';
      for (const [width, html] of [
        [165.375, '甲<em>English</em> 乙丙丁，<a>typog&shy;raphy office</a> 书上、标题，结束。'],
        [100, '中文<a>prefix&shy;suffix</a>'],
        [173.125, '春风过，桥下流水清。两岸青山，远近可见。'],
      ]) {
        function render(css) {
          rules.textContent = css;
          const p = document.createElement('p');
          p.style.cssText = 'font:20px/36px monospace;writing-mode:' + mode + ';inline-size:' + width + 'px';
          p.innerHTML = html;
          host.replaceChildren(p);
          Katsuji.apply(host);
          const original = p.innerHTML;
          Katsuji.applyHangAvoidance(host, { hanFallback: false, hyphenate: false });
          // Equally misplaced renders would have identical coordinates.
          // Check both against their own rails before comparing them.
          const lines = Katsuji.measurePlannedLines(p);
          let expected = lines;
          if (html.includes('&shy;')) {
            alignment.plannedEdges(p, lines);
          } else {
            // The hostile CSS also targets a synthetic wrapper around the
            // text. Use the original glyphs directly for these dense rows.
            expected = alignment.liveEdges(p);
            for (const row of expected) {
              alignment.requireEdge(row.start, row.text + ' 行首');
              if (!row.checked) continue;
              alignment.requireEdge(row.gap, row.text + ' 正文');
              alignment.requireEdge(row.edge, row.text + ' 行尾');
            }
          }
          const plan = expected.map(line => line.text.replace(/[\s\u00ad]/gu, ''));
          // Read every original glyph independently of the line markers.
          const box = p.getBoundingClientRect();
          const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
          const actual = [];
          const positions = [];
          let previous;
          while (walker.nextNode()) {
            const node = walker.currentNode;
            for (let i = 0; i < node.length; i++) {
              if (/[\s\u00ad]/u.test(node.data[i])) continue;
              range.setStart(node, i);
              range.setEnd(node, i + 1);
              const r = range.getBoundingClientRect();
              const center = r[cross] + r[thickness] / 2;
              if (previous == null || Math.abs(center - previous) > 18) actual.push('');
              previous = center;
              actual[actual.length - 1] += node.data[i];
              positions.push([r.left - box.left, r.top - box.top]);
            }
          }
          const hyphens = [...p.querySelectorAll('[data-ts-plan-hyphen]')]
            .map(el => el.getBoundingClientRect()[advance]);
          const styles = [...p.querySelectorAll('span')].map(el => {
            const s = getComputedStyle(el);
            return [s.color, s.visibility, s.opacity, s.fontSize, s.letterSpacing, s.wordSpacing, s.zoom];
          });
          Katsuji.resetHangAdjustments(host);
          return { actual, plan, positions, hyphens, styles, size: box[thickness], restored: original === p.innerHTML };
        }
        const baseline = render('');
        for (const css of [
          '#host p span:empty {display:none!important} #host p span::after {content:none!important;white-space:normal!important}',
          '#host p span {display:inline-block;white-space:normal} #host p span::after {content:"!"} #host p span::before {content:"?"}',
          '#host p span {font:italic 13px/1.7 Times!important;letter-spacing:1.25px!important;word-spacing:2.4px!important}',
          '#host p span {border:1px solid!important;padding-inline:1px!important;margin-inline:.1em .3em!important}',
          '#host p span {zoom:1.125!important;position:relative!important;inset-inline-start:2px!important}',
          '#host p span {display:block!important;white-space:nowrap!important;text-align:center!important;text-indent:1em!important}',
          '#host p span {inline-size:2em;box-sizing:border-box;max-width:200px;min-width:6px}',
          '#host p span {opacity:.25;visibility:hidden;transform:translateY(2px);color:red}',
          '#host p span {display:contents!important}',
        ]) rows.push({ mode, html, css, baseline, result: render(css) });
      }
    }
    return rows;
  });
  expect(results).toHaveLength(135);
  for (const { mode, html, css, baseline, result } of results) {
    const key = [mode, html, css].join(' ');
    expect(result.actual.length, key).toBeGreaterThan(1);
    expect(result.actual, key).toEqual(baseline.plan);
    if (html.includes('prefix')) expect(result.hyphens[0], key).toBeGreaterThan(0);
    expect(result.restored, key).toBe(true);
    expect(result, key).toEqual(baseline);
  }
});

test('保留作者 span 的字号、字距、颜色和边框，内部的临时盒不重复套用', async ({ page }) => {
  await openHost(page);
  const rows = await page.evaluate(() => {
    const host = document.querySelector('#host');
    const rules = document.createElement('style');
    document.head.append(rules);
    const rows = [];
    for (const mode of ['horizontal-tb', 'vertical-rl', 'vertical-lr', 'sideways-rl', 'sideways-lr']) {
      for (const width of [200.5, 251.25]) {
        const render = selector => {
          rules.textContent = '#host p ' + selector + ' {font-size:112.5%;font-style:italic;zoom:1.125;' +
            'letter-spacing:.025em;word-spacing:.08em;font-kerning:normal;color:#225577!important;' +
            'border-inline:1px solid;padding-inline:2px;text-decoration:underline}';
          const p = document.createElement('p');
          host.replaceChildren(p);
          p.style.cssText = 'font:18px/1.8 Georgia,serif;writing-mode:' + mode + ';inline-size:' + width + 'px';
          p.innerHTML = '甲<span class="author">春风，AV To 字形。</span>乙，<span class="author">' +
            '印刷，office work，<em>To</em>。</span>春风又绿江南岸。';
          const authors = [...p.querySelectorAll('.author')];
          const styles = () => authors.map(el => {
            const css = getComputedStyle(el);
            return [css.fontSize, css.zoom, css.color, css.letterSpacing, css.wordSpacing,
              css.borderInlineStartWidth, css.paddingInlineEnd, css.textDecorationLine];
          });
          const before = styles();
          Katsuji.apply(host);
          const original = p.cloneNode(true);
          Katsuji.applyHangAvoidance(host, { hanFallback: false });
          const lines = Katsuji.measurePlannedLines(p);
          alignment.plannedEdges(p, lines, { tightContents: true });
          const after = styles();
          const cells = [...p.querySelectorAll('.author [data-ts-plan-glyph]')].map(glyph => {
            const css = getComputedStyle(glyph);
            const rect = glyph.getBoundingClientRect();
            return [css.color, css.fontSize, css.zoom, css.borderInlineStartWidth, css.paddingInlineEnd,
              rect.left, rect.top, rect.width, rect.height];
          });
          const text = Katsuji.measureBlockVisualLines(p).lines.map(row => row.text);
          Katsuji.resetHangAdjustments(host);
          if (!p.isEqualNode(original) || authors.some(el => !p.contains(el))) throw Error(mode + ' 作者节点未还原');
          return { before, after, text, cells };
        };
        rows.push({ mode, width, specific: render('.author'), generic: render('span') });
      }
    }
    return rows;
  });
  expect(rows).toHaveLength(10);
  for (const { mode, width, specific, generic } of rows) {
    const key = mode + ' ' + width;
    expect(generic, key).toEqual(specific);
    expect(generic.after, key).toEqual(generic.before);
    expect(generic.cells.length, key).toBeGreaterThan(0);
    for (const cell of generic.cells) {
      expect(cell.slice(0, 5), key).toEqual(['rgb(34, 85, 119)', generic.before[0][0], '1', '0px', '0px']);
    }
  }
});

test('混排在子像素宽度临界值只按选定的断点换行', async ({ page }) => {
  await openExactHost(page);
  const rows = await page.evaluate(() => {
    const host = document.querySelector('#host');
    const probes = [];
    const sample = '甲<em lang="en">AV To</em>乙';
    const range = new Range();
    for (const mode of ['horizontal-tb', 'vertical-rl', 'vertical-lr', 'sideways-lr']) {
      const vertical = mode !== 'horizontal-tb';
      const cross = (r) => vertical ? (r.left + r.right) / 2 : (r.top + r.bottom) / 2;
      for (const style of [
        'font:17.35px/30px Georgia,serif;letter-spacing:0.13px;word-spacing:0.19px',
        'font:19.6px/30px monospace;letter-spacing:-0.11px;padding-inline:2.375px 3.125px;border-inline:1px solid',
      ]) {
        host.innerHTML = '<p>' + sample + '</p>';
        const template = host.firstElementChild;
        template.style.cssText = style + ';writing-mode:' + mode + ';inline-size:max-content';
        range.selectNodeContents(template);
        const width = range.getBoundingClientRect()[vertical ? 'height' : 'width'];
        const em = parseFloat(getComputedStyle(template).fontSize);
        for (const delta of [-0.25, -0.0625, -1 / 64, 0, 1 / 64, 0.0625, 0.25, 4.125]) {
          const p = template.cloneNode(false);
          p.innerHTML = Array(5).fill(sample).join('<wbr>');
          p.style.inlineSize = (width + em / 3 + delta) + 'px';
          host.replaceChildren(p);
          Katsuji.apply(host);
          Katsuji.applyHangAvoidance(host, { hanFallback: false, hyphenate: false });
          const lines = Katsuji.measurePlannedLines(p);
          alignment.plannedEdges(p, lines, { label: [mode, em, delta].join(' ') });
          const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
          const glyphs = [];
          let source = 0;
          while (walker.nextNode()) {
            const node = walker.currentNode;
            // A wbr consumes one position in the planner's logical stream.
            if (node.nodeName === 'WBR') source++;
            if (node.nodeType !== Node.TEXT_NODE) continue;
            for (let i = 0; i < node.length; i++, source++) {
              if (/\s/.test(node.data[i])) continue;
              range.setStart(node, i);
              range.setEnd(node, i + 1);
              glyphs.push({ source, cross: cross(range.getBoundingClientRect()) });
            }
          }
          const observed = lines.map((line) => {
            const glyphCenters = glyphs.filter(({ source }) => source >= line.sourceStart && source < line.sourceEnd)
              .map((glyph) => glyph.cross);
            return {
              center: glyphCenters[0], spread: Math.max(...glyphCenters) - Math.min(...glyphCenters),
              count: glyphCenters.length,
            };
          });
          probes.push({ mode, delta, em, observed, articleTextIntact: p.textContent === '甲AV To乙'.repeat(5),
            lineBreak: getComputedStyle(p).lineBreak, wraps: getComputedStyle(p).textWrapMode });
        }
      }
    }
    return probes;
  });
  expect(rows).toHaveLength(64);
  for (const { mode, delta, em, observed, articleTextIntact, lineBreak, wraps } of rows) {
    const context = `${mode}, ${em}px, 栏宽差 ${delta}px`;
    expect.soft(articleTextIntact, context).toBe(true);
    expect.soft(lineBreak, context).toBe('anywhere');
    expect.soft(wraps, context).toBe('nowrap');
    expect.soft(observed.length, context).toBeGreaterThanOrEqual(5);
    expect.soft(observed.reduce((sum, line) => sum + line.count, 0), context).toBe(30);
    for (let i = 0; i < observed.length; i++) {
      const line = observed[i];
      expect.soft(line.spread, context).toBeLessThan(12);
      if (i > 0) {
        const step = Math.abs(line.center - observed[i - 1].center);
        expect.soft(step, context).toBeGreaterThan(17);
        expect.soft(step, context).toBeLessThan(43);
      }
      expect.soft(line.count, context).toBeGreaterThan(0);
    }
  }
});

test('270 px 竖排样张里的逗号字身不侵入后一个汉字', async ({ page }) => {
  await page.setViewportSize({ width: 1260, height: 1100 });
  await page.goto('/examples/mixed.html');
  await page.waitForFunction(() => window.__typesetReady);
  await page.evaluate(() => {
    window.__typesetReady = false;
    document.querySelector('#hang').checked = true;
    const measure = document.querySelector('#measure');
    measure.value = '270';
    measure.dispatchEvent(new Event('input'));
  });
  await page.waitForFunction(() => window.__typesetReady);
  const marks = await page.locator('.vertical p').evaluate(async (p) => {
    const alignment = await import('/test/support/alignment.js');
    await alignment.afterPaint();
    const plan = window.plannedLines()[[...document.querySelectorAll('.paper p')].indexOf(p)];
    alignment.plannedEdges(p, plan);
    const range = new Range();
    const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
    const runs = [];
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (node.data.trim()) runs.push(node);
    }
    // The punctuation box splits the text. Measure the adjacent complete
    // fragments, since WebKit can round a single glyph outwards.
    const edge = (node, first) => {
      range.selectNodeContents(node);
      const rects = [...range.getClientRects()];
      return first ? rects[0] : rects.at(-1);
    };
    const center = box => (box.left + box.right) / 2;
    return runs.flatMap((node, i) => {
      if (node.data !== '，') return [];
      const text = runs[i - 1].data.at(-1) + node.data + runs[i + 1].data[0];
      const glyph = node.parentElement;
      const cell = glyph.closest('[data-ts-plan-punct]');
      const read = () => {
        const mark = edge(node, true);
        const before = edge(runs[i - 1], false);
        const after = edge(runs[i + 1], true);
        return { previousColumn: center(before) - center(mark), nextColumn: center(after) - center(mark),
          leading: mark.top - before.bottom, trailing: after.top - mark.bottom, box: cell.getBoundingClientRect().top };
      };
      const real = read();
      const saved = glyph.style.cssText;
      let ahead, behind;
      try {
        glyph.style.setProperty('position', 'relative', 'important');
        glyph.style.setProperty('inset-inline-start', -(real.leading + 1) + 'px', 'important');
        ahead = read();
        glyph.style.setProperty('inset-inline-start', (real.trailing + 1) + 'px', 'important');
        behind = read();
      } finally {
        glyph.style.cssText = saved;
      }
      return [{ text, interior: plan.some(line => line.text.includes(text)), real, ahead, behind }];
    });
  });
  expect(marks.map(mark => mark.text)).toEqual(['中，有', 'C，可']);
  for (const { text, interior, real, ahead, behind } of marks) {
    expect(interior, text).toBe(true);
    requireEdge(real.previousColumn, text + ' 前字同列');
    requireEdge(real.nextColumn, text + ' 后字同列');
    expect(real.leading, text).toBeGreaterThan(-0.05);
    expect(real.trailing, text).toBeGreaterThan(-0.05);
    requireEdge(ahead.box, text + ' 标点外框', real.box);
    requireEdge(behind.box, text + ' 标点外框', real.box);
    requireEdge(ahead.leading, text + ' 故意压住前字', -1);
    requireEdge(behind.trailing, text + ' 故意压住后字', -1);
  }
});

test('长行中多条词间缝的亚像素取整不累积到行尾', async ({ page }) => {
  await openExactHost(page);
  const result = await page.evaluate(() => {
    const p = document.createElement('p');
    p.style.cssText = 'font:20px monospace;inline-size:max-content;white-space:nowrap';
    document.querySelector('#host').appendChild(p);
    const prefix = Array(25).fill('a').join(' ');
    p.textContent = prefix;
    const width = p.getBoundingClientRect().width;
    p.style.whiteSpace = 'normal';
    p.textContent = prefix + ' ' + 'z'.repeat(24);
    Katsuji.apply(p);
    const rows = [];
    for (const offset of [0.05, 0.08, 0.125, 0.175, 0.3, 0.5]) {
      p.style.inlineSize = width + offset + 'px';
      Katsuji.applyHangAvoidance(p, { hanFallback: false, hyphenate: false });
      const plan = Katsuji.measurePlannedLines(p);
      alignment.plannedEdges(p, plan);
      const [first] = plan;
      const mark = p.querySelector('[data-ts-plan-break]').getClientRects()[0];
      const actual = p.getBoundingClientRect().right - mark.right;
      rows.push({ words: first.text.split(' ').length, planned: first.residual, actual, offset });
    }
    return rows;
  });
  expect(result).toHaveLength(6);
  for (const { words, planned, actual, offset } of result) {
    expect(words).toBeGreaterThanOrEqual(23);
    expect(planned).toBeCloseTo(0, 4);
    expect(Math.abs(actual), 'offset ' + offset).toBeLessThan(0.025);
  }
});

test('缩放后的固定断点仍落在实际正文边，作者的链接、软连字符和 Ruby 不多折一行', async ({ page }) => {
  await openHost(page);
  const report = await page.evaluate(() => {
    const host = document.querySelector('#host');
    const result = [];
    for (const mode of ['horizontal-tb', 'vertical-rl', 'vertical-lr']) {
      const cross = mode === 'horizontal-tb' ? 'top' : 'left';
      const range = new Range();
      for (const [outer, inner] of [[1, 0.9], [1, 1.25], [1.125, 0.85]]) {
        for (const size of [185.375, 242.015625, 319.5]) {
          host.style.cssText = 'zoom:' + outer + ';writing-mode:' + mode;
          const p = document.createElement('p');
          p.style.cssText = 'margin:0;inline-size:' + size + 'px;zoom:' + inner +
            ';font:17.375px/36px Georgia,serif;padding-inline:2.25px 3.625px;box-sizing:border-box';
          p.innerHTML = '春风过，<a href="#word" lang="en">inter&shy;oper&shy;ability and print</a>。' +
            '再读<ruby>字<rt>じ</rt></ruby>形，<em lang="en">type, kerning and rhythm</em>。又见故人。';
          host.replaceChildren(p);
          Katsuji.apply(host);
          const source = p.innerHTML;
          Katsuji.applyHangAvoidance(host, { hangingPunctuation: true, hanFallback: false });
          const zoom = p.currentCSSZoom;
          const lines = Katsuji.measurePlannedLines(p);
          const residuals = alignment.plannedEdges(p, lines, { label: [mode, outer, inner, size].join(' ') });
          const observed = [];
          let last;
          for (const item of Katsuji.flattenParagraph(p)) {
            if (item.type !== 'char' || /[\s\u00ad]/.test(item.ch)) continue;
            range.setStart(item.node, item.offset);
            range.setEnd(item.node, item.offset + item.ch.length);
            const r = range.getBoundingClientRect();
            const middle = (r[cross] + r[mode === 'horizontal-tb' ? 'bottom' : 'right']) / 2;
            if (last == null || Math.abs(middle - last) > 16 * zoom) observed.push('');
            observed[observed.length - 1] += item.ch;
            last = middle;
          }
          const expected = lines.map(l => l.text.replace(/\s/g, ''));
          Katsuji.resetHangAdjustments(host);
          result.push({ mode, outer, inner, size, expected, observed, residuals, clean: p.innerHTML === source });
        }
      }
    }
    return result;
  });
  expect(report).toHaveLength(27);
  for (const { mode, outer, inner, size, expected, observed, residuals, clean } of report) {
    const key = [mode, outer, inner, size].join(' ');
    expect(clean, key).toBe(true);
    expect(expected.length, key).toBeGreaterThan(1);
    expect(observed, key).toEqual(expected);
    expect(residuals.length, key).toBeGreaterThanOrEqual(observed.length - 1);
    for (const row of residuals) {
      requireEdge(row.start, key + ' 首字');
      requireEdge(row.actual, key + ' 实际行尾', row.expected);
    }
  }
});

test('多处标点收窄时累计取整，不能把整行挤过正文边', async ({ page }) => {
  await openExactHost(page);
  const results = await page.evaluate(() => {
    const host = document.querySelector('#host');
    const sample = '山，水，'.repeat(7) + 'ink';
    const tail = '庚辛壬癸子丑寅卯辰巳午未申酉';
    const p = document.createElement('p');
    host.replaceChildren(p);
    p.style.cssText = 'font-size:18px;inline-size:max-content';
    p.textContent = sample;
    const width = p.getBoundingClientRect().width;
    p.innerHTML = sample + '<wbr><span style="white-space:nowrap">' + tail + '</span>';
    Katsuji.apply(host);
    const rows = [];
    for (const delta of [0.125, 0.18, 0.25, 0.29, 0.4, 0.625, 0.75, 1.25, 2.75, 3.1, 5.125, 9.125, 10.375]) {
      p.style.inlineSize = (width - delta) + 'px';
      Katsuji.applyHangAvoidance(host, { lineBreakStrategy: 'local', hang: { strategyDecider: () => 'pull' },
        hanFallback: false });
      const plan = Katsuji.measurePlannedLines(p);
      alignment.plannedEdges(p, plan, { flush: true });
      const [line] = plan;
      const mark = p.querySelector('[data-ts-plan-break]').getClientRects()[0];
      const actual = p.getBoundingClientRect().right - mark.right;
      const visual = Katsuji.measureBlockVisualLines(p).lines.map(l => l.text);
      rows.push({ delta, actual, expected: [sample, tail], visual, adjustment: line.adjustment, planned: line.residual });
    }
    return rows;
  });
  expect(results).toHaveLength(13);
  for (const { visual, expected, adjustment, planned, actual, delta } of results) {
    expect(visual).toEqual(expected);
    expect(adjustment).toBeLessThan(0);
    expect(planned).toBeCloseTo(0, 4);
    expect(Math.abs(actual), '压缩 ' + delta + 'px').toBeLessThan(0.025);
  }
});

test('交界缝最后可以放宽到方块字的一格，超过一格回到自然宽度', async ({ page }) => {
  await openExactHost(page);
  const count = await page.evaluate(modes => {
    const host = document.querySelector('#host');
    const { rails, requireEdge } = alignment;
    let count = 0;
    for (const mode of modes) for (const zoom of [1, 1.125]) {
      const p = document.createElement('p');
      host.style.cssText = 'width:auto;writing-mode:' + mode + ';zoom:' + zoom;
      p.style.cssText = 'font:30px/1.6 Georgia,serif;inline-size:max-content;text-autospace:no-autospace';
      p.innerHTML = '<span style="font-size:24px">中</span><b>AV</b><span style="white-space:nowrap">天地</span>';
      host.replaceChildren(p);
      // The engine can insert the gap inside the second element. Its
      // bounding box includes that space, the original glyph range does not.
      const [square, latin] = [...p.children].map(el => el.firstChild);
      const range = new Range();
      const rect = text => {
        range.selectNodeContents(text);
        return range.getBoundingClientRect();
      };
      const native = rails(p);
      const textWidth = native.size(rect(square)) + native.size(rect(latin));
      Katsuji.apply(host);
      for (const wanted of [20, 24, 25]) {
        const key = [mode, zoom, wanted].join(' ');
        p.style.inlineSize = textWidth + wanted + 'px';
        const authored = p.cloneNode(true);
        Katsuji.applyHangAvoidance(host, { hanFallback: false });
        const lines = Katsuji.measurePlannedLines(p);
        const visual = Katsuji.measureBlockVisualLines(p).lines;
        for (const rows of [lines, visual]) {
          if (rows.length !== 2 || rows[0].text !== '中AV' || rows[1].text !== '天地') throw Error(key + ' 分行有误');
        }
        const rail = rails(p);
        const gap = rail.leading(rect(latin)) + rail.trailing(rect(square)) - rail.width;
        const expected = wanted <= 24 ? wanted : 4;
        requireEdge(rail.leading(rect(square)), key + ' 首字');
        requireEdge(gap, key + ' 实际交界缝', expected);
        requireEdge(rail.trailing(rect(latin)), key + ' 末字', wanted - expected);
        requireEdge(visual[0].renderedResidual, key + ' 行尾读数', wanted - expected);
        requireEdge(lines[0].wideSpace, key + ' 最后一档', Math.max(0, expected - 17));
        requireEdge(lines[0].hanAdjustment, key + ' 汉字补白');
        alignment.plannedEdges(p, lines);
        // Even a physically flush line must not hide an incorrect report of
        // how far the text space was extended.
        const wrong = [{ ...lines[0], wideSpace: lines[0].wideSpace + 1 }, lines[1]];
        let detected = false;
        try { alignment.plannedEdges(p, wrong); }
        catch (error) { detected = error.message.includes('最后一档补齐量'); }
        if (!detected) throw Error(key + ' 未检出补齐量错误');
        Katsuji.resetHangAdjustments(host);
        if (!p.isEqualNode(authored)) throw Error(key + ' 复位后未恢复');
        count++;
      }
    }
    return count;
  }, cjkModes);
  expect(count).toBe(30);
});

test('数值整组只差少许即可贴边时追加压缩交界缝，超过下限整组移行', async ({ page }) => {
  await openExactHost(page);
  const count = await page.evaluate(modes => {
    const host = document.querySelector('#host');
    const { rails, requireEdge } = alignment;
    const range = new Range();
    const rect = text => {
      range.selectNodeContents(text);
      return range.getBoundingClientRect();
    };
    let count = 0;
    for (const mode of modes) for (const zoom of [1, 1.125]) {
      const p = document.createElement('p');
      host.style.cssText = 'width:auto;writing-mode:' + mode + ';zoom:' + zoom;
      p.style.cssText = 'font:24px/1.6 Georgia,serif;inline-size:max-content;text-autospace:no-autospace';
      p.innerHTML = '<span>甲乙</span><span>−1,234.5%</span><span>丙</span>';
      host.replaceChildren(p);
      const [han, number] = [...p.children].map(el => el.firstChild);
      const native = rails(p);
      const hanWidth = native.size(rect(han));
      const numberWidth = native.size(rect(number));
      Katsuji.apply(host);
      for (const gap of [2.65, 2.1, 1.9]) {
        const key = [mode, zoom, gap].join(' ');
        p.style.inlineSize = hanWidth + numberWidth + gap + 'px';
        const original = p.cloneNode(true);
        Katsuji.applyHangAvoidance(host, { hanFallback: false, hyphenate: false });
        const plan = Katsuji.measurePlannedLines(p);
        const visual = Katsuji.measureBlockVisualLines(p).lines;
        const fits = gap >= 2;
        const expected = fits ? ['甲乙−1,234.5%', '丙'] : ['甲乙', '−1,234.5%丙'];
        for (const lines of [plan, visual]) {
          if (lines.length !== 2 || lines.some((row, i) => row.text !== expected[i])) {
            throw Error(key + ' 数值断行有误 ' + lines.map(row => row.text).join('/'));
          }
        }
        const rail = rails(p);
        const left = rect(han);
        const right = rect(number);
        requireEdge(rail.leading(left), key + ' 首字');
        requireEdge(rail.size(left), key + ' 汉字字宽', hanWidth);
        requireEdge(rail.size(right), key + ' 数值字宽', numberWidth);
        requireEdge(rail.leading(right), key + ' 数值起点', fits ? hanWidth + gap : 0);
        requireEdge(rail.trailing(fits ? right : left), key + ' 首行末字', fits ? 0 : numberWidth + gap);
        requireEdge(plan[0].tightSpace, key + ' 追加压缩量', fits ? 3 - gap : 0);
        alignment.plannedEdges(p, plan, { flush: fits });
        const wrong = [{ ...plan[0], tightSpace: plan[0].tightSpace + 1 }, plan[1]];
        let detected = false;
        try { alignment.plannedEdges(p, wrong); }
        catch (error) { detected = error.message.includes('追加压缩量'); }
        if (!detected) throw Error(key + ' 未检出追加压缩量错误');
        Katsuji.resetHangAdjustments(host);
        if (!p.isEqualNode(original) || !p.contains(han) || !p.contains(number)) throw Error(key + ' 复位失败');
        count++;
      }
    }
    return count;
  }, cjkModes);
  expect(count).toBe(30);
});

test('普通词距与中西文空白同时收窄，西文标点后的空格不被压缩', async ({ page }) => {
  await openExactHost(page);
  const count = await page.evaluate(modes => {
    const host = document.querySelector('#host');
    const { rails, requireEdge } = alignment;
    let count = 0;
    for (const mode of modes) for (const zoom of [1, 1.125]) {
      const p = document.createElement('p');
      host.style.cssText = 'width:auto;writing-mode:' + mode + ';zoom:' + zoom;
      p.style.cssText = 'font:24px/1.6 Georgia,serif;inline-size:420px;text-autospace:no-autospace';
      p.innerHTML = '<i>中</i><b>AV</b> <b>To,</b> <b>We</b>';
      host.replaceChildren(p);
      const range = new Range();
      const fields = [...p.children].map(el => el.firstChild);
      const read = () => {
        const rail = rails(p);
        const boxes = fields.map(node => {
          range.selectNodeContents(node);
          return range.getBoundingClientRect();
        });
        const gaps = boxes.slice(1).map((box, i) =>
          rail.leading(box) + rail.trailing(boxes[i]) - rail.width);
        return { gaps, end: rail.trailing(boxes.at(-1)) };
      };
      const label = [mode, zoom].join(' ');
      const [, word, comma] = read().gaps;
      if (word <= 4 || comma <= 4) throw Error(label + ' 缺少原生词距');
      Katsuji.apply(host);
      const original = p.cloneNode(true);
      const options = { hanFallback: false, hyphenate: false };
      Katsuji.applyHangAvoidance(host, options);
      const natural = read();
      requireEdge(natural.gaps[0], label + ' 交界基准', 4);
      requireEdge(natural.gaps[1], label + ' 词距基准', word);
      requireEdge(natural.gaps[2], label + ' 逗号后基准', comma);
      const full = rails(p).width - natural.end;
      const capacity = 1 + Math.min(word / 4, word - 4);
      const limit = 2 + Math.min(word * 0.4, word - 4);
      Katsuji.resetHangAdjustments(host);
      if (!p.isEqualNode(original)) throw Error(label + ' 未能复位');
      for (const amount of [0.5 * capacity, 0.97 * capacity, 1.4 * capacity, (capacity + limit) / 2, limit + 0.25]) {
        p.style.inlineSize = full - amount + 'px';
        const authored = p.cloneNode(true);
        // Exercise the maximum capacity directly. Optimal planning is
        // free to prefer a different, less compressed line break.
        Katsuji.applyHangAvoidance(host, amount > capacity && amount <= limit
          ? { ...options, lineBreakStrategy: 'local', hang: { strategyDecider: () => 'pull' } } : options);
        const lines = Katsuji.measurePlannedLines(p);
        const visual = Katsuji.measureBlockVisualLines(p).lines;
        if (lines.length !== (amount > limit ? 2 : 1) || lines.length !== visual.length) throw Error(label + ' 收窄断点错误 ' + amount);
        if (amount <= limit) {
          const { gaps, end } = read();
          const finalWord = Math.max(4, word * (1 - amount / (word + 4)));
          const finalScript = 4 + word - amount - finalWord;
          const tight = Math.max(0, 3 - finalScript) + Math.max(0, 0.75 * word - finalWord);
          requireEdge(end, label + ' 末字');
          requireEdge(gaps[0], label + ' 交界', finalScript);
          requireEdge(gaps[1], label + ' 词距', finalWord);
          requireEdge(gaps[2], label + ' 逗号后', comma);
          requireEdge(lines[0].shrink, label + ' 压缩容量', limit);
          requireEdge(lines[0].tightSpace, label + ' 追加压缩', tight);
        }
        Katsuji.resetHangAdjustments(host);
        if (!p.isEqualNode(authored) || fields.some(node => !p.contains(node))) throw Error(label + ' 原文或原节点改变');
        count++;
      }
    }
    return count;
  }, cjkModes);
  expect(count).toBe(50);
});

test('小数缩放下连续收窄多条词距，累计误差不能漂到行尾或触发额外换行', async ({ page }) => {
  await openExactHost(page);
  const count = await page.evaluate(modes => {
    const host = document.querySelector('#host');
    const { rails, requireEdge } = alignment;
    let count = 0;
    for (const mode of modes) for (const zoom of [0.875, 1, 1.125]) {
      host.style.cssText = 'width:auto;writing-mode:' + mode + ';zoom:' + zoom;
      const p = document.createElement('p');
      p.style.cssText = 'font:19.25px/1.6 monospace;word-spacing:1.275px;inline-size:max-content';
      p.innerHTML = Array(17).fill('<i>a</i>').join(' ');
      host.replaceChildren(p);
      const fields = [...p.children];
      const native = rails(p);
      const first = fields[0].getBoundingClientRect();
      const word = native.leading(fields[1].getBoundingClientRect()) - native.leading(first) - native.size(first);
      if (!(word > 6)) throw Error(mode + ' 缺少初始空白');
      Katsuji.apply(host);
      for (const shrink of [0.075, 0.77, 0.989, 0.999]) {
        const label = [mode, zoom, shrink].join(' ');
        p.style.inlineSize = native.width - (fields.length - 1) * word / 4 * shrink + 'px';
        const source = p.cloneNode(true);
        Katsuji.applyHangAvoidance(host, { hanFallback: false, hyphenate: false });
        const plan = Katsuji.measurePlannedLines(p);
        const actual = Katsuji.measureBlockVisualLines(p).lines;
        if (plan.length !== 1 || actual.length !== 1 || plan[0].adjustment >= 0) throw Error(label + ' 意外折行');
        const rail = rails(p);
        const boxes = fields.map(el => el.getBoundingClientRect());
        requireEdge(rail.leading(boxes[0]), label + ' 首字');
        requireEdge(rail.trailing(boxes.at(-1)), label + ' 末字');
        for (const [i, box] of boxes.entries()) {
          requireEdge(rail.size(box), label + ' 字幅', native.size(first));
          if (!i) continue;
          const gap = rail.leading(box) + rail.trailing(boxes[i - 1]) - rail.width;
          requireEdge(gap, label + ' 第' + i + '处间距', word * (1 - shrink / 4));
        }
        Katsuji.resetHangAdjustments(host);
        if (!p.isEqualNode(source)) throw Error(label + ' 复位失败');
        count++;
      }
    }
    return count;
  }, cjkModes);
  expect(count).toBe(60);
});

test('断字符按档位统一悬挂，按真实字框核对正文末字与挂出量', async ({ page }) => {
  await openExactHost(page);
  await page.evaluate(async () => {
    const host = document.querySelector('#host');
    const { plainAdvance, rails, requireEdge, plannedEdges } = alignment;
    for (const mode of ['horizontal-tb', 'vertical-rl']) {
      const p = document.createElement('p');
      p.style.cssText = 'margin:0;box-sizing:border-box;font:24px/1.5 Georgia,serif;text-autospace:no-autospace';
      p.style.writingMode = mode;
      p.innerHTML = '甲abc&shy;def';
      host.replaceChildren(p);
      await alignment.afterPaint();
      const body = plainAdvance(p, '甲abc') + 4;
      const full = plainAdvance(p, '甲abc‐') + 4;
      if (!(full > body + 2 && full <= body + 12)) throw Error('测试字体的连字符宽度不适用');
      Katsuji.apply(host);
      const authored = p.innerHTML;
      for (const [policy, target, expected] of [
        ['all', body, 'outside'], ['exceptCenterFixed', body, 'outside'],
        ['all', full, 'outside'], ['exceptCenterFixed', full, 'outside'],
        ['stops', full, 'inside'], ['none', full, 'inside'], ['stops', body, 'absent'], ['none', body, 'absent'],
      ]) {
        const label = [mode, policy, expected].join(' ');
        p.style.inlineSize = target + (policy === 'none' ? 0 : 24) + 'px';
        Katsuji.applyHangAvoidance(host, { hanFallback: false, hangingPunctuation: { hangRight: policy } });
        const lines = Katsuji.measurePlannedLines(p);
        const rail = rails(p);
        requireEdge(rail.width, label + ' 正文框', target);
        plannedEdges(p, lines, { label, tightContents: true });
        const hyphen = p.querySelector('[data-ts-plan-hyphen]');
        if (expected === 'absent') {
          if (lines[0].hyphen || p.querySelector('[data-ts-plan-edge-hang]')) throw Error(label + ' 错误悬挂');
        } else {
          if (!hyphen || lines[0].text !== '甲abc') throw Error(label + ' 没有选中能齐边的断点');
          const rect = hyphen.getBoundingClientRect();
          const letter = hyphen.previousSibling;
          const range = new Range();
          range.setStart(letter, letter.length - 1);
          range.setEnd(letter, letter.length);
          requireEdge(rail.trailing(range.getBoundingClientRect()), label + ' 末字', rail.hanging(rect));
          requireEdge(rail.hanging(rect), label + ' 断字符起点', expected === 'outside' ? 0 : full - body);
          requireEdge(rail.trailing(rect), label + ' 断字符终点', expected === 'outside' ? body - full : 0);
        }
        Katsuji.resetHangAdjustments(host);
        if (p.innerHTML !== authored) throw Error(label + ' 未还原原文');
      }
    }
  });
});

test('句号后跨标签可折叠空格不叠加字身留白，保留空白仍占宽', async ({ page }) => {
  await openExactHost(page);
  await page.evaluate(async () => {
    const host = document.querySelector('#host');
    for (const mode of ['horizontal-tb', 'vertical-rl']) {
      const samples = ['', ' ', '<span> </span>', '&nbsp;', '<span style="white-space:pre"> </span>'];
      const ps = samples.map(space => {
        const p = document.createElement('p');
        p.style.cssText = 'margin:0;inline-size:360px;font:20px/1.5 serif;writing-mode:' + mode;
        p.innerHTML = 'abc。' + space + '<b>後</b>段 abc';
        return p;
      });
      host.replaceChildren(...ps);
      Katsuji.apply(host);
      Katsuji.applyHangAvoidance(host, { lineBreakStrategy: 'optimal', hanFallback: false });
      await alignment.afterPaint();
      const positions = ps.map(p => {
        const axis = mode === 'vertical-rl' ? 'top' : 'left';
        return p.querySelector('b').getBoundingClientRect()[axis] - p.getBoundingClientRect()[axis];
      });
      for (const i of [1, 2]) alignment.requireEdge(positions[i], mode + ' 折叠空格', positions[0]);
      for (const i of [3, 4]) if (positions[i] <= positions[0] + 1) throw Error(mode + ' 丢失保留空白 ' + positions);
      Katsuji.resetHangAdjustments(host);
    }
  });
});

test('标点侧空和中西文交界共用倍率，实测到达上限后才分流', async ({ page }) => {
  await openExactHost(page);
  await page.evaluate(() => {
    const host = document.querySelector('#host');
    const { rails, requireEdge } = alignment;
    for (const mode of ['horizontal-tb', 'vertical-rl']) {
      const p = document.createElement('p');
      host.style.writingMode = mode;
      p.style.cssText = 'font:24px/1.6 Georgia,serif;inline-size:max-content;text-autospace:no-autospace';
      p.innerHTML = '甲。<span>乙</span><span>AV</span><span style="white-space:nowrap">天地人</span>';
      host.replaceChildren(p);
      const [square, latin] = [...p.children].map(el => el.firstChild);
      const range = new Range();
      const rect = node => {
        range.selectNodeContents(node);
        return range.getBoundingClientRect();
      };
      const natural = rails(p);
      const before = natural.leading(rect(square));
      const width = before + natural.size(rect(square)) + natural.size(rect(latin)) + 4;
      Katsuji.apply(host);
      // Bases are 12px and 4px. The first reaches its cap at +32px total.
      for (const [extra, bearing, script] of [[28, 21, 7], [32, 24, 8], [36, 24, 12]]) {
        p.style.inlineSize = width + extra + 'px';
        Katsuji.applyHangAvoidance(host, { hanFallback: false, lineBreakStrategy: 'local',
          hang: { strategyDecider: () => 'push' } });
        const rail = rails(p);
        const label = mode + ' +' + extra;
        requireEdge(rail.leading(rect(square)) - before, label + ' 句号后增量', bearing);
        requireEdge(rail.leading(rect(latin)) + rail.trailing(rect(square)) - rail.width, label + ' 交界', 4 + script);
        requireEdge(rail.trailing(rect(latin)), label + ' 末字');
        Katsuji.resetHangAdjustments(host);
      }
    }
  });
});
