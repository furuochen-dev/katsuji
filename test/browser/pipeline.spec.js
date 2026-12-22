import { test, expect } from '@playwright/test';
import { requireEdge } from '../support/alignment.js';
import { verifySourceIndentation } from '../support/indentation.js';
import { openExactHost, openHost } from '../support/host.js';

async function setParagraph(page, text) {
  await page.evaluate((t) => {
    var host = document.getElementById('host');
    host.innerHTML = '';
    var p = document.createElement('p');
    p.textContent = t;
    host.appendChild(p);
  }, text);
}

async function setHtml(page, html) {
  await page.evaluate((h) => {
    var host = document.getElementById('host');
    host.innerHTML = '';
    var p = document.createElement('p');
    p.innerHTML = h;
    host.appendChild(p);
  }, html);
}

async function sizeToPrefix(page, length, extraEm = 0, extraPx = 2) {
  await page.evaluate(({ length, extraEm, extraPx }) => {
    for (const p of document.querySelectorAll('#host p')) {
      const prev = p.style.whiteSpace;
      p.style.whiteSpace = 'nowrap';
      const text = p.firstChild;
      const start = text.data.search(/\S/);
      const range = new Range();
      range.setStart(text, start);
      range.setEnd(text, start + length);
      const width = range.getBoundingClientRect().width;
      const em = parseFloat(getComputedStyle(p).fontSize);
      p.style.whiteSpace = prev;
      // Leave the same 2px reflow allowance as openHost unless the case supplies its own.
      p.style.boxSizing = 'border-box';
      p.style.inlineSize = Math.ceil(width + extraEm * em + extraPx) + 'px';
    }
  }, { length, extraEm, extraPx });
}

// Compare both the opening half-cell and its following character with the
// content rail. Offsets are in em, including any first-line indent.
async function checkOpenings(page, offsets) {
  await page.evaluate(expected => {
    const p = document.querySelector('#host p');
    const rail = alignment.rails(p);
    const em = parseFloat(getComputedStyle(p).fontSize);
    const opens = [...p.querySelectorAll('[data-ts-line-start-open]')];
    if (opens.length !== expected.length) throw Error('行首括号数量不符');
    const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
    for (const [i, open] of opens.entries()) {
      const cell = open.getBoundingClientRect();
      const key = '第 ' + (i + 1) + ' 个行首括号';
      alignment.requireEdge(rail.leading(cell), key, expected[i] * em);
      alignment.requireEdge(rail.size(cell), key + ' 宽度', em / 2);
      walker.currentNode = open;
      let text = walker.nextNode();
      while (text && open.contains(text)) text = walker.nextNode();
      if (!text) throw Error(key + ' 后缺正文');
      const range = new Range();
      range.setStart(text, 0);
      range.setEnd(text, String.fromCodePoint(text.data.codePointAt(0)).length);
      const next = range.getBoundingClientRect();
      if (Math.abs(rail.cross(cell) - rail.cross(next)) > em / 2) throw Error(key + ' 与后字分行');
      alignment.requireEdge(rail.leading(next), key + ' 后的正文', (expected[i] + 0.5) * em);
    }
  }, offsets);
}

// Dense prefixes have no adjustable gap. Test the exact residual as well as
// the half-cell, so a shifted stop cannot hide a short or overfull line.
async function checkDenseEnding(page, prefix, mark, hang) {
  const result = await page.evaluate(({ prefix, hang }) => {
    const p = document.querySelector('#host p');
    const [row] = alignment.liveEdges(p);
    const half = parseFloat(getComputedStyle(p).fontSize) / 2;
    const expected = alignment.rails(p).width - alignment.plainAdvance(p, prefix) - (hang ? 0 : half);
    alignment.requireEdge(row.gap, row.text + ' 正文边', expected);
    alignment.requireEdge(row.edge, row.text + ' 标点边', expected);
    return { row, expected };
  }, { prefix, hang });
  expect(result.row).toMatchObject({ checked: true, text: prefix + mark, hang });
  expect(result.expected).toBeGreaterThan(0);
}

async function checkFilledLines(page) {
  const rows = await page.evaluate(() => alignment.liveEdges(document.querySelector('#host p')));
  expect(rows.length).toBeGreaterThan(1);
  for (const [i, row] of rows.entries()) {
    if (i === rows.length - 1 && !row.hang) continue;
    expect(row.checked).toBe(true);
    requireEdge(row.gap, row.text + ' 正文');
    requireEdge(row.edge, row.text + ' 标点');
  }
  return rows;
}

function lineTexts(page) {
  return page.evaluate(() => {
    var p = document.querySelector('#host p');
    var m = window.Katsuji.measureBlockVisualLines(p);
    return m.lines.map(function (line) {
      return line.text;
    });
  });
}

function hangGutter(page) {
  return page.evaluate(() => {
    const p = document.querySelector('#host p');
    const end = p.querySelector('[data-ts-hang-end]');
    if (!end) return { hung: false };
    const css = getComputedStyle(p);
    const rail = p.getBoundingClientRect().right - parseFloat(css.paddingRight) - parseFloat(css.borderRightWidth);
    const chars = Katsuji.flattenParagraph(p).filter(item => item.type === 'char' && item.ch.trim());
    const prev = chars[chars.findIndex(item => end.contains(item.node)) - 1];
    const range = new Range();
    range.setStart(prev.node, prev.offset);
    range.setEnd(prev.node, prev.offset + prev.ch.length);
    const box = end.getBoundingClientRect();
    return {
      hung: true,
      ch: end.textContent,
      overflow: box.right - rail,
      bodyEdge: range.getBoundingClientRect().right - rail,
      stopEdge: box.left - rail,
      mr: end.style.getPropertyValue('margin-inline-end'),
      fs: parseFloat(css.fontSize),
    };
  });
}

test.describe('第 1 步 插缝', function () {
  test('后有空后面、前有空前面各插一条缝；两侧无空不插', async function ({ page }) {
    await openExactHost(page, 20);
    await setParagraph(page, '汉。汉（汉…汉');
    await page.evaluate(() => window.Katsuji.apply(document.getElementById('host')));
    var info = await page.evaluate(() => {
      var p = document.querySelector('#host p');
      var gaps = Array.prototype.slice.call(p.querySelectorAll('span.ts-gap'));
      var items = window.Katsuji.flattenParagraph(p);
      var seq = [];
      for (var i = 0; i < items.length; i++) {
        if (items[i].type === 'char') seq.push(items[i].ch);
        else seq.push(items[i].el.getAttribute('data-ts-open-gap') === '1' ? '[open]' : '[after]');
      }
      return { gapCount: gaps.length, open: p.querySelectorAll('[data-ts-open-gap]').length, seq: seq };
    });
    expect(info.gapCount).toBe(2);
    expect(info.open).toBe(1);
    expect(info.seq).toEqual(['汉', '。', '[after]', '汉', '[open]', '（', '汉', '…', '汉']);
  });

  test('纯方块字行内的独立盒只占一个位置，复位不在盒内补缝', async ({ page }) => {
    await openHost(page);
    const results = await page.evaluate(() => {
      const host = document.querySelector('#host');
      Katsuji.setPunctConfig({ punctAlign: 'center' });
      const cases = [
        '<span style="writing-mode:vertical-rl;display:inline-block">丙：丁</span>',
        '<span style="writing-mode:vertical-lr">丙丁</span>',
        '<span style="display:inline-grid"><b>丙：</b><i>丁</i></span>',
        '<span style="display:inline-block">丙：<br>丁</span>',
        '<span style="white-space:nowrap">丙：「丁」</span>',
        '<ruby>丙：丁<rt>びん</rt></ruby>',
      ];
      const results = [];
      for (const html of cases) {
        host.innerHTML = '<p style="inline-size:400px"><b>甲乙，</b>' + html + '<i>戊己，庚辛。</i></p>';
        const p = host.firstElementChild;
        const box = p.children[1];
        const text = p.textContent.replace('びん', '');
        const original = box.cloneNode(true);
        const authored = [...box.querySelectorAll('*')];
        Katsuji.apply(host);
        const clean = () => p.contains(box) && box.isEqualNode(original) && authored.every(el => box.contains(el));
        const source = clean();
        const runs = [];
        for (let i = 0; i < 2; i++) {
          Katsuji.applyHangAvoidance(host, { hangingPunctuation: true, hanFallback: false });
          const first = p.querySelector(':scope > b').getBoundingClientRect();
          const last = p.querySelector(':scope > i').getBoundingClientRect();
          const lines = Katsuji.measureBlockVisualLines(p).lines;
          runs.push({ clean: p.contains(box) && box.innerHTML === original.innerHTML &&
            box.getAttribute('style') === original.getAttribute('style'), cross: last.top - first.top,
            rows: lines.map(line => [line.text, line.renderedResidual]) });
        }
        Katsuji.resetHangAdjustments(host);
        results.push({ html, source, restored: clean(), runs, text });
      }
      return results;
    });
    expect(results).toHaveLength(6);
    for (const { html, source, restored, runs, text } of results) {
      expect(source, html).toBe(true);
      expect(restored, html).toBe(true);
      expect(runs[1], html).toEqual(runs[0]);
      expect(runs[0].clean, html).toBe(true);
      requireEdge(runs[0].cross, html);
      expect(runs[0].rows, html).toEqual([[text, null]]);
    }
  });

  test('普通行内代码和 nowrap 仍须遵守作者的 br，独立盒内部的 br 留在盒内', async ({ page }) => {
    await openHost(page);
    const results = await page.evaluate(() => {
      const host = document.querySelector('#host');
      const cases = [
        '<code>乙<br>丙</code>',
        '<span style="white-space:nowrap">乙<br>丙</span>',
        '<code><b>乙<br>丙</b></code>',
        '<code style="display:inline-block">乙<br>丙</code>',
      ];
      const results = [];
      for (const html of cases) {
        host.innerHTML = '<p style="font:20px/1.5 sans-serif;inline-size:104px">甲' + html + '丁戊己庚辛</p>';
        const p = host.firstChild;
        const br = p.querySelector('br');
        const original = p.innerHTML;
        Katsuji.apply(host);
        Katsuji.applyHangAvoidance(host, { lineBreakStrategy: 'optimal', hanFallback: false });
        const planned = Katsuji.measurePlannedLines(p);
        const visible = Katsuji.measureBlockVisualLines(p).lines;
        Katsuji.resetHangAdjustments(host);
        results.push({ html, planned, visible, same: p.querySelector('br') === br && original === p.innerHTML });
      }
      return results;
    });
    expect(results).toHaveLength(4);
    for (const { html, planned, visible, same } of results) {
      expect(same, html).toBe(true);
      expect(planned.map(row => row.text), html).toEqual(visible.map(row => row.text));
      expect(planned.map(row => row.text).join(''), html).toBe('甲乙丙丁戊己庚辛');
      const hard = planned.filter(row => row.breakType === 'hard');
      expect(hard.map(row => row.text), html).toEqual(html.includes('inline-block') ? [] : ['甲乙']);
      for (const [i, row] of visible.entries()) {
        if (['hard', 'end'].includes(planned[i].breakType)) expect(row.renderedResidual, html).toBeNull();
        else requireEdge(row.renderedResidual, row.text, planned[i].residual);
      }
    }
  });

  test('置中连写在段首和段末也能补回被移除的缝', async ({ page }) => {
    await openHost(page);
    const results = await page.evaluate(() => {
      const host = document.querySelector('#host');
      Katsuji.setPunctConfig({ punctAlign: 'center' });
      return ['。「甲」', '甲」，', '甲：「乙」', '甲」。'].map(text => {
        host.innerHTML = '<p>' + text + '</p>';
        const p = host.firstChild;
        const gaps = () => [...p.querySelectorAll('.ts-gap')].map(g =>
          [g.hasAttribute('data-ts-open-gap'), g.hasAttribute('data-ts-half-gap')]);
        Katsuji.apply(host);
        const initial = gaps();
        Katsuji.applyHangAvoidance(host);
        const applied = gaps();
        Katsuji.resetHangAdjustments(host);
        return { text, initial, applied, restored: gaps() };
      });
    });
    for (const { text, initial, applied, restored } of results) {
      expect(applied.length, text).toBeLessThan(initial.length);
      expect(restored, text).toEqual(initial);
    }
  });

  test('自定义标点按完整代理对插缝、收半角和还原', async function ({ page }) {
    await openExactHost(page, 20);
    await setParagraph(page, '甲🛑」乙🚀丙');
    var info = await page.evaluate(() => {
      var p = document.querySelector('#host p');
      var host = p.parentElement;
      var katsuji = window.Katsuji;
      function sequence() {
        return katsuji.flattenParagraph(p).map(item => item.type === 'gap' ? '[gap]' : item.ch);
      }
      katsuji.setPunctConfig({ gapAfter: '🛑」' });
      katsuji.apply(host);
      var applied = sequence();
      p.querySelector('.ts-gap')?.remove();
      p.normalize();
      katsuji.applyHangAvoidance(host);
      var wrapped = p.querySelector('.ts-half-punct')?.textContent;
      katsuji.resetHangAdjustments(host);
      return { applied: applied, wrapped: wrapped, restored: sequence(), text: p.textContent };
    });
    expect(info.applied).toEqual(['甲', '🛑', '[gap]', '」', '[gap]', '乙', '🚀', '丙']);
    expect(info.wrapped).toBe('🛑');
    expect(info.restored).toEqual(info.applied);
    expect(info.text).toBe('甲🛑」乙🚀丙');
  });
});

