import { test, expect } from '@playwright/test';
import { requireEdge } from '../support/alignment.js';
import { openExactHost } from '../support/host.js';

test.beforeEach(async ({ page }) => {
  await openExactHost(page);
});

test('连续省略号和破折号按实测宽度整组移动，刚好放得下时不提前断', async ({ page }) => {
  const results = await page.evaluate(async () => {
    const host = document.querySelector('#host');
    host.style.width = 'auto';
    const p = document.createElement('p');
    host.replaceChildren(p);
    p.style.cssText = 'font-size:18.5px;line-height:1.6;text-indent:0;padding-inline:2.0625px 3.875px';
    const prefix = '天地玄';
    const group = '黃……——';
    const whole = prefix + group;
    p.textContent = whole + '宇宙洪荒。';
    await document.fonts.ready;
    const results = [];
    for (const mode of ['horizontal-tb', 'vertical-rl', 'vertical-lr']) {
      p.style.writingMode = mode;
      const full = alignment.plainAdvance(p, whole);
      const short = alignment.plainAdvance(p, prefix);
      for (const step of [-0.125, 0, 0.125]) {
        p.style.inlineSize = full + step + 'px';
        Katsuji.apply(host);
        const original = p.cloneNode(true);
        const width = alignment.rails(p).width;
        for (const lineBreakStrategy of ['auto', 'optimal']) {
          Katsuji.applyHangAvoidance(host, { lineBreakStrategy, hanFallback: false, hangingPunctuation: false });
          const lines = Katsuji.measureBlockVisualLines(p).lines;
          const rows = alignment.physicalRows(p, lines);
          const key = [mode, lineBreakStrategy, step].join(' ');
          if (rows.length < 2 || rows.map(r => r.text).join('') !== whole + '宇宙洪荒。' ||
              rows[0].text !== (step < 0 ? prefix : whole) ||
              (step < 0 && !rows[1].text.startsWith(group))) {
            throw Error(key + ' 断点错误 ' + rows.map(r => r.text).join('/'));
          }
          const expected = width - (step < 0 ? short : full);
          alignment.requireEdge(rows[0].gap, key + ' 实际缺口', expected);
          alignment.requireEdge(lines[0].renderedResidual, key + ' 引擎读数', expected);
          if (step === 0) alignment.requireEdge(rows[0].gap, key + ' 刚好贴边');
          results.push(rows[0].gap);
          Katsuji.resetHangAdjustments(host);
          if (!p.isEqualNode(original)) throw Error(key + ' 复位不完整');
        }
      }
    }
    return results;
  });
  expect(results).toHaveLength(18);
});

test('显式传入内置逐行策略也按半倍缝计算，不能因此拆开括号', async ({ page }) => {
  const failures = await page.evaluate(async () => {
    const host = document.querySelector('#host');
    host.removeAttribute('id');
    host.style.cssText = 'font:16px/1.5 PingFang SC,sans-serif';
    Katsuji.setPunctConfig({ punctAlign: 'center', rotateColon: true });
    const p = document.createElement('p');
    host.replaceChildren(p);
    p.textContent = '甲，【乙】丙丁戊。己庚辛壬';
    await document.fonts.ready;
    Katsuji.apply(host);
    const wrong = [];
    for (const mode of ['horizontal-tb', 'vertical-rl', 'vertical-lr', 'sideways-rl', 'sideways-lr']) {
      for (const width of [59, 64, 68, 80]) for (const hang of [true, false]) {
        p.style.cssText = 'margin:0;inline-size:' + width + 'px;writing-mode:' + mode;
        const before = p.cloneNode(true);
        function render(strategyDecider) {
          Katsuji.applyHangAvoidance(host, {
            lineBreakStrategy: 'local', hanFallback: false, snapToEm: false,
            hangingPunctuation: hang && { hangRight: 'stops' }, hang: { strategyDecider },
          });
          const rows = alignment.liveEdges(p).map(row => [row.text, row.edge]);
          Katsuji.resetHangAdjustments(host);
          if (!p.isEqualNode(before)) throw Error(mode + ' 复位失败');
          return rows;
        }
        const implicit = render(Katsuji.config.hang.strategyDecider);
        const explicit = render(Katsuji.defaultStrategyDecider('pull'));
        if (!explicit.some(([text]) => text.includes('【乙】')) ||
            JSON.stringify(explicit) !== JSON.stringify(implicit)) {
          wrong.push({ mode, width, hang, implicit, explicit });
        }
      }
    }
    return wrong;
  });
  expect(failures).toEqual([]);
});