test.describe('作者 <br> 硬断行', function () {
  test('br 前一行不撑；br 后不缩进左挂；段首仍缩进左挂', async function ({ page }) {
    await openExactHost(page, 20);
    await page.evaluate(() => {
      var host = document.getElementById('host');
      host.innerHTML = '';
      var p = document.createElement('p');
      p.style.textIndent = '2em';
      p.innerHTML = '「甲甲<br>「乙乙';
      host.appendChild(p);
    });
    var info = await page.evaluate(() => {
      var host = document.getElementById('host');
      var p = host.querySelector('p');
      window.Katsuji.apply(host);
      var before = window.Katsuji.buildBlockLayout(p);
      var hasBr = before.items.some(function (it) {
        return it.type === 'br';
      });
      window.Katsuji.applyHangAvoidance(host, {
        hangingPunctuation: { hangLeftIndent: true, hangLeft: false, hangRight: 'stops' },
      });
      var layout = window.Katsuji.buildBlockLayout(p);
      var lines = [];
      var maxPadBeforeBr = 0;
      for (var L = 0; L < layout.heads.length; L++) {
        var r = window.Katsuji.lineItemBounds(layout.items, layout.heads, L);
        var lc = window.Katsuji.lineCharsFromItems(layout.items, r.startIndex, r.endIndex);
        lines.push((lc.text || '').replace(/\s+/g, ''));
        if (layout.lineEndsBeforeBr && layout.lineEndsBeforeBr[L]) {
          for (var g = r.startIndex; g <= r.endIndex && g < layout.items.length; g++) {
            if (layout.items[g].type !== 'gap') continue;
            var pl = parseFloat(getComputedStyle(layout.items[g].el).paddingInlineStart);
            maxPadBeforeBr = Math.max(maxPadBeforeBr, Math.abs(pl));
          }
        }
      }
      var openByLine = [];
      for (var L2 = 0; L2 < layout.heads.length; L2++) {
        var range = window.Katsuji.lineItemBounds(layout.items, layout.heads, L2);
        var hung = false;
        var hasOpen = false;
        for (var j = range.startIndex; j <= range.endIndex && j < layout.items.length; j++) {
          if (layout.items[j].type !== 'char') continue;
          var el = layout.items[j].node.parentElement;
          while (el && el !== p) {
            if (el.getAttribute && el.hasAttribute('data-ts-line-start-open')) {
              hasOpen = true;
              if (el.getAttribute('data-ts-hang-start') === '1') hung = true;
              break;
            }
            el = el.parentElement;
          }
          if (hasOpen) break;
        }
        openByLine.push({
          hasOpen: hasOpen,
          hung: hung,
          afterBr: !!(layout.lineStartsAfterBr && layout.lineStartsAfterBr[L2]),
        });
      }
      return {
        hasBr: hasBr,
        endsBeforeBr: before.lineEndsBeforeBr,
        lines: lines,
        maxPadBeforeBr: maxPadBeforeBr,
        openByLine: openByLine,
      };
    });
    expect(info.hasBr).toBe(true);
    expect(info.endsBeforeBr[0]).toBe(true);
    expect(info.lines).toEqual(['「甲甲', '「乙乙']);
    requireEdge(info.maxPadBeforeBr, '硬断前多余补白');
    await checkOpenings(page, [1.5, 0]);
    expect(info.openByLine[0].hasOpen).toBe(true);
    expect(info.openByLine[0].hung).toBe(true);
    var afterBr = info.openByLine.find(function (row) {
      return row.afterBr;
    });
    expect(afterBr).toBeTruthy();
    expect(afterBr.hasOpen).toBe(true);
    expect(afterBr.hung).toBe(false);
  });
});

test.describe('第 2 步 断行', function () {
  test('容器样式被重新写入后继续接管断行，取消时还原作者的优先级', async ({ page }) => {
    await openExactHost(page, 12);
    await setParagraph(page, '甲乙丙丁，戊己庚辛。壬癸，子丑寅卯辰巳。');
    const flow = await page.evaluate(() => {
      const host = document.getElementById('host');
      Katsuji.apply(host);
      const results = [];
      for (const style of ['width:12em', 'width:12em;line-break:strict!important', 'width:10em']) {
        host.style.cssText = style;
        Katsuji.applyHangAvoidance(host);
        results.push([getComputedStyle(host).lineBreak, getComputedStyle(host.firstChild).lineBreak]);
      }
      host.style.setProperty('line-break', 'normal', 'important');
      Katsuji.applyHangAvoidance(host);
      Katsuji.resetHangAdjustments(host);
      Katsuji.unrelaxBuiltinLineBreak(host);
      return { results, restored: host.style.lineBreak, priority: host.style.getPropertyPriority('line-break') };
    });
    expect(flow.results).toEqual(Array(3).fill(['anywhere', 'anywhere']));
    expect(flow.restored).toBe('normal');
    expect(flow.priority).toBe('important');
  });

  test('撤销断行控制后保留原始 style 属性状态和网页后续修改', async ({ page }) => {
    await openHost(page);
    const result = await page.evaluate(() => {
      const host = document.getElementById('host');
      const original = [null, '', 'color:red; line-break:strict!important', '  line-break:normal;--note:ok  '];
      const restored = [];
      for (const style of original) {
        if (style === null) host.removeAttribute('style');
        else host.setAttribute('style', style);
        const before = host.cloneNode(true);
        Katsuji.relaxBuiltinLineBreak(host);
        Katsuji.relaxBuiltinLineBreak(host);
        if (getComputedStyle(host).lineBreak !== 'anywhere') throw Error('未接管断行');
        Katsuji.unrelaxBuiltinLineBreak(host);
        Katsuji.unrelaxBuiltinLineBreak(host);
        restored.push(host.isEqualNode(before));
      }
      host.setAttribute('style', 'line-break: strict!important');
      Katsuji.relaxBuiltinLineBreak(host);
      host.style.color = 'green';
      Katsuji.unrelaxBuiltinLineBreak(host);
      const color = host.style.color;
      const priority = [host.style.lineBreak, host.style.getPropertyPriority('line-break')];
      Katsuji.relaxBuiltinLineBreak(host);
      host.style.setProperty('line-break', 'anywhere');
      Katsuji.unrelaxBuiltinLineBreak(host);
      const newer = [host.style.lineBreak, host.style.getPropertyPriority('line-break')];
      Katsuji.relaxBuiltinLineBreak(host);
      host.setAttribute('style', 'color:blue;line-break:loose');
      Katsuji.relaxBuiltinLineBreak(host);
      Katsuji.unrelaxBuiltinLineBreak(host);
      return { restored, color, priority, newer, latest: host.getAttribute('style') };
    });
    expect(result).toEqual({
      restored: [true, true, true, true], color: 'green', priority: ['strict', 'important'],
      newer: ['anywhere', ''], latest: 'color:blue;line-break:loose',
    });
  });

  test('applyHangAvoidance 设 line-break:anywhere 且不撤', async function ({ page }) {
    await openExactHost(page, 8);
    await setParagraph(page, '汉字汉字汉字汉字汉字汉字');
    await page.evaluate(() => {
      var host = document.getElementById('host');
      window.Katsuji.apply(host);
      window.Katsuji.applyHangAvoidance(host);
    });
    var relax = await page.evaluate(() => {
      var host = document.getElementById('host');
      return {
        attr: host.getAttribute('data-ts-relax'),
        lb: getComputedStyle(host).lineBreak,
      };
    });
    expect(relax.attr).toBe('1');
    expect(relax.lb).toBe('anywhere');
  });
});

test.describe('第 3 步 行首开括号顶格', function () {
  test('段首行是前有空：顶格，默认不推盒', async function ({ page }) {
    await openExactHost(page, 16);
    await setParagraph(page, '（段首开括号后面还有很多汉字用来撑开这一行的宽度避免过短');
    await page.evaluate(() => {
      var host = document.getElementById('host');
      window.Katsuji.apply(host);
      window.Katsuji.applyHangAvoidance(host);
    });
    var flagged = await page.evaluate(() => {
      var p = document.querySelector('#host p');
      var open = p.querySelector('[data-ts-line-start-open]');
      return {
        open: p.querySelectorAll('[data-ts-line-start-open]').length,
        first: (p.textContent || '').charAt(0),
        hung: !!(open && open.getAttribute('data-ts-hang-start') === '1'),
        locked: !!p.querySelector('[data-ts-line-start-open-gap]'),
      };
    });
    expect(flagged.first).toBe('（');
    expect(flagged.open).toBe(1);
    expect(flagged.locked).toBe(true);
    expect(flagged.hung).toBe(false);
    await checkOpenings(page, [0]);
  });

  test('全局左挂：无缩进段首也推盒', async function ({ page }) {
    await openExactHost(page, 16);
    await setParagraph(page, '（段首开括号后面还有很多汉字用来撑开这一行的宽度避免过短');
    await page.evaluate(() => {
      var host = document.getElementById('host');
      window.Katsuji.apply(host);
      window.Katsuji.applyHangAvoidance(host, {
        hangingPunctuation: { hangLeft: true, hangRight: 'stops' },
      });
    });
    var flagged = await page.evaluate(() => {
      var p = document.querySelector('#host p');
      var open = p.querySelector('[data-ts-line-start-open]');
      return {
        open: !!open,
        hung: !!(open && open.getAttribute('data-ts-hang-start') === '1'),
      };
    });
    expect(flagged.open).toBe(true);
    expect(flagged.hung).toBe(true);
    await checkOpenings(page, [-0.5]);
  });

  test('打开悬挂默认：无缩进不推盒；有 2em 缩进才缩进左挂', async function ({ page }) {
    await openExactHost(page, 16);
    await setParagraph(page, '（段首开括号后面还有很多汉字用来撑开这一行的宽度避免过短');
    await page.evaluate(() => {
      var host = document.getElementById('host');
      window.Katsuji.apply(host);
      window.Katsuji.applyHangAvoidance(host, { hangingPunctuation: true });
    });
    var noIndent = await page.evaluate(() => {
      var open = document.querySelector('#host p [data-ts-line-start-open]');
      return !!(open && open.getAttribute('data-ts-hang-start') === '1');
    });
    expect(noIndent).toBe(false);
    await checkOpenings(page, [0]);

    await page.evaluate(() => {
      var host = document.getElementById('host');
      var p = host.querySelector('p');
      p.style.textIndent = '2em';
      window.Katsuji.apply(host);
      window.Katsuji.applyHangAvoidance(host, { hangingPunctuation: true });
    });
    var withIndent = await page.evaluate(() => {
      var open = document.querySelector('#host p [data-ts-line-start-open]');
      return !!(open && open.getAttribute('data-ts-hang-start') === '1');
    });
    expect(withIndent).toBe(true);
    await checkOpenings(page, [1.5]);

    await page.evaluate(() => {
      var host = document.getElementById('host');
      window.Katsuji.apply(host);
      window.Katsuji.applyHangAvoidance(host, {
        hangingPunctuation: { hangLeftIndent: false, hangRight: 'stops' },
      });
    });
    var indentOff = await page.evaluate(() => {
      var open = document.querySelector('#host p [data-ts-line-start-open]');
      return !!(open && open.getAttribute('data-ts-hang-start') === '1');
    });
    expect(indentOff).toBe(false);
    await checkOpenings(page, [2]);
  });

  test('非段首行行首是前有空：顶格并锁缝', async function ({ page }) {
    await openExactHost(page);
    await setParagraph(page, '哈哈哈哈哈哈哈哈（后面还有汉字汉字汉字汉字');
    await sizeToPrefix(page, 8);
    await page.evaluate(() => {
      var host = document.getElementById('host');
      window.Katsuji.apply(host);
      window.Katsuji.relaxBuiltinLineBreak(host);
    });
    var before = await lineTexts(page);
    expect(before[1]).toMatch(/^（/);
    await page.evaluate(() => {
      window.Katsuji.applyHangAvoidance(document.getElementById('host'));
    });
    var after = await page.evaluate(() => {
      var p = document.querySelector('#host p');
      var lines = window.Katsuji.measureBlockVisualLines(p).lines;
      var open = p.querySelector('[data-ts-line-start-open]');
      var locked = p.querySelector('[data-ts-line-start-open-gap]');
      return {
        lines: lines.map(function (l) { return l.text; }),
        startOffset: open ? open.getBoundingClientRect().left - p.getBoundingClientRect().left : null,
        locked: !!locked,
      };
    });
    expect(after.lines[1]).toMatch(/^（/);
    requireEdge(after.startOffset, '第二行左括号');
    await checkOpenings(page, [0]);
    expect(after.locked).toBe(true);
  });

  test('行首开括号和后一字绑定时保留整个 UTF-16 代理对', async function ({ page }) {
    await openExactHost(page, 20);
    await setParagraph(page, '「𠮷野家');
    var info = await page.evaluate(() => {
      var p = document.querySelector('#host p');
      var host = p.parentElement;
      var katsuji = window.Katsuji;
      katsuji.apply(host);
      katsuji.applyHangAvoidance(host, { hangingPunctuation: { hangLeft: true } });
      var wrap = p.querySelector('[data-ts-line-start-nowrap]');
      var bound = wrap?.textContent;
      var following = wrap?.nextSibling?.textContent;
      katsuji.resetHangAdjustments(host);
      return { bound: bound, following: following, restored: p.textContent };
    });
    expect(info).toEqual({ bound: '「𠮷', following: '野家', restored: '「𠮷野家' });
  });

  test('行首括号分组保留长链接内部的断点', async function ({ page }) {
    await openExactHost(page, 6);
    await setHtml(page, '「<a href="#target">甲乙丙丁戊己庚辛壬癸甲乙丙丁戊己</a>。」');
    var info = await page.evaluate(() => {
      var host = document.getElementById('host');
      var link = host.querySelector('a');
      var katsuji = window.Katsuji;
      katsuji.apply(host);
      katsuji.applyHangAvoidance(host, { hangingPunctuation: { hangLeft: true } });
      return {
        originalLink: host.querySelector('a') === link,
        locked: !!link.closest('[data-ts-line-start-nowrap]'),
        fragments: link.getClientRects().length,
      };
    });
    expect(info.originalLink).toBe(true);
    expect(info.locked).toBe(false);
    expect(info.fragments).toBeGreaterThan(1);
    await checkOpenings(page, [-0.5]);
  });

  test('hangLeft：先和后一字绑进 inline-block 再推盒，不和前一字重合', async function ({ page }) {
    await openExactHost(page, 16);
    await setParagraph(
      page,
      '（段首开括号后面还有很多汉字用来撑开这一行的宽度避免过短哈哈哈哈「后面还有汉字汉字汉字',
    );
    var info = await page.evaluate(() => {
      function charRect(item) {
        if (!item || item.type !== 'char' || !item.node) return null;
        var range = document.createRange();
        range.setStart(item.node, item.offset);
        range.setEnd(item.node, item.offset + 1);
        return range.getBoundingClientRect();
      }
      var host = document.getElementById('host');
      window.Katsuji.apply(host);
      window.Katsuji.applyHangAvoidance(host, {
        hangingPunctuation: { hangLeft: true, hangRight: 'stops' },
      });
      var p = host.querySelector('p');
      var items = window.Katsuji.flattenParagraph(p);
      var opens = p.querySelectorAll('[data-ts-line-start-open][data-ts-hang-start]');
      var rows = [];
      for (var o = 0; o < opens.length; o++) {
        var open = opens[o];
        var wrap = open.parentElement;
        var ch = (open.textContent || '').charAt(0);
        var openIdx = -1;
        for (var i = 0; i < items.length; i++) {
          if (items[i].type === 'char' && items[i].ch === ch) {
            var el = items[i].node && items[i].node.parentElement;
            while (el && el !== open) el = el.parentElement;
            if (el === open) {
              openIdx = i;
              break;
            }
          }
        }
        var prev = null;
        for (var j = openIdx - 1; j >= 0; j--) {
          if (items[j].type === 'char') {
            prev = items[j];
            break;
          }
        }
        var openR = open.getBoundingClientRect();
        var prevR = charRect(prev);
        var overlapPrev = !!(openR && prevR &&
          openR.left < prevR.right - 1 &&
          openR.right > prevR.left + 1 &&
          openR.top < prevR.bottom - 1 &&
          openR.bottom > prevR.top + 1);
        var hasFollow = false;
        if (wrap) {
          var kids = wrap.childNodes;
          for (var k = 0; k < kids.length; k++) {
            var node = kids[k];
            if (node === open) continue;
            if (node.nodeType === 1 && node.classList && node.classList.contains('ts-gap')) continue;
            if (node.nodeType === 3 && !(node.nodeValue || '').replace(/\s/g, '')) continue;
            hasFollow = true;
          }
        }
        rows.push({
          ch: ch,
          atomic: !!(wrap && wrap.getAttribute('data-ts-line-start-nowrap') === '1'),
          display: wrap ? wrap.style.display || getComputedStyle(wrap).display : '',
          hasFollow: hasFollow,
          overlapPrev: overlapPrev,
        });
      }
      return { count: opens.length, rows: rows };
    });
    expect(info.count).toBeGreaterThan(0);
    for (var r = 0; r < info.rows.length; r++) {
      expect(info.rows[r].atomic).toBe(true);
      expect(info.rows[r].display).toBe('inline-block');
      expect(info.rows[r].hasFollow).toBe(true);
      expect(info.rows[r].overlapPrev).toBe(false);
    }
  });
});

test.describe('第 4 步 连写', function () {
  test('锁完折上来的「《再锁，抽完《石不留半格', async function ({ page }) {
    await openExactHost(page, 31);
    await setParagraph(
      page,
      '槌：「先记下来，会后再议。」散会时已近黄昏，走廊里还能听见：「《石头记》后面还有很多汉字用来避免这是段末行后面还有汉字汉字',
    );
    await page.evaluate(() => {
      var host = document.getElementById('host');
      window.Katsuji.apply(host);
      window.Katsuji.applyHangAvoidance(host);
    });
    var info = await page.evaluate(() => {
      var p = document.querySelector('#host p');
      var layout = window.Katsuji.buildBlockLayout(p);
      var m = window.Katsuji.measureBlockVisualLines(p);
      for (var i = 0; i < m.lines.length; i++) {
        var t = (m.lines[i].text || '').replace(/\s+/g, '');
        if (t.indexOf('「《石') < 0) continue;
        // 候选行留给浏览器的 2px 不属于最终版心。直接检查末字。
        var bounds = window.Katsuji.lineItemBounds(layout.items, layout.heads, i);
        var last = layout.items.slice(bounds.startIndex, bounds.endIndex + 1)
          .findLast(item => item.type === 'char' && item.ch.trim());
        var range = new Range();
        range.setStart(last.node, last.offset);
        range.setEnd(last.node, last.offset + last.ch.length);
        var open = p.querySelector('[data-ts-line-start-open]');
        var glyph = p.querySelector('[data-ts-line-start-open-glyph]');
        return {
          text: t.slice(-8),
          leftover: p.getBoundingClientRect().right - range.getBoundingClientRect().right,
          openCh: open ? open.textContent : '',
          glyphMl: glyph ? glyph.style.getPropertyValue('margin-inline-start') : '',
        };
      }
      return { text: (m.lines[0] && m.lines[0].text) || '', leftover: null };
    });
    expect(info.text).toContain('「《石');
    expect(info.leftover).not.toBeNull();
    expect(Math.abs(info.leftover)).toBeLessThan(0.05);
    expect(info.openCh).toContain('「');
    expect(info.glyphMl).toBe('-0.5em');
  });

  test('。」前面的。收半角盒、中间缝删掉', async function ({ page }) {
    await openExactHost(page, 20);
    await setParagraph(page, '文本。」文本');
    await page.evaluate(() => {
      var host = document.getElementById('host');
      window.Katsuji.apply(host);
      window.Katsuji.applyHangAvoidance(host);
    });
    var combo = await page.evaluate(() => {
      var p = document.querySelector('#host p');
      var items = window.Katsuji.flattenParagraph(p);
      var betweenGaps = 0;
      var periodHalf = false;
      var seen = false;
      for (var i = 0; i < items.length; i++) {
        if (items[i].type === 'char' && items[i].ch === '。') {
          seen = true;
          var el = items[i].node && items[i].node.parentElement;
          while (el) {
            if (el.classList && el.classList.contains('ts-half-punct')) {
              periodHalf = true;
              break;
            }
            el = el.parentElement;
          }
        }
        if (seen && items[i].type === 'gap') betweenGaps += 1;
        if (seen && items[i].type === 'char' && items[i].ch === '」') break;
      }
      return { betweenGaps: betweenGaps, periodHalf: periodHalf };
    });
    expect(combo.betweenGaps).toBe(0);
    expect(combo.periodHalf).toBe(true);
  });

  test('）（前面的）收半角盒、只删前一条缝', async function ({ page }) {
    await openExactHost(page, 20);
    await setParagraph(page, '文本）（文本');
    await page.evaluate(() => {
      var host = document.getElementById('host');
      window.Katsuji.apply(host);
      window.Katsuji.applyHangAvoidance(host);
    });
    var gaps = await page.evaluate(() => {
      var p = document.querySelector('#host p');
      var items = window.Katsuji.flattenParagraph(p);
      var out = [];
      var closeHalf = false;
      var take = false;
      for (var i = 0; i < items.length; i++) {
        if (items[i].type === 'char' && items[i].ch === '）') {
          take = true;
          var el = items[i].node && items[i].node.parentElement;
          while (el) {
            if (el.classList && el.classList.contains('ts-half-punct')) {
              closeHalf = true;
              break;
            }
            el = el.parentElement;
          }
        }
        if (take && items[i].type === 'gap') {
          out.push({
            open: items[i].el.getAttribute('data-ts-open-gap') === '1',
          });
        }
        if (take && items[i].type === 'char' && items[i].ch === '（') break;
      }
      return { gaps: out, closeHalf: closeHalf };
    });
    expect(gaps.closeHalf).toBe(true);
    expect(gaps.gaps.length).toBe(1);
    expect(gaps.gaps[0].open).toBe(true);
  });

  test('》《包》；《前缝留下', async function ({ page }) {
    await openExactHost(page, 20);
    await setParagraph(page, '书店《史记》《汉书》旁边');
    var info = await page.evaluate(() => {
      var host = document.getElementById('host');
      window.Katsuji.setPunctConfig({ punctAlign: 'center' });
      window.Katsuji.apply(host);
      window.Katsuji.applyHangAvoidance(host);
      var p = host.querySelector('p');
      var items = window.Katsuji.flattenParagraph(p);
      var between = [];
      var closeHalf = false;
      var openHalf = false;
      var take = false;
      for (var i = 0; i < items.length; i++) {
        if (items[i].type === 'char' && items[i].ch === '》') {
          take = true;
          var el = items[i].node && items[i].node.parentElement;
          while (el) {
            if (el.classList && el.classList.contains('ts-half-punct')) {
              closeHalf = true;
              break;
            }
            el = el.parentElement;
          }
        }
        if (take && items[i].type === 'gap') {
          between.push(items[i].el.getAttribute('data-ts-open-gap') === '1');
        }
        if (take && items[i].type === 'char' && items[i].ch === '《') {
          var oel = items[i].node && items[i].node.parentElement;
          while (oel) {
            if (oel.classList && oel.classList.contains('ts-half-punct')) {
              openHalf = true;
              break;
            }
            oel = oel.parentElement;
          }
          break;
        }
      }
      window.Katsuji.setPunctConfig({ punctAlign: 'corner' });
      return { between: between, closeHalf: closeHalf, openHalf: openHalf };
    });
    expect(info.closeHalf).toBe(true);
    expect(info.openHalf).toBe(false);
    expect(info.between.length).toBe(1);
    expect(info.between[0]).toBe(true);
  });

  test('跨行的 」和「 保留中间缝', async function ({ page }) {
    await openHost(page);
    await setParagraph(page, '哈哈哈哈哈哈哈」「哈哈哈哈哈哈哈哈');
    await sizeToPrefix(page, 8);
    await page.evaluate(() => {
      var host = document.getElementById('host');
      window.Katsuji.apply(host);
      window.Katsuji.relaxBuiltinLineBreak(host);
    });
    var split = await lineTexts(page);
    expect(split[0]).toMatch(/」$/);
    expect(split[1]).toMatch(/^「/);
    await page.evaluate(() => {
      window.Katsuji.applyHangAvoidance(document.getElementById('host'));
    });
    var after = await page.evaluate(() => {
      var p = document.querySelector('#host p');
      var items = window.Katsuji.flattenParagraph(p);
      var lines = window.Katsuji.measureBlockVisualLines(p).lines.map((line) => line.text);
      var close = items.findIndex((item) => item.ch === '」');
      var open = items.findIndex((item) => item.ch === '「');
      var gapKept = close >= 0 && items.slice(close + 1, open).some((item) => item.type === 'gap');
      return { lines, gapKept };
    });
    expect(after.lines[0]).toMatch(/」$/);
    expect(after.lines[1]).toMatch(/^「/);
    expect(after.gapKept).toBe(true);
  });
});