test('开括号跨标签或成串时随正文换行，复制、重排和复位都保留原文', async ({ page }) => {
  const results = await page.evaluate(() => {
    const host = document.querySelector('#host');
    const results = [];
    const select = p => {
      const selection = getSelection();
      selection.selectAllChildren(p);
      const value = selection.toString();
      selection.removeAllRanges();
      return value;
    };
    for (const mode of ['horizontal-tb', 'vertical-rl', 'vertical-lr']) {
      for (const [html, width, head, veto = false] of [
        ['甲乙丙丁<span>「</span>戊」己庚辛', 96.625, '「戊」'],
        ['甲乙丙丁「<em>戊</em>」己庚辛', 96.625, '「戊」'],
        ['甲乙丙丁「『戊』」己庚辛', 108, '「『戊』」'],
        ['甲乙丙丁「<br>戊」己庚辛', 96.625, '戊」'],
        ['甲乙丙丁<span>「</span>戊」己庚辛', 96.625, '戊」', true],
      ]) {
        const p = document.createElement('p');
        host.replaceChildren(p);
        p.style.cssText = 'font-size:16px;line-height:1.5;text-indent:1em;writing-mode:' + mode;
        p.style.inlineSize = width + 'px';
        p.innerHTML = html;
        const br = p.querySelector('br');
        const text = select(p);
        const markup = p.querySelector('span,em');
        Katsuji.apply(host);
        const before = p.cloneNode(true);
        let calls = 0;
        const options = { hangingPunctuation: false, hanFallback: false };
        if (veto) options.hang = { strategyDecider() { calls++; return 'none'; } };
        function apply() {
          Katsuji.applyHangAvoidance(host, options);
          const rows = alignment.liveEdges(p);
          return {
            lines: rows.map(row => row.text), copied: select(p), soft: p.querySelectorAll('[data-ts-soft-break]').length,
            breaks: p.querySelectorAll('br').length, checked: rows[0].checked, gap: rows[0].gap,
          };
        }
        const first = apply();
        const expectedGap = alignment.rails(p).width - 16 - alignment.plainAdvance(p, '甲乙丙丁');
        const again = apply();
        Katsuji.resetHangAdjustments(host);
        results.push({ mode, html, head, veto, calls, hard: !!br, text, first, again, expectedGap,
          restored: p.isEqualNode(before) && p.querySelector('br') === br && (!markup || p.contains(markup)) });
      }
    }
    return results;
  });
  expect(results).toHaveLength(15);
  for (const row of results) {
    const { mode, html, head, veto, hard, text, first, again, expectedGap } = row;
    const key = mode + ' ' + html + (veto ? ' none' : '');
    expect(first.lines, key).toHaveLength(2);
    expect(first.lines[0], key).toBe(hard || veto ? '甲乙丙丁「' : '甲乙丙丁');
    expect(first.lines[1].startsWith(head), key).toBe(true);
    expect(first.copied, key).toBe(text);
    expect(first.breaks, key).toBe(hard ? 1 : 0);
    expect(first.checked, key).toBe(!hard);
    if (hard || veto) expect(first.soft, key).toBe(0);
    else requireEdge(first.gap, key, expectedGap);
    if (veto) expect(row.calls, key).toBeGreaterThan(0);
    expect(again, key).toEqual(first);
    expect(row.restored, key).toBe(true);
  }
});