test.describe('第 5 步 行尾 / 段末', function () {
  test('段末短行不撑：最后一行合远小于行宽时缝上没有正 padding', async function ({ page }) {
    await openExactHost(page, 12);
    await setParagraph(page, '这是一段足够长的汉字汉字汉字汉字汉字汉字汉字汉字。短。');
    await page.evaluate(() => {
      var host = document.getElementById('host');
      window.Katsuji.apply(host);
      window.Katsuji.applyHangAvoidance(host);
    });
    var last = await page.evaluate(() => {
      var p = document.querySelector('#host p');
      var layout = window.Katsuji.buildBlockLayout(p);
      var lastL = layout.heads.length - 1;
      var range = window.Katsuji.lineItemBounds(layout.items, layout.heads, lastL);
      var pads = [];
      for (var i = range.startIndex; i <= range.endIndex; i++) {
        if (layout.items[i].type !== 'gap') continue;
        if (layout.items[i].el.getAttribute('data-ts-line-start-open-gap') === '1') continue;
        pads.push(parseFloat(getComputedStyle(layout.items[i].el).paddingInlineStart));
      }
      var line = window.Katsuji.measureBlockVisualLines(p).lines[lastL];
      return { pads: pads, visual: line.lineVisualEm, max: layout.maxEm, text: line.text };
    });
    expect(last.visual).toBeLessThan(last.max - 0.75);
    expect(last.pads.length).toBeGreaterThan(0);
    last.pads.forEach(function (pad) {
      expect(pad).toBeLessThan(0.01);
    });
  });

  test('源码缩进不占位，密排行保留原宽，有标点空的行齐右', async function ({ page }) {
    await openHost(page);
    await verifySourceIndentation(page, sizeToPrefix);
  });

  test('满行字」下一行。：无需抽缝就抽上来并包半角、收接缝', async function ({ page }) {
    await openHost(page);
    await setParagraph(page, '字字字字字字字字字字字字字字字字」。下一行还有字字字字字字字字');
    await sizeToPrefix(page, 17);
    var before = await page.evaluate(() => {
      var host = document.getElementById('host');
      window.Katsuji.apply(host);
      window.Katsuji.relaxBuiltinLineBreak(host);
      void host.offsetHeight;
      var p = document.querySelector('#host p');
      var lines = window.Katsuji.measureBlockVisualLines(p).lines;
      var bracket = window.Katsuji.flattenParagraph(p).find((item) => item.ch === '」');
      var glyph = new Range();
      glyph.setStart(bracket.node, bracket.offset);
      glyph.setEnd(bracket.node, bracket.offset + 1);
      var fullEm = glyph.getBoundingClientRect().width / parseFloat(getComputedStyle(p).fontSize);
      return { first: lines[0].text, second: lines[1] && lines[1].text, pullBaseEm: 1 - fullEm };
    });
    expect(before.first).toMatch(/」$/);
    expect(before.second).toMatch(/^。/);

    var after = await page.evaluate(() => {
      var host = document.getElementById('host');
      var p = document.querySelector('#host p');
      window.Katsuji.resetHangAdjustments(host);
      var hit = window.Katsuji.processLine(p, 0);
      var lines = window.Katsuji.measureBlockVisualLines(p).lines;
      var layout = window.Katsuji.buildBlockLayout(p);
      var range = window.Katsuji.lineItemBounds(layout.items, layout.heads, 0);
      var closeGap = null;
      var closeHalf = false;
      var periodWrapped = false;
      for (var i = range.startIndex; i <= range.endIndex; i++) {
        if (layout.items[i].type !== 'char') continue;
        if (layout.items[i].ch === '」') {
          if (i + 1 <= range.endIndex && layout.items[i + 1].type === 'gap') {
            closeGap = layout.items[i + 1].el;
          }
          var closeEl = layout.items[i].node && layout.items[i].node.parentElement;
          while (closeEl) {
            if (closeEl.classList && closeEl.classList.contains('ts-half-punct')) {
              closeHalf = true;
              break;
            }
            closeEl = closeEl.parentElement;
          }
        }
        if (layout.items[i].ch === '。') {
          var el = layout.items[i].node && layout.items[i].node.parentElement;
          while (el) {
            if (el.classList && el.classList.contains('ts-half-punct')) {
              periodWrapped = true;
              break;
            }
            el = el.parentElement;
          }
        }
      }
      var lineEnd = null;
      if (hit && hit.parts) {
        for (var n = 0; n < hit.parts.length; n++) {
          if (hit.parts[n].kind === 'line-end') lineEnd = hit.parts[n];
        }
      }
      return {
        first: lines[0].text,
        branch: lineEnd && lineEnd.branch,
        usedPushFallback: lineEnd && lineEnd.usedPushFallback,
        em: lineEnd && lineEnd.em,
        pullBaseEm: lineEnd && lineEnd.pullBaseEm,
        periodWrapped: periodWrapped,
        closeHalf: closeHalf,
        closeGap: !!closeGap,
      };
    });
    expect(after.branch).toBe('5.1');
    expect(after.usedPushFallback).toBe(false);
    expect(after.em).toBe('0em');
    expect(after.pullBaseEm).toBeCloseTo(before.pullBaseEm, 2);
    expect(after.first).toMatch(/」。/);
    expect(after.periodWrapped).toBe(true);
    expect(after.closeHalf).toBe(true);
    expect(after.closeGap).toBe(false);
  });

  test('撑行：本行只有行尾后缝时，压入不抽这条缝', async function ({ page }) {
    await openHost(page);
    await setParagraph(page, '一二三四五六七，八九十一二三四五六七八九十');
    await sizeToPrefix(page, 8, 0.6, 0);
    var before = await page.evaluate(() => {
      var host = document.getElementById('host');
      window.Katsuji.apply(host);
      window.Katsuji.relaxBuiltinLineBreak(host);
      void host.offsetHeight;
      var p = document.querySelector('#host p');
      return { first: window.Katsuji.measureBlockVisualLines(p).lines[0].text };
    });
    expect(before.first).toMatch(/，$/);

    var after = await page.evaluate(() => {
      var host = document.getElementById('host');
      var p = document.querySelector('#host p');
      window.Katsuji.resetHangAdjustments(host);
      var hit = window.Katsuji.processLine(p, 0);
      var layout = window.Katsuji.buildBlockLayout(p);
      var range = window.Katsuji.lineItemBounds(layout.items, layout.heads, 0);
      var commaGap = null;
      for (var i = range.startIndex; i <= range.endIndex; i++) {
        if (layout.items[i].type !== 'char' || layout.items[i].ch !== '，') continue;
        if (i + 1 <= range.endIndex && layout.items[i + 1].type === 'gap') {
          commaGap = layout.items[i + 1].el;
        }
        break;
      }
      var lineEnd = null;
      if (hit && hit.parts) {
        for (var n = 0; n < hit.parts.length; n++) {
          if (hit.parts[n].kind === 'line-end') lineEnd = hit.parts[n];
        }
      }
      return {
        branch: lineEnd && lineEnd.branch,
        usedPushFallback: lineEnd && lineEnd.usedPushFallback,
        gapCount: lineEnd && lineEnd.gaps ? lineEnd.gaps.length : 0,
        em: lineEnd && lineEnd.em,
        commaMl: commaGap ? commaGap.style.getPropertyValue('margin-inline-start') : '',
        locked: !!(commaGap && commaGap.getAttribute('data-ts-line-end-gap') === '1'),
      };
    });
    expect(after.branch).toBe('5.2');
    expect(after.usedPushFallback).toBe(true);
    expect(after.gapCount).toBe(0);
    expect(after.em == null || after.em === '0em').toBe(true);
    expect(after.commaMl === '' || after.commaMl === '0' || after.commaMl === '0px' || after.commaMl === '0em').toBe(true);
    expect(after.locked).toBe(true);
  });

  test('下行的「了」和右括号不能分开，上行有标点空才补齐', async function ({ page }) {
    await openExactHost(page);
    for (const prefix of ['一二三四五六七八九十人', '一，三，五六七八九十人']) {
      await setParagraph(page, prefix + '了」但以造物主之名后面还有很多汉字汉字汉字汉字汉字');
      const rows = await page.evaluate(prefix => {
        const host = document.getElementById('host');
        const p = host.querySelector('p');
        const natural = alignment.plainAdvance(p, prefix);
        p.style.inlineSize = (natural + parseFloat(getComputedStyle(p).fontSize) * 0.65) + 'px';
        Katsuji.apply(host);
        Katsuji.relaxBuiltinLineBreak(host);
        const before = alignment.liveEdges(p);
        Katsuji.processLine(p, 0);
        const step = alignment.liveEdges(p);
        Katsuji.applyHangAvoidance(host, { hanFallback: false });
        const after = alignment.liveEdges(p);
        const expected = prefix.includes('，') ? 0 : alignment.rails(p).width - natural;
        alignment.requireEdge(after[0].gap, prefix, expected);
        return [before, step, after];
      }, prefix);
      for (const [first, second] of rows) {
        expect(first.text).toBe(prefix);
        expect(second.text).toMatch(/^了」/);
      }
    }
  });

  test('撑行推出前有空：括号前空不加推出量', async function ({ page }) {
    await openExactHost(page, 12);
    await setParagraph(page, '一二三，四五六七八（九十一二三四五六七八九十甲乙丙丁戊己庚');
    var before = await page.evaluate(() => {
      var host = document.getElementById('host');
      window.Katsuji.apply(host);
      window.Katsuji.relaxBuiltinLineBreak(host);
      void host.offsetHeight;
      var p = document.querySelector('#host p');
      var found = null;
      for (var em = 7; em <= 14; em += 0.1) {
        host.style.width = em + 'em';
        void host.offsetHeight;
        var lines = window.Katsuji.measureBlockVisualLines(p).lines;
        if (lines.length < 2) continue;
        if (/（$/.test(lines[0].text)) {
          found = { widthEm: em, first: lines[0].text, visual: lines[0].lineVisualEm };
          break;
        }
      }
      if (!found) return null;
      host.style.width = found.visual + 0.15 + 'em';
      void host.offsetHeight;
      var again = window.Katsuji.measureBlockVisualLines(p).lines[0];
      return { first: again.text, visual: again.lineVisualEm };
    });
    expect(before).toBeTruthy();
    expect(before.first).toMatch(/（$/);

    var after = await page.evaluate(() => {
      var host = document.getElementById('host');
      var p = document.querySelector('#host p');
      window.Katsuji.resetHangAdjustments(host);
      var hit = window.Katsuji.processLine(p, 0);
      var layout = window.Katsuji.buildBlockLayout(p);
      var range = window.Katsuji.lineItemBounds(layout.items, layout.heads, 0);
      var commaGap = null;
      var openGap = null;
      for (var i = range.startIndex; i <= range.endIndex; i++) {
        if (layout.items[i].type !== 'char') continue;
        if (layout.items[i].ch === '，' && i + 1 <= range.endIndex && layout.items[i + 1].type === 'gap') {
          commaGap = layout.items[i + 1].el;
        }
        if (layout.items[i].ch === '（' && i > 0 && layout.items[i - 1].type === 'gap') {
          openGap = layout.items[i - 1].el;
        }
      }
      var lineEnd = null;
      if (hit && hit.parts) {
        for (var n = 0; n < hit.parts.length; n++) {
          if (hit.parts[n].kind === 'line-end') lineEnd = hit.parts[n];
        }
      }
      void host.offsetHeight;
      var first = window.Katsuji.measureBlockVisualLines(p).lines[0];
      return {
        branch: lineEnd && lineEnd.branch,
        usedPushFallback: lineEnd && lineEnd.usedPushFallback,
        gapCount: lineEnd && lineEnd.gaps ? lineEnd.gaps.length : 0,
        em: lineEnd && lineEnd.em,
        commaMl: commaGap ? commaGap.style.getPropertyValue('margin-inline-start') : '',
        openMl: openGap ? openGap.style.getPropertyValue('margin-inline-start') : '',
        first: first.text,
      };
    });
    expect(after.branch).toBe('5.2');
    expect(after.usedPushFallback).toBe(true);
    expect(after.gapCount).toBe(1);
    expect(after.em).toMatch(/^\d/);
    expect(after.commaMl).toMatch(/^\d/);
    expect(!(parseFloat(after.openMl) > 0)).toBe(true);
    expect(after.first).not.toMatch(/（$/);
  });

  test('非段末行尾是后有空、撑行时收成半角盒', async function ({ page }) {
    await openExactHost(page, 8);
    await setParagraph(page, '一二三四五六七。八九十一二三四五六七八九十');
    await page.evaluate(() => {
      var host = document.getElementById('host');
      window.Katsuji.apply(host);
      window.Katsuji.applyHangAvoidance(host);
    });
    var info = await page.evaluate(() => {
      var p = document.querySelector('#host p');
      var lines = window.Katsuji.measureBlockVisualLines(p).lines;
      var hit = [];
      for (var i = 0; i < lines.length - 1; i++) {
        var t = lines[i].text;
        var last = t.charAt(t.length - 1);
        if ('，。、；：？！'.indexOf(last) < 0) continue;
        var halfs = p.querySelectorAll('span.ts-half-punct');
        var wrapped = false;
        for (var h = 0; h < halfs.length; h++) {
          if ((halfs[h].textContent || '').indexOf(last) >= 0 && !halfs[h].getAttribute('data-ts-line-start-open')) {
            wrapped = true;
          }
        }
        hit.push({ line: t, last: last, wrapped: wrapped });
      }
      return { lineCount: lines.length, hit: hit };
    });
    expect(info.lineCount).toBeGreaterThan(1);
    expect(info.hit.length).toBeGreaterThan(0);
    await checkDenseEnding(page, '一二三四五六七', '。', false);
    info.hit.forEach(function (row) {
      expect(row.wrapped).toBe(true);
    });
  });

  test('撑行推出：连写已收的行尾逗号仍挂出去', async function ({ page }) {
    await openExactHost(page, 22);
    await setParagraph(
      page,
      '减十；学生证再九折。」有个孩子问：「妈妈，『利』是什么？」母亲想了想：「就是你想要、又不肯放手的东西。」孩子「哦」了一声，又问：「那『往』呢？」后面还有汉字汉字汉字汉字汉字汉字汉字汉字汉字汉字',
    );
    var info = await page.evaluate(() => {
      var host = document.getElementById('host');
      var p = host.querySelector('p');
      window.Katsuji.apply(host);
      window.Katsuji.applyHangAvoidance(host, {
        hangingPunctuation: { hangLeftIndent: true, hangLeft: false, hangRight: 'stops' },
      });
      var lines = window.Katsuji.measureBlockVisualLines(p).lines;
      var mama = null;
      for (var i = 0; i < lines.length; i++) {
        if (/妈妈，$/.test(lines[i].text || '')) mama = lines[i].text;
      }
      var hung = [];
      var halves = p.querySelectorAll('span.ts-half-punct');
      for (var h = 0; h < halves.length; h++) {
        if ((halves[h].textContent || '') !== '，') continue;
        hung.push({
          hang: halves[h].getAttribute('data-ts-hang-end') === '1',
          mr: halves[h].style.getPropertyValue('margin-inline-end'),
        });
      }
      return { mama: mama, hung: hung, lines: lines.map(function (l) { return l.text; }) };
    });
    expect(info.mama).toBeTruthy();
    const rows = await checkFilledLines(page);
    expect(rows.find(row => row.text === info.mama)).toMatchObject({ checked: true, hang: true });
    expect(info.hung.some(function (row) { return row.hang && row.mr === '-0.5em'; })).toBe(true);
  });
});

test.describe('步进', function () {
  test('下一步一次做完一行，而不是一处缝', async function ({ page }) {
    await openExactHost(page, 10);
    await setParagraph(page, '会议议题有三项：进说啊啊啊度汇报、风险排查、以及下阶段计划（含预算）请准时参加！');
    var kinds = await page.evaluate(() => {
      var host = document.getElementById('host');
      window.Katsuji.apply(host);
      window.Katsuji.resetHangAdjustments(host);
      var seen = [];
      for (var i = 0; i < 12; i++) {
        var hit = window.Katsuji.stepHangAvoidance(host);
        if (!hit) break;
        seen.push(hit.kind);
      }
      return seen;
    });
    expect(kinds.length).toBeGreaterThan(0);
    expect(kinds.every(function (k) { return k === 'line'; })).toBe(true);
  });
});

// These assertions inspect the half-boxes of live browser lines. The same
// prefixes followed by a word are checked against real coordinates in hang-boundary.
test.describe('标点悬挂', function () {
  test('无参不开悬挂：右边距不增，句读不进沟', async function ({ page }) {
    await openExactHost(page, 8);
    await setParagraph(page, '一二三四五六七。八九十一二三四五六七八九十天地玄黃宇宙洪荒日月');
    var info = await page.evaluate(() => {
      var host = document.getElementById('host');
      var p = host.querySelector('p');
      var before = getComputedStyle(p).paddingRight;
      window.Katsuji.apply(host);
      window.Katsuji.applyHangAvoidance(host);
      var after = getComputedStyle(p).paddingRight;
      var hung = p.querySelector('[data-ts-hang-end]');
      return { before: before, after: after, hung: !!hung };
    });
    expect(info.after).toBe(info.before);
    expect(info.hung).toBe(false);
  });

  test('作者右内边距与悬挂沟叠加，密排行报缺口，有标点空时齐边', async ({ page }) => {
    await openExactHost(page, 8.5);
    for (const prefix of ['一二三四五六七。', '一，三四五六七。']) {
      await setParagraph(page, prefix + '八九十一二三四五六七八九十天地玄黃宇宙洪荒日月');
      const info = await page.evaluate(() => {
        const host = document.getElementById('host');
        const p = host.querySelector('p');
        p.style.paddingRight = '0.2em';
        Katsuji.apply(host);
        Katsuji.applyHangAvoidance(host, { hangingPunctuation: { hangRight: 'stops' }, hanFallback: false });
        const css = getComputedStyle(p);
        const em = parseFloat(css.fontSize);
        return { left: parseFloat(css.paddingLeft), right: parseFloat(css.paddingRight), em,
          rows: alignment.squareEdges(p) };
      });
      requireEdge(info.right, '右内边距', info.em * 0.7);
      requireEdge(info.left, '左内边距', info.em * 0.5);
      const first = info.rows[0];
      expect(first).toMatchObject({ text: prefix, checked: true, hang: true });
      expect(info.rows[1].text[0]).toBe('八');
      const gutter = await hangGutter(page);
      expect(gutter.mr).toBe('-0.5em');
      requireEdge(gutter.overflow, '悬挂盒越过正文右缘的宽度', info.em / 2 - first.gap);
      if (prefix.includes('，')) requireEdge(first.gap, '补齐后正文');
      else expect(first.gap).toBeGreaterThan(1);
    }
  });

  test('挤进可悬挂：行内缝撑满，墨过内容盒右缘，不用 transform', async function ({ page }) {
    await openExactHost(page, 12);
    await setParagraph(page, '一，二三四五六七八，甲乙丙丁戊己庚辛壬癸子丑寅卯');
    var before = await page.evaluate(() => {
      var host = document.getElementById('host');
      var p = host.querySelector('p');
      window.Katsuji.apply(host);
      window.Katsuji.relaxBuiltinLineBreak(host);
      void host.offsetHeight;
      p.style.paddingRight = '0.5em';
      var found = null;
      for (var em = 6; em <= 14; em += 0.1) {
        host.style.width = em + 'em';
        void host.offsetHeight;
        var lines = window.Katsuji.measureBlockVisualLines(p).lines;
        if (lines.length < 2) continue;
        if (/，$/.test(lines[0].text) || lines[0].text.indexOf('，') < 0) continue;
        if (!/^，/.test(lines[1].text)) continue;
        host.style.width = lines[0].lineVisualEm + 0.4 + 0.5 + 'em';
        void host.offsetHeight;
        var again = window.Katsuji.measureBlockVisualLines(p).lines;
        if (again.length < 2 || /^，/.test(again[0].text) || !/^，/.test(again[1].text)) continue;
        if (again[0].text.indexOf('，') < 0) continue;
        found = { first: again[0].text, second: again[1].text };
        break;
      }
      return found;
    });
    expect(before).toBeTruthy();
    expect(before.first).toMatch(/，/);
    expect(before.second).toMatch(/^，/);

    var after = await page.evaluate(() => {
      var host = document.getElementById('host');
      var p = host.querySelector('p');
      window.Katsuji.resetHangAdjustments(host);
      p.style.paddingRight = '0.5em';
      var hit = window.Katsuji.processLine(p, 0, {
        hangingPunctuation: { hangRight: 'stops' },
      });
      void host.offsetHeight;
      var layout = window.Katsuji.buildBlockLayout(p);
      var range = window.Katsuji.lineItemBounds(layout.items, layout.heads, 0);
      var interiorPad = 0;
      for (var i = range.startIndex; i <= range.endIndex; i++) {
        if (layout.items[i].type !== 'char' || layout.items[i].ch !== '，') continue;
        if (i + 1 <= range.endIndex && layout.items[i + 1].type === 'gap') {
          interiorPad = parseFloat(getComputedStyle(layout.items[i + 1].el).paddingInlineStart) / layout.emPx;
        }
        break;
      }
      var end = p.querySelector('[data-ts-hang-end]');
      var lineEnd = null;
      if (hit && hit.parts) {
        for (var n = 0; n < hit.parts.length; n++) {
          if (hit.parts[n].kind === 'line-end') lineEnd = hit.parts[n];
        }
      }
      return {
        branch: lineEnd && lineEnd.branch,
        usedPushFallback: lineEnd && lineEnd.usedPushFallback,
        fillEm: lineEnd && lineEnd.fillEm,
        interiorPad: interiorPad,
        transform: end ? end.style.transform : '',
      };
    });
    expect(after.branch).toBe('5.1');
    expect(after.usedPushFallback).toBe(false);
    expect(after.fillEm).toBeGreaterThan(0.05);
    expect(after.interiorPad).toBeGreaterThan(0.05);
    expect(after.transform).toBe('');
    var gutter = await hangGutter(page);
    expect(gutter.hung).toBe(true);
    expect(gutter.ch).toMatch(/[，。、]/);
    requireEdge(gutter.bodyEdge, '悬挂前正文');
    requireEdge(gutter.stopEdge, '悬挂标点起点');
    expect(gutter.overflow).toBeGreaterThan(gutter.fs * 0.15);
  });

  test('抽 。」：串内连写先收半角，」才能跟上来', async function ({ page }) {
    await openExactHost(page, 29);
    await setParagraph(
      page,
      '《汉书》有云：「天下熙熙，皆为利来；天下攘攘，皆为利往。」这话放在今天，也并不过时。后面还有很多汉字汉字汉字汉字汉字汉字',
    );
    var info = await page.evaluate(() => {
      var host = document.getElementById('host');
      var p = host.querySelector('p');
      p.style.textIndent = '2em';
      host.style.width = '29em';
      window.Katsuji.apply(host);
      window.Katsuji.applyHangAvoidance(host, {
        hangingPunctuation: { hangLeft: true, hangRight: 'stops' },
      });
      var lines = window.Katsuji.measureBlockVisualLines(p).lines;
      var together = -1;
      for (var i = 0; i < lines.length; i++) {
        if (/往。」/.test((lines[i].text || '').replace(/\s+/g, ''))) together = i;
      }
      var periodHalf = false;
      var halfs = p.querySelectorAll('.ts-half-punct');
      for (var h = 0; h < halfs.length; h++) {
        if ((halfs[h].textContent || '').indexOf('。') >= 0) periodHalf = true;
      }
      return { together: together, text: together >= 0 ? lines[together].text : '', periodHalf: periodHalf };
    });
    expect(info.together).toBeGreaterThanOrEqual(0);
    expect(info.text).toMatch(/往。」/);
    expect(info.periodHalf).toBe(true);
    await checkFilledLines(page);
  });

  test('抽不可悬挂 」：第四步剩 0.5 也要摊满正文，不是停在沟里', async function ({ page }) {
    await openExactHost(page, 33);
    await setParagraph(
      page,
      '说、旅行手册、食谱……收银处贴着告示：「满百减十；学生证再九折。」有个孩子问：「妈妈」后面还有汉字汉字汉字汉字汉字',
    );
    var info = await page.evaluate(() => {
      var host = document.getElementById('host');
      host.style.width = '33em';
      window.Katsuji.apply(host);
      window.Katsuji.applyHangAvoidance(host, {
        hangingPunctuation: { hangLeft: false, hangRight: 'stops' },
      });
      var p = host.querySelector('p');
      var lines = window.Katsuji.measureBlockVisualLines(p).lines;

      var L = -1;
      for (var i = 0; i < lines.length; i++) {
        if (/折。」/.test((lines[i].text || '').replace(/\s+/g, ''))) {
          L = i;
          break;
        }
      }
      if (L < 0) return { found: false };
      const row = alignment.liveEdges(p, lines)[L];
      return {
        found: true,
        text: lines[L].text,
        row,
      };
    });
    expect(info.found).toBe(true);
    expect(info.text).toMatch(/折。」\s*$/);
    expect(info.row).toMatchObject({ hang: false, checked: true });
    requireEdge(info.row.gap, '末尾右括号半角盒');
  });

  test('抽段末 。：连写剩 0.5 也要摊满，句号进沟', async function ({ page }) {
    await openExactHost(page, 27);
    await setParagraph(page, '今英国议会所提之条件」「我相信是这正是美洲的共同心声。');
    const last = await page.evaluate(() => {
      const host = document.getElementById('host');
      Katsuji.apply(host);
      Katsuji.applyHangAvoidance(host, { hangingPunctuation: { hangRight: 'stops' } });
      const p = host.querySelector('p');
      return Katsuji.measureBlockVisualLines(p).lines.at(-1).renderedResidual;
    });
    const gutter = await hangGutter(page);
    expect(gutter).toMatchObject({ hung: true, ch: '。', mr: '-0.5em' });
    requireEdge(gutter.bodyEdge, '悬挂前正文');
    requireEdge(gutter.stopEdge, '悬挂标点起点');
    expect(last).not.toBeNull();
    expect(last).toBeCloseTo(-gutter.stopEdge, 2);
    expect(gutter.overflow).toBeGreaterThan(gutter.fs * 0.15);
  });

  test('行尾 」 默认不推出', async function ({ page }) {
    await openHost(page);
    await setParagraph(page, '一二三四五六七」八九十一二三四五六七八九十');
    await sizeToPrefix(page, 7, 1.5);
    var hung = await page.evaluate(() => {
      var host = document.getElementById('host');
      window.Katsuji.apply(host);
      window.Katsuji.applyHangAvoidance(host, {
        hangingPunctuation: { hangRight: 'stops' },
      });
      var p = host.querySelector('p');
      var end = p.querySelector('[data-ts-hang-end]');
      return !!(end && (end.textContent || '').indexOf('」') >= 0);
    });
    expect(hung).toBe(false);
    await checkDenseEnding(page, '一二三四五六七', '」', false);
  });

  test('开启悬挂左右 padding 各 +0.5em', async function ({ page }) {
    await openExactHost(page, 12);
    await setParagraph(page, '（一二三四五六七八九十一二三四五六七八九十');
    var pad = await page.evaluate(() => {
      var host = document.getElementById('host');
      var p = host.querySelector('p');
      var fs = parseFloat(getComputedStyle(p).fontSize);
      window.Katsuji.apply(host);
      window.Katsuji.applyHangAvoidance(host, {
        hangingPunctuation: { hangRight: 'stops' },
      });
      return {
        left: parseFloat(getComputedStyle(p).paddingLeft) / fs,
        right: parseFloat(getComputedStyle(p).paddingRight) / fs,
      };
    });
    expect(pad.left).toBeCloseTo(0.5, 2);
    expect(pad.right).toBeCloseTo(0.5, 2);
  });

  test('段末短行 。 不挂', async function ({ page }) {
    await openExactHost(page, 20);
    await setParagraph(page, '短句。');
    var hung = await page.evaluate(() => {
      var host = document.getElementById('host');
      window.Katsuji.apply(host);
      window.Katsuji.applyHangAvoidance(host, {
        hangingPunctuation: { hangRight: 'stops' },
      });
      return !!host.querySelector('[data-ts-hang-end]');
    });
    expect(hung).toBe(false);
  });

  test('取消调整拿掉我们加的 padding', async function ({ page }) {
    await openExactHost(page, 8);
    await setParagraph(page, '一二三四五六七。八九十一二三四五六七八九十天地玄黃宇宙洪荒日月');
    var pads = await page.evaluate(() => {
      var host = document.getElementById('host');
      var p = host.querySelector('p');
      var fs = parseFloat(getComputedStyle(p).fontSize);
      p.style.paddingRight = '0.2em';
      window.Katsuji.apply(host);
      window.Katsuji.applyHangAvoidance(host, {
        hangingPunctuation: { hangRight: 'stops' },
      });
      var midRight = parseFloat(getComputedStyle(p).paddingRight) / fs;
      var midLeft = parseFloat(getComputedStyle(p).paddingLeft) / fs;
      window.Katsuji.resetHangAdjustments(host);
      var afterRight = parseFloat(getComputedStyle(p).paddingRight) / fs;
      var afterLeft = parseFloat(getComputedStyle(p).paddingLeft) / fs;
      return { midRight: midRight, midLeft: midLeft, afterRight: afterRight, afterLeft: afterLeft };
    });
    expect(pads.midRight).toBeCloseTo(0.7, 2);
    expect(pads.midLeft).toBeCloseTo(0.5, 2);
    expect(pads.afterRight).toBeCloseTo(0.2, 2);
    expect(pads.afterLeft).toBeCloseTo(0, 2);
  });

  test('首行 text-indent 计入行宽（悬挂关）', async function ({ page }) {
    await openExactHost(page, 16);
    var info = await page.evaluate(() => {
      var host = document.getElementById('host');
      host.innerHTML = '';
      var p = document.createElement('p');
      p.textContent = '字字字字字字字字字字字字字字字字字字字字字字字字';
      p.style.textIndent = '2em';
      host.appendChild(p);
      window.Katsuji.apply(host);
      window.Katsuji.relaxBuiltinLineBreak(host);
      void host.offsetHeight;
      var layout = window.Katsuji.buildBlockLayout(p);
      return {
        maxEm: layout.maxEm,
        indentEm: layout.indentEm,
        firstLineMax: window.Katsuji.lineMaxEm(layout.maxEm, layout.indentEm, 0),
        secondLineMax: window.Katsuji.lineMaxEm(layout.maxEm, layout.indentEm, 1),
      };
    });
    expect(info.indentEm).toBeCloseTo(2, 2);
    expect(info.firstLineMax).toBeCloseTo(info.maxEm - 2, 2);
    expect(info.secondLineMax).toBeCloseTo(info.maxEm, 2);
  });

  test('半角盒不继承段首 text-indent', async function ({ page }) {
    await openExactHost(page, 8.5);
    await setParagraph(page, '一二三四五六七。八九十一二三四五六七八九十天地玄黃宇宙洪荒日月');
    var indent = await page.evaluate(() => {
      var host = document.getElementById('host');
      var p = host.querySelector('p');
      window.Katsuji.apply(host);
      window.Katsuji.applyHangAvoidance(host, {
        hangingPunctuation: { hangRight: 'stops' },
      });
      p.style.textIndent = '2em';
      void host.offsetHeight;
      var half = p.querySelector('span.ts-half-punct');
      return half ? getComputedStyle(half).textIndent : null;
    });
    expect(indent).toBeTruthy();
    requireEdge(parseFloat(indent), '半角盒缩进');
  });
});