test('临时标点盒只合回自己拆过的文字，保留原节点、作者分界和编辑内容', async ({ page }) => {
  const results = await page.evaluate(() => {
    const host = document.querySelector('#host');
    const results = [];
    function nodes(p) {
      const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
      const list = [];
      while (walker.nextNode()) list.push(walker.currentNode);
      return list;
    }
    for (const mode of ['horizontal-tb', 'vertical-rl', 'vertical-lr']) {
      for (const [html, width, hang] of [
        ['「𠮷野家」『東京』。（甲）「乙……」丙——丁。子丑寅卯辰巳午未申酉戌亥', 98.5, false],
        ['甲乙丙丁戊。」次の一行。', 80.625, true],
        ['「𠮷野家」<em>句読点。</em>下一行。', 110, true],
        ['山，水，甲乙丙丁戊己庚。辛壬癸甲乙丙丁', 152.5, true],
        ['甲乙丙丁' + '子……丑——'.repeat(24), 205, false],
      ]) {
        const p = document.createElement('p');
        host.replaceChildren(p);
        p.style.cssText = 'font-size:16px;line-height:1.5;writing-mode:' + mode + ';inline-size:' + width + 'px';
        p.innerHTML = html;
        Katsuji.apply(host);
        const run = nodes(p).find(node => node.length >= 4);
        // Create an author boundary at a real code-point boundary before layout.
        const extra = run.splitText([...run.data][0].length);
        const original = nodes(p);
        const before = p.cloneNode(true);
        const opts = { hangingPunctuation: hang && { hangRight: 'all', hangLeft: true }, hanFallback: false };
        const read = () => {
          Katsuji.applyHangAvoidance(host, opts);
          const text = Katsuji.measureBlockVisualLines(p).lines.map(row => row.text);
          const wraps = p.querySelectorAll('[data-ts-none-run]').length;
          return { text, wraps, source: p.textContent };
        };
        const first = read();
        const second = read();
        Katsuji.resetHangAdjustments(host);
        const restored = p.isEqualNode(before);
        const same = list => list.length === original.length && list.every((node, i) => node === original[i]);
        const identity = same(nodes(p));
        read();
        extra.appendData('字');
        const changedText = p.textContent;
        Katsuji.resetHangAdjustments(host);
        // Appending after 。 creates another run after its gap. Only original
        // nodes have an identity to preserve. Also check the full edited text.
        const edited = same(nodes(p).filter(node => original.includes(node))) && p.textContent === changedText;
        Katsuji.apply(host);
        const revised = read();
        results.push({ mode, html, first, second, restored, identity, edited, changedText, revised,
          before: before.textContent, pairs: (html.match(/……|——/g) || []).length });
      }
    }
    return results;
  });
  expect(results).toHaveLength(15);
  for (const { mode, html, first, second, restored, identity, edited, before, pairs } of results) {
    const key = mode + ' ' + html;
    expect(first.text.join(''), key).toBe(before);
    expect(first.source, key).toBe(before);
    expect(first.wraps, key).toBe(pairs);
    expect(second, key).toEqual(first);
    expect(restored, key).toBe(true);
    expect(identity, key).toBe(true);
    expect(edited, key).toBe(true);
  }
  for (const { html, changedText, revised, before } of results) {
    expect(changedText.length, html).toBe(before.length + 1);
    expect(revised.source, html).toBe(changedText);
    expect(revised.text.join(''), html).toBe(changedText);
  }
});

test('在开括号后或闭括号前折行时，括号和里面的单字始终在同一行', async ({ page }) => {
  const results = await page.evaluate(() => {
    const host = document.querySelector('#host');
    const out = [];
    const pairs = ['（）', '【】', '「」', '『』', '《》', '〈〉', '〔〕', '［］', '｛｝', '“”', '‘’', '()', '[]', '{}'];
    for (const mode of ['horizontal-tb', 'vertical-rl', 'vertical-lr']) {
      for (const [open, close] of pairs) {
        for (const beforeClose of [false, true]) {
          const p = document.createElement('p');
          host.replaceChildren(p);
          p.style.cssText = 'writing-mode:' + mode + ';font-size:18px;line-height:1.6;inline-size:25em';
          const prefix = '甲乙丙丁';
          const word = open + '戊' + close;
          p.innerHTML = prefix + '<span>' + open + '</span>戊<em>' + close + '</em>己庚辛壬癸甲乙';
          const target = beforeClose ? p.querySelector('em') : p.querySelector('span');
          const range = new Range();
          range.setStart(p, 0);
          if (beforeClose) range.setEndBefore(target);
          else range.setEndAfter(target);
          p.style.inlineSize = alignment.rails(p).size(range.getBoundingClientRect()) + 0.75 + 'px';
          Katsuji.apply(host);
          Katsuji.relaxBuiltinLineBreak(host);
          const natural = Katsuji.measureBlockVisualLines(p).lines[0].text;
          const before = p.cloneNode(true);
          Katsuji.applyHangAvoidance(host, { hangingPunctuation: false, hanFallback: false });
          const rows = alignment.liveEdges(p);
          const lines = rows.map(row => row.text);
          Katsuji.resetHangAdjustments(host);
          out.push({ mode, word, beforeClose, natural, lines, text: before.textContent, restored: before.isEqualNode(p) });
        }
      }
    }
    return out;
  });
  expect(results).toHaveLength(84);
  for (const { mode, word, beforeClose, natural, lines, text, restored } of results) {
    const key = mode + ' ' + word + ' 初排 ' + natural + ' → ' + lines.join('/');
    expect(natural, key).toBe('甲乙丙丁' + word[0] + (beforeClose ? '戊' : ''));
    expect(lines.join(''), key).toBe(text);
    expect(lines.some(line => line.includes(word)), key).toBe(true);
    expect(restored, key).toBe(true);
  }
});