test.describe('置中标点', function () {
  test('置中时。与？左右各一条半倍缝，不叠缝', async function ({ page }) {
    await openExactHost(page, 20);
    await setParagraph(page, '汉。汉？汉');
    var info = await page.evaluate(() => {
      window.Katsuji.setPunctConfig({ punctAlign: 'center' });
      window.Katsuji.apply(document.getElementById('host'));
      var p = document.querySelector('#host p');
      var items = window.Katsuji.flattenParagraph(p);
      var seq = [];
      for (var i = 0; i < items.length; i++) {
        if (items[i].type === 'char') seq.push(items[i].ch);
        else seq.push(items[i].el.getAttribute('data-ts-open-gap') === '1' ? '[open]' : '[after]');
      }
      window.Katsuji.setPunctConfig({ punctAlign: 'corner' });
      return seq;
    });
    expect(info).toEqual([
      '汉',
      '[open]',
      '。',
      '[after]',
      '汉',
      '[open]',
      '？',
      '[after]',
      '汉',
    ]);
  });

  test('置中点号两侧半倍空；摊剩余半权', async function ({ page }) {
    await openExactHost(page);
    const prefix = '一二三）五六七。八九十';
    await setParagraph(page, prefix + '一二三四五六七八九十天地玄黃宇宙洪荒日月');
    await sizeToPrefix(page, prefix.length, 0.25, 0);
    const { first, gaps } = await page.evaluate(() => {
      const host = document.getElementById('host');
      const p = host.querySelector('p');
      Katsuji.setPunctConfig({ punctAlign: 'center' });
      Katsuji.apply(host);
      Katsuji.applyHangAvoidance(host, { hangingPunctuation: { hangRight: 'none' } });
      const [first] = alignment.liveEdges(p);
      // The push and the final correction may use margin and padding respectively.
      const gaps = [...p.querySelectorAll('.ts-gap')].map(gap => ({
        half: gap.getAttribute('data-ts-half-gap') === '1',
        advance: gap.getBoundingClientRect().width + parseFloat(getComputedStyle(gap).marginInlineStart),
      }));
      Katsuji.setPunctConfig({ punctAlign: 'corner' });
      return { first, gaps };
    });
    expect(first).toMatchObject({ checked: true, text: prefix });
    requireEdge(first.gap, first.text);
    expect(gaps.map(gap => gap.half)).toEqual([false, true, true]);
    expect(gaps[0].advance).toBeGreaterThan(0);
    for (const gap of gaps.slice(1)) requireEdge(gap.advance, '句号两侧各半权', gaps[0].advance / 2, 0.025);
  });

  test('行首。锁前缝；）」收后有空；。」包。居中半角', async function ({ page }) {
    await openExactHost(page, 16);
    await setParagraph(page, '。行首点号后面还有很多汉字用来撑开这一行避免过短）」文。」文');
    var info = await page.evaluate(() => {
      var host = document.getElementById('host');
      window.Katsuji.setPunctConfig({ punctAlign: 'center' });
      window.Katsuji.apply(host);
      window.Katsuji.applyHangAvoidance(host);
      var p = host.querySelector('p');
      var first = p.querySelector('[data-ts-line-start-open-gap]');
      var halves = Array.prototype.map.call(p.querySelectorAll('span.ts-half-punct'), function (el) {
        return {
          ch: el.textContent,
          center: el.getAttribute('data-ts-center-hang') === '1',
        };
      });
      window.Katsuji.setPunctConfig({ punctAlign: 'corner' });
      return {
        locked: !!first,
        halves: halves,
      };
    });
    expect(info.locked).toBe(true);
    expect(info.halves.some(function (h) { return h.ch === '）' && !h.center; })).toBe(true);
    expect(info.halves.some(function (h) { return h.ch.indexOf('。') >= 0 && h.center; })).toBe(true);
    expect(info.halves.some(function (h) { return h.ch === '」' && !h.center; })).toBe(false);
  });

  test('。」包。居中半角；双侧无缝；」不收', async function ({ page }) {
    await openExactHost(page, 20);
    await setParagraph(page, '汉字汉字。」汉字汉字汉字');
    var info = await page.evaluate(() => {
      var host = document.getElementById('host');
      window.Katsuji.setPunctConfig({ punctAlign: 'center' });
      window.Katsuji.apply(host);
      window.Katsuji.applyHangAvoidance(host);
      var p = host.querySelector('p');
      var halves = Array.prototype.map.call(p.querySelectorAll('span.ts-half-punct'), function (el) {
        return {
          ch: el.textContent,
          center: el.getAttribute('data-ts-center-hang') === '1',
        };
      });
      var items = window.Katsuji.flattenParagraph(p);
      var stopBefore = false;
      var stopAfter = false;
      for (var i = 0; i < items.length; i++) {
        if (items[i].type !== 'char' || items[i].ch !== '。') continue;
        stopBefore = i > 0 && items[i - 1].type === 'gap';
        stopAfter = i + 1 < items.length && items[i + 1].type === 'gap';
        break;
      }
      window.Katsuji.setPunctConfig({ punctAlign: 'corner' });
      return { halves: halves, stopBefore: stopBefore, stopAfter: stopAfter };
    });
    expect(info.halves.some(function (h) { return h.ch.indexOf('。') >= 0 && h.center; })).toBe(true);
    expect(info.halves.some(function (h) { return h.ch.indexOf('」') >= 0; })).toBe(false);
    expect(info.stopBefore).toBe(false);
    expect(info.stopAfter).toBe(false);
  });

  test('》，只包》；，不进盒；朝内缝与，双侧缝去掉', async function ({ page }) {
    await openExactHost(page, 20);
    await setParagraph(page, '汉字《书名》，汉字汉字汉字');
    var info = await page.evaluate(() => {
      var host = document.getElementById('host');
      window.Katsuji.setPunctConfig({ punctAlign: 'center' });
      window.Katsuji.apply(host);
      window.Katsuji.applyHangAvoidance(host);
      var p = host.querySelector('p');
      var halves = Array.prototype.map.call(p.querySelectorAll('span.ts-half-punct'), function (el) {
        return {
          ch: el.textContent,
          center: el.getAttribute('data-ts-center-hang') === '1',
        };
      });
      var items = window.Katsuji.flattenParagraph(p);
      var commaBefore = false;
      var commaAfter = false;
      for (var i = 0; i < items.length; i++) {
        if (items[i].type !== 'char' || items[i].ch !== '，') continue;
        commaBefore = i > 0 && items[i - 1].type === 'gap';
        commaAfter = i + 1 < items.length && items[i + 1].type === 'gap';
        break;
      }
      window.Katsuji.setPunctConfig({ punctAlign: 'corner' });
      return { halves: halves, commaBefore: commaBefore, commaAfter: commaAfter };
    });
    expect(info.halves.some(function (h) { return h.ch.indexOf('，') >= 0; })).toBe(false);
    expect(info.halves.some(function (h) { return h.ch.indexOf('》') >= 0 && !h.center; })).toBe(true);
    expect(info.commaBefore).toBe(false);
    expect(info.commaAfter).toBe(false);
  });

  test('」，只包」；，不进盒', async function ({ page }) {
    await openExactHost(page, 20);
    await setParagraph(page, '汉字汉字」，汉字汉字汉字');
    var info = await page.evaluate(() => {
      var host = document.getElementById('host');
      window.Katsuji.setPunctConfig({ punctAlign: 'center' });
      window.Katsuji.apply(host);
      window.Katsuji.applyHangAvoidance(host);
      var p = host.querySelector('p');
      var halves = Array.prototype.map.call(p.querySelectorAll('span.ts-half-punct'), function (el) {
        return {
          ch: el.textContent,
          center: el.getAttribute('data-ts-center-hang') === '1',
        };
      });
      window.Katsuji.setPunctConfig({ punctAlign: 'corner' });
      return { halves: halves };
    });
    expect(info.halves.some(function (h) { return h.ch.indexOf('，') >= 0; })).toBe(false);
    expect(info.halves.some(function (h) { return h.ch.indexOf('」') >= 0 && !h.center; })).toBe(true);
  });

  test('，「只包「；，不进盒', async function ({ page }) {
    await openExactHost(page, 20);
    await setParagraph(page, '汉字汉字，「汉字汉字汉字');
    var info = await page.evaluate(() => {
      var host = document.getElementById('host');
      window.Katsuji.setPunctConfig({ punctAlign: 'center' });
      window.Katsuji.apply(host);
      window.Katsuji.applyHangAvoidance(host);
      var p = host.querySelector('p');
      var halves = Array.prototype.map.call(p.querySelectorAll('span.ts-half-punct'), function (el) {
        return {
          ch: el.textContent,
          center: el.getAttribute('data-ts-center-hang') === '1',
        };
      });
      window.Katsuji.setPunctConfig({ punctAlign: 'corner' });
      return { halves: halves };
    });
    expect(info.halves.some(function (h) { return h.ch.indexOf('，') >= 0; })).toBe(false);
    expect(info.halves.some(function (h) { return h.ch.indexOf('「') >= 0 && !h.center; })).toBe(true);
  });

  test('」。只包」；。不进盒（双侧缝去掉）', async function ({ page }) {
    await openExactHost(page, 20);
    await setParagraph(page, '汉字汉字」。汉字汉字汉字');
    var info = await page.evaluate(() => {
      var host = document.getElementById('host');
      window.Katsuji.setPunctConfig({ punctAlign: 'center' });
      window.Katsuji.apply(host);
      window.Katsuji.applyHangAvoidance(host);
      var p = host.querySelector('p');
      var halves = Array.prototype.map.call(p.querySelectorAll('span.ts-half-punct'), function (el) {
        return {
          ch: el.textContent,
          center: el.getAttribute('data-ts-center-hang') === '1',
        };
      });
      var items = window.Katsuji.flattenParagraph(p);
      var stopBefore = false;
      var stopAfter = false;
      for (var i = 0; i < items.length; i++) {
        if (items[i].type !== 'char' || items[i].ch !== '。') continue;
        stopBefore = i > 0 && items[i - 1].type === 'gap';
        stopAfter = i + 1 < items.length && items[i + 1].type === 'gap';
        break;
      }
      window.Katsuji.setPunctConfig({ punctAlign: 'corner' });
      return { halves: halves, stopBefore: stopBefore, stopAfter: stopAfter };
    });
    expect(info.halves.some(function (h) { return h.ch.indexOf('。') >= 0; })).toBe(false);
    expect(info.halves.some(function (h) { return h.ch.indexOf('」') >= 0 && !h.center; })).toBe(true);
    expect(info.stopBefore).toBe(false);
    expect(info.stopAfter).toBe(false);
  });

  test('行尾；包居中半角盒', async function ({ page }) {
    await openHost(page);
    await setParagraph(page, '一二三四五六七；八九十一二三四五六七八九十天地玄黃宇宙洪荒日月');
    // Two half-em hanging gutters and the half-em semicolon follow the measured prefix.
    await sizeToPrefix(page, 7, 1.5);
    var info = await page.evaluate(() => {
      var host = document.getElementById('host');
      window.Katsuji.setPunctConfig({ punctAlign: 'center' });
      window.Katsuji.apply(host);
      window.Katsuji.applyHangAvoidance(host, {
        hangingPunctuation: { hangRight: 'stops' },
      });
      var p = host.querySelector('p');
      var stop = Array.prototype.filter.call(p.querySelectorAll('span.ts-half-punct'), function (el) {
        return el.textContent === '；';
      })[0];
      var glyph = stop && stop.querySelector('[data-ts-center-hang-glyph]');
      var items = window.Katsuji.flattenParagraph(p);
      var beforeLocked = false;
      var afterLocked = false;
      for (var i = 0; i < items.length; i++) {
        if (items[i].type !== 'char' || items[i].ch !== '；') continue;
        if (i > 0 && items[i - 1].type === 'gap') {
          beforeLocked = items[i - 1].el.getAttribute('data-ts-line-end-gap') === '1';
        }
        if (i + 1 < items.length && items[i + 1].type === 'gap') {
          afterLocked = items[i + 1].el.getAttribute('data-ts-line-end-gap') === '1';
        }
        break;
      }
      return {
        wrapped: !!stop,
        center: !!(stop && stop.getAttribute('data-ts-center-hang') === '1'),
        innerMl: glyph ? glyph.style.getPropertyValue('margin-inline-start') : '',
        hung: !!(stop && stop.getAttribute('data-ts-hang-end') === '1'),
        beforeLocked: beforeLocked,
        afterLocked: afterLocked,
      };
    });
    expect(info.wrapped).toBe(true);
    expect(info.center).toBe(true);
    expect(info.innerMl).toBe('-0.25em');
    expect(info.hung).toBe(false);
    await checkDenseEnding(page, '一二三四五六七', '；', false);
    expect(info.beforeLocked).toBe(true);
    expect(info.afterLocked).toBe(true);
  });

  test('挂。是居中盒不是左裁', async function ({ page }) {
    await openExactHost(page, 8.5);
    await setParagraph(page, '一二三四五六七。八九十一二三四五六七八九十天地玄黃宇宙洪荒日月');
    var info = await page.evaluate(() => {
      var host = document.getElementById('host');
      window.Katsuji.setPunctConfig({ punctAlign: 'center' });
      window.Katsuji.apply(host);
      window.Katsuji.applyHangAvoidance(host, {
        hangingPunctuation: { hangRight: 'stops' },
      });
      var p = host.querySelector('p');
      var hung = p.querySelector('[data-ts-center-hang]');
      var glyph = hung && hung.querySelector('[data-ts-center-hang-glyph]');
      var items = window.Katsuji.flattenParagraph(p);
      var beforeLocked = false;
      var afterLocked = false;
      for (var i = 0; i < items.length; i++) {
        if (items[i].type !== 'char' || items[i].ch !== '。') continue;
        if (i > 0 && items[i - 1].type === 'gap') {
          beforeLocked = items[i - 1].el.getAttribute('data-ts-line-end-gap') === '1';
        }
        if (i + 1 < items.length && items[i + 1].type === 'gap') {
          afterLocked = items[i + 1].el.getAttribute('data-ts-line-end-gap') === '1';
        }
        break;
      }
      return {
        hung: !!hung,
        hangEnd: !!(hung && hung.getAttribute('data-ts-hang-end') === '1'),
        innerMl: glyph ? glyph.style.getPropertyValue('margin-inline-start') : '',
        align: hung ? getComputedStyle(hung).textAlign : '',
        beforeLocked: beforeLocked,
        afterLocked: afterLocked,
      };
    });
    expect(info.hung).toBe(true);
    expect(info.hangEnd).toBe(true);
    await checkDenseEnding(page, '一二三四五六七', '。', true);
    expect(info.innerMl).toBe('-0.25em');
    expect(info.beforeLocked).toBe(true);
    expect(info.afterLocked).toBe(true);
  });

  test('重跑补回点号前缝且不叠缝', async function ({ page }) {
    await openExactHost(page, 20);
    await setParagraph(page, '汉。汉');
    var info = await page.evaluate(() => {
      var host = document.getElementById('host');
      window.Katsuji.setPunctConfig({ punctAlign: 'center' });
      window.Katsuji.apply(host);
      var p = host.querySelector('p');
      var open = p.querySelector('[data-ts-open-gap]');
      if (open && open.parentNode) open.parentNode.removeChild(open);
      window.Katsuji.applyHangAvoidance(host);
      var items = window.Katsuji.flattenParagraph(p);
      var seq = [];
      for (var i = 0; i < items.length; i++) {
        if (items[i].type === 'char') seq.push(items[i].ch);
        else seq.push(items[i].el.getAttribute('data-ts-open-gap') === '1' ? '[open]' : '[after]');
      }
      window.Katsuji.setPunctConfig({ punctAlign: 'corner' });
      return seq;
    });
    expect(info).toEqual(['汉', '[open]', '。', '[after]', '汉']);
  });

  test('满行：「 收右之后不把捉刀摊出，也不给行内缝加 1em+', async function ({ page }) {
    await openHost(page);
    await page.evaluate(() => {
      var host = document.getElementById('host');
      host.innerHTML = '';
      var p = document.createElement('p');
      p.style.textIndent = '2em';
      p.textContent =
        '（第三次联席会，含预算）议题有三项：「进度汇报、风险排查、以及下阶段计划（含印刷、纸张、装订）」。请准时参加！会上有人提起《红楼梦》，说它是一部奇书，而「脂砚斋」批语更让读者着迷：你怎么看？另有人反问：「批语是作者自拟，还是他人捉刀？」争论未决，主席只得敲槌：「先记下来，会后再议。」散会时已近黄昏，走廊里还能听见：「《石头记》……脂批……真伪……」';
      host.appendChild(p);
    });
    await sizeToPrefix(page, 30);
    var info = await page.evaluate(() => {
      var host = document.getElementById('host');
      var p = host.querySelector('p');
      window.Katsuji.setPunctConfig({ punctAlign: 'center' });
      window.Katsuji.apply(host);
      window.Katsuji.resetHangAdjustments(host);
      var opts = {
        hangingPunctuation: { hangLeftIndent: true, hangLeft: false, hangRight: 'stops' },
      };
      var fills = [];
      for (var s = 0; s < 16; s++) {
        var hit = window.Katsuji.stepHangAvoidance(host, opts);
        if (!hit) break;
        var part = (hit.parts || []).filter(function (x) {
          return x.kind === 'line-end';
        })[0];
        if (part && part.fillEm > 0.6) {
          fills.push({ fillEm: part.fillEm, branch: part.branch, L: hit.lineIndex });
        }
      }
      var layout = window.Katsuji.buildBlockLayout(p);
      var lines = [];
      var maxPad = 0;
      if (layout) {
        for (var i = 0; i < layout.heads.length; i++) {
          var r = window.Katsuji.lineItemBounds(layout.items, layout.heads, i);
          var m = window.Katsuji.measureLineVisualMetricsPx(p, layout.items, r.startIndex, r.endIndex);
          var text = (m.text || '').replace(/\s+/g, '');
          lines.push(text);
          for (var g = r.startIndex; g <= r.endIndex && g < layout.items.length; g++) {
            if (layout.items[g].type !== 'gap') continue;
            var pl = parseFloat(getComputedStyle(layout.items[g].el).paddingInlineStart);
            var em = pl / layout.emPx;
            maxPad = Math.max(em, maxPad);
          }
        }
      }
      return {
        fills: fills,
        maxPad: maxPad,
        hasDao: lines.some(function (t) {
          return t.indexOf('还是他人捉刀') !== -1;
        }),
        brokeAtNi: lines.some(function (t) {
          return /自拟，$/.test(t) && t.indexOf('捉刀') < 0;
        }),
      };
    });
    expect(info.fills).toEqual([]);
    expect(info.maxPad).toBeLessThan(0.6);
    await checkFilledLines(page);
    expect(info.hasDao).toBe(true);
    expect(info.brokeAtNi).toBe(false);
  });
});

test.describe('Ruby 适配：不扫注音、不切 ruby', function () {
  test('flatten 只有底，没有 rt；ruby 里不插缝', async function ({ page }) {
    await openExactHost(page, 20);
    await setHtml(page, '甲<ruby>漢字<rt>ㄏㄢˋㄗˋ</rt></ruby>乙');
    await page.evaluate(() => window.Katsuji.apply(document.getElementById('host')));
    var info = await page.evaluate(() => {
      var p = document.querySelector('#host p');
      var items = window.Katsuji.flattenParagraph(p);
      var text = items
        .filter(function (it) {
          return it.type === 'char';
        })
        .map(function (it) {
          return it.ch;
        })
        .join('');
      var ruby = p.querySelector('ruby');
      return {
        text: text,
        rubyGaps: ruby ? ruby.querySelectorAll('span.ts-gap').length : -1,
        rtGaps: p.querySelector('rt') ? p.querySelector('rt').querySelectorAll('span.ts-gap').length : -1,
      };
    });
    expect(info.text).toBe('甲漢字乙');
    expect(info.rubyGaps).toBe(0);
    expect(info.rtGaps).toBe(0);
  });

  test('挂完不把注音认成新行；ruby 里不包半角盒', async function ({ page }) {
    await openExactHost(page, 20);
    await setHtml(page, '前<ruby>「漢」<rt>かん</rt></ruby>后。');
    await page.evaluate(() => {
      window.Katsuji.apply(document.getElementById('host'));
      window.Katsuji.applyHangAvoidance(document.getElementById('host'), {
        hangingPunctuation: { hangRight: 'stops', hangLeftIndent: false, hangLeft: false },
      });
    });
    var info = await page.evaluate(() => {
      var p = document.querySelector('#host p');
      var layout = window.Katsuji.buildBlockLayout(p);
      var lines = [];
      if (layout) {
        for (var i = 0; i < layout.heads.length; i++) {
          var r = window.Katsuji.lineItemBounds(layout.items, layout.heads, i);
          var lc = window.Katsuji.lineCharsFromItems(layout.items, r.startIndex, r.endIndex);
          lines.push(lc.text);
        }
      }
      var ruby = p.querySelector('ruby');
      var style = document.getElementById('ts-ruby-skip-line-break');
      return {
        lines: lines,
        visible: alignment.liveEdges(p).map(row => row.text),
        rubyGaps: ruby ? ruby.querySelectorAll('span.ts-gap').length : -1,
        rubyWraps: ruby
          ? ruby.querySelectorAll('span.ts-half-punct, span.ts-line-end-half').length
          : -1,
        hasSkipStyle: !!(style && document.getElementById('host').getAttribute('data-ts-relax') === '1'),
      };
    });
    expect(info.hasSkipStyle).toBe(true);
    expect(info.lines).toEqual(['前「漢」后。']);
    expect(info.visible).toEqual(info.lines);
    expect(info.rubyGaps).toBe(0);
    expect(info.rubyWraps).toBe(0);
  });
});

test.describe('量宽：连续正文整段 Range', function () {
  test('挤进量随候选组的实际字宽变化', async function ({ page }) {
    await openHost(page);
    var results = await page.evaluate(() => {
      var host = document.getElementById('host');
      var katsuji = window.Katsuji;
      var prefix = 'MMMMMM';
      var p = document.createElement('p');
      p.style.fontFamily = 'Arial, sans-serif';
      host.replaceChildren(p);
      host.style.width = '30em';
      p.textContent = prefix;
      var range = document.createRange();
      range.selectNodeContents(p);
      host.style.width = (range.getBoundingClientRect().width + 0.5) + 'px';
      katsuji.relaxBuiltinLineBreak(host);

      return ['i', 'W'].map(ch => {
        p.textContent = prefix + ch + prefix;
        var layout = katsuji.buildBlockLayout(p);
        var second = layout.items[layout.heads[1]];
        range.setStart(second.node, second.offset);
        range.setEnd(second.node, second.offset + ch.length);
        var widthEm = range.getBoundingClientRect().width / layout.emPx;
        var pullAmount;
        katsuji.processLine(p, 0, { strategyDecider: em => { pullAmount = em; return 'none'; } });
        return { head: second.ch, widthEm: widthEm, pullAmount: pullAmount };
      });
    });
    expect(results.map(result => result.head)).toEqual(['i', 'W']);
    var [narrow, wide] = results;
    expect(wide.widthEm - narrow.widthEm).toBeGreaterThan(0.3);
    expect(wide.pullAmount - narrow.pullAmount).toBeCloseTo(wide.widthEm - narrow.widthEm, 3);
  });

  test('分行和量宽的 Range 都以完整代理对为单位', async function ({ page }) {
    await openExactHost(page, 20);
    await setParagraph(page, '甲𠮷乙🚀');
    var info = await page.evaluate(() => {
      var p = document.querySelector('#host p');
      var katsuji = window.Katsuji;
      var offsets = [];
      var original = Range.prototype.getBoundingClientRect;
      Range.prototype.getBoundingClientRect = function () {
        if (this.startContainer === p.firstChild && this.endContainer === p.firstChild) {
          offsets.push([this.startOffset, this.endOffset]);
        }
        return original.call(this);
      };
      try {
        var layout = katsuji.buildBlockLayout(p);
        var line = katsuji.measureBlockVisualLines(p).lines[0];
        return {
          items: layout.items.map(item => [item.ch, item.offset]),
          charCount: line.charCount,
          offsets: offsets,
        };
      } finally {
        Range.prototype.getBoundingClientRect = original;
      }
    });
    expect(info.items).toEqual([['甲', 0], ['𠮷', 1], ['乙', 3], ['🚀', 4]]);
    expect(info.charCount).toBe(4);
    expect(info.offsets).toContainEqual([1, 3]);
    expect(info.offsets).toContainEqual([4, 6]);
    expect(info.offsets).toContainEqual([0, 6]);
    expect(info.offsets.flat()).not.toContain(2);
    expect(info.offsets.flat()).not.toContain(5);
  });

  test('无缝汉拉混排：charWidth 贴近首字→末字墨跨度，不大于逐字累加', async function ({ page }) {
    await openExactHost(page, 40);
    await setParagraph(page, '排CSS可以把整块正文切到竖排模式配合');
    var info = await page.evaluate(() => {
      var p = document.querySelector('#host p');
      window.Katsuji.apply(p.parentElement);
      window.Katsuji.relaxBuiltinLineBreak(p.parentElement);
      void p.offsetHeight;
      var layout = window.Katsuji.buildBlockLayout(p);
      var rr = window.Katsuji.lineItemBounds(layout.items, layout.heads, 0);
      var m = window.Katsuji.measureLineVisualMetricsPx(p, layout.items, rr.startIndex, rr.endIndex);

      var chars = [];
      for (var i = rr.startIndex; i <= rr.endIndex; i++) {
        if (layout.items[i].type !== 'char') continue;
        if (/\s/.test(layout.items[i].ch)) continue;
        chars.push(layout.items[i]);
      }
      var sum = 0;
      for (var c = 0; c < chars.length; c++) {
        var r = document.createRange();
        r.setStart(chars[c].node, chars[c].offset);
        r.setEnd(chars[c].node, chars[c].offset + 1);
        sum += r.getBoundingClientRect().width;
      }
      var a = chars[0];
      var z = chars[chars.length - 1];
      var span = document.createRange();
      span.setStart(a.node, a.offset);
      span.setEnd(z.node, z.offset + 1);
      var spanPx = span.getBoundingClientRect().width;
      return {
        charWidthPx: +m.charWidthPx.toFixed(2),
        sumPx: +sum.toFixed(2),
        spanPx: +spanPx.toFixed(2),
        gapPmPx: +m.gapPmPx.toFixed(2),
      };
    });
    // 无缝时字宽应贴近整段墨跨度
    requireEdge(info.charWidthPx, '连续正文的自然宽度', info.spanPx);
    // 若逐字累加虚高，整段量不得跟着偏肥
    expect(info.charWidthPx).toBeLessThanOrEqual(info.sumPx + 0.5);
    expect(info.gapPmPx).toBe(0);
  });
});
