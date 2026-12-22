import { test, expect } from '@playwright/test';
import { requireEdge } from '../support/alignment.js';
import { cjkModes } from '../support/cjk-samples.js';
import { openHost } from '../support/host.js';

async function open(page, html, width = 420) {
  await openHost(page);
  await page.evaluate(({ html, width }) => {
    const host = document.getElementById('host');
    host.style.width = width + 'px';
    host.innerHTML = html;
    Katsuji.apply(host);
  }, { html, width });
}

test('中西文交界自然宽为邻接方块字的 1/6em，包括跨标签的作者空白', async ({ page }) => {
  await open(page, '<p><span style="font-size:24px">中文</span> <b> </b><i>office</i>中文office</p>');
  const result = await page.evaluate(() => {
    const host = document.getElementById('host');
    const p = host.firstElementChild;
    const source = p.textContent;
    Katsuji.applyHangAvoidance(host);
    const a = p.querySelector('span');
    const b = p.querySelector('i');
    return {
      gap: b.getBoundingClientRect().left - a.getBoundingClientRect().right,
      source: p.textContent === source,
      anywhere: getComputedStyle(p).lineBreak,
    };
  });
  expect(result.gap).toBeCloseTo(4, 1);
  expect(result).toMatchObject({ source: true, anywhere: 'anywhere' });
});

test('不可拆分的西文代码在组外仍留交界缝，词距能补齐并随断点消失', async ({ page }) => {
  await openHost(page);
  const count = await page.evaluate(async modes => {
    const host = document.querySelector('#host');
    const { plannedEdges, rails, requireEdge } = alignment;
    const options = { hanFallback: false, snapToEm: false, hangingPunctuation: false, hyphenate: false };
    let checked = 0;
    for (const mode of modes) for (const tag of ['code', 'kbd', 'samp', 'span']) {
      const label = mode + ' ' + tag;
      const p = document.createElement('p');
      host.replaceChildren(p);
      p.style.cssText = 'margin:0;font:18px/1.5 Georgia,serif;writing-mode:' + mode + ';inline-size:max-content';
      const group = document.createElement(tag);
      if (tag === 'span') group.style.whiteSpace = 'nowrap';
      group.innerHTML = 'font-<b>size</b>';
      p.append(group);
      p.insertAdjacentHTML('beforeend', '<i> italic</i>');
      await document.fonts.ready;
      const natural = rails(p).size(p.getBoundingClientRect());
      const alone = rails(p).size(group.getBoundingClientRect());
      p.insertAdjacentHTML('beforeend', ' <b style="white-space:nowrap">columns</b>');
      p.style.inlineSize = natural + 2 + 'px';
      Katsuji.apply(host);
      const original = p.cloneNode(true);
      Katsuji.applyHangAvoidance(host, options);
      const lines = Katsuji.measurePlannedLines(p);
      if (lines.length !== 2 || lines[0].text !== 'font-size italic') throw Error(label + ' 分行不符');
      plannedEdges(p, lines, { label, flush: true, tightContents: true });
      requireEdge(lines[0].adjustment, label + ' 词间补齐', 2);
      requireEdge(rails(p).size(group.getBoundingClientRect()), label + ' 组内宽度', alone);
      Katsuji.resetHangAdjustments(host);
      if (!p.isEqualNode(original) || p.firstChild !== group) throw Error(label + ' 复位不符');

      // Put the same space at a line break. Keep the next word whole.
      p.replaceChildren(group, p.querySelector('i'));
      p.style.inlineSize = alone + 'px';
      Katsuji.applyHangAvoidance(host, options);
      const split = Katsuji.measurePlannedLines(p);
      if (split.length !== 2 || split[0].text !== 'font-size') throw Error(label + ' 断点不符');
      plannedEdges(p, split, { label, flush: true, tightContents: true });
      const space = p.querySelector('i [data-ts-plan-gap-kind="word"]');
      requireEdge(rails(p).size(space.getBoundingClientRect()), label + ' 断点空格');
      Katsuji.resetHangAdjustments(host);

      p.replaceChildren('甲', group, '乙');
      p.style.inlineSize = '320px';
      Katsuji.applyHangAvoidance(host, options);
      const gaps = p.querySelectorAll('[data-ts-plan-gap-kind="script"]');
      if (gaps.length !== 2 || group.querySelector('[data-ts-plan-gap]')) throw Error(label + ' 交界缝数量不符');
      for (const gap of gaps) requireEdge(rails(p).size(gap.getBoundingClientRect()), label + ' 交界缝', 3);
      Katsuji.resetHangAdjustments(host);
      checked++;
    }
    return checked;
  }, cjkModes);
  expect(count).toBe(20);
});

test('固定断点时接管 justify，重排和复位后保留作者布局声明和元素对象', async ({ page }) => {
  await open(page, '<p style="text-align: justify !important; text-align-last: justify"><a href="#link">交互 office</a>。你好 optical flow。<br>中文 alpha beta</p>', 170);
  const result = await page.evaluate(() => {
    const host = document.getElementById('host');
    const p = host.firstElementChild;
    const link = p.querySelector('a');
    const br = p.querySelector('br');
    const source = p.textContent;
    Katsuji.applyHangAvoidance(host, { hanFallback: false });
    const aligned = [getComputedStyle(p).textAlign, getComputedStyle(p).textAlignLast];
    const narrow = Katsuji.measurePlannedLines(p);
    alignment.plannedEdges(p, narrow);
    const small = narrow.length;
    host.style.width = '400px';
    Katsuji.applyHangAvoidance(host, { hanFallback: false });
    const large = Katsuji.measurePlannedLines(p).length;
    Katsuji.resetHangAdjustments(host);
    return {
      aligned, small, large,
      same: p.querySelector('a') === link && p.querySelector('br') === br,
      source: p.textContent === source,
      restored: [p.style.textAlign, p.style.getPropertyPriority('text-align'), p.style.textAlignLast],
    };
  });
  expect(result.aligned).toEqual(['start', 'auto']);
  expect(result.small).toBeGreaterThan(result.large);
  expect(result).toMatchObject({ same: true, source: true, restored: ['justify', 'important', 'justify'] });
});

test('从西文词间断开时行边空格与容量为零', async ({ page }) => {
  await open(page, '<p style="font: 20px monospace">中<span>hello,</span> <i>world.</i></p>', 109);
  const result = await page.evaluate(() => {
    const p = document.querySelector('#host p');
    Katsuji.applyHangAvoidance(p.parentNode, { hanFallback: false });
    const space = p.querySelector('[data-ts-plan-gap-kind="word"]');
    const lines = Katsuji.measurePlannedLines(p);
    alignment.plannedEdges(p, lines);
    return { lines, spaceWidth: space.getBoundingClientRect().width };
  });
  expect(result.lines.map((line) => line.text)).toEqual(['中hello,', 'world.']);
  expect(result.spaceWidth).toBe(0);
  expect(result.lines[0].scriptAdjustment).toBeGreaterThan(0);
});

test('作者软连字符测进上一行，原文和链接节点保留', async ({ page }) => {
  await open(page, '<p style="font: 20px monospace">中文<a href="#x" style="hyphenate-character: \'=\'">prefix&shy;suffix</a></p>', 100);
  const result = await page.evaluate(() => {
    const p = document.querySelector('#host p');
    const a = p.querySelector('a');
    Katsuji.applyHangAvoidance(p.parentNode, { hanFallback: false });
    const lines = Katsuji.measurePlannedLines(p);
    alignment.plannedEdges(p, lines);
    const marker = a.querySelector('[data-ts-plan-hyphen]');
    const advance = alignment.plainAdvance(p, '=');
    alignment.requireEdge(marker.getBoundingClientRect().width, '作者断字符', advance);
    return { lines, marker: marker.dataset.tsPlanHyphen, text: a.textContent };
  });
  expect(result.lines.some((line) => line.breakType === 'soft')).toBe(true);
  expect(result.marker).toBe('=');
  expect(result.text).toBe('prefix\u00adsuffix');
});

test('默认逐行的方块字在调整汉字补白选项前后有相同的 DOM 和字形几何', async ({ page }) => {
  await open(page, '<p id="square">「天地玄黃，」宇宙洪荒。<ruby>活字<rt>かつじ</rt></ruby>……日月盈昃。</p><p id="mix">天地 alpha beta。日月 gamma。</p>', 149);
  const result = await page.evaluate(() => {
    const host = document.getElementById('host');
    const square = document.getElementById('square');
    function snapshot() {
      const range = document.createRange();
      range.selectNodeContents(square);
      return {
        rects: [...range.getClientRects()].map(({ x, y, width, height }) => [x, y, width, height]),
      };
    }
    Katsuji.applyHangAvoidance(host, { hangingPunctuation: true });
    const before = snapshot();
    const beforeDom = square.cloneNode(true);
    Katsuji.applyHangAvoidance(host, { hanFallback: false, hangingPunctuation: true });
    return { before, after: snapshot(), sameDom: square.isEqualNode(beforeDom),
      planned: Katsuji.measurePlannedLines(host.lastElementChild).length };
  });
  expect(result.planned).toBeGreaterThan(0);
  expect(result.after).toEqual(result.before);
  expect(result.sameDom).toBe(true);
});

test('数值在窄栏完整保留，数字与 % 之间只留作者自己的空白', async ({ page }) => {
  await open(page, '<p style="font: 20px monospace">增幅<strong>−1,000.5</strong><i> %</i>较稳定，接着是50％。</p>', 108);
  const result = await page.evaluate(() => {
    const p = document.querySelector('#host p');
    Katsuji.applyHangAvoidance(p.parentNode, { hanFallback: false });
    const percent = p.querySelector('i');
    return {
      lines: Katsuji.measurePlannedLines(p).map((line) => line.text),
      gaps: [...percent.querySelectorAll('[data-ts-plan-gap-kind]')].map((gap) => gap.dataset.tsPlanGapKind),
      inline: getComputedStyle(p).lineBreak,
    };
  });
  expect(result.lines.some((line) => line.includes('−1,000.5 %'))).toBe(true);
  expect(result.gaps).toEqual(['number']);
  expect(result.inline).toBe('anywhere');
});

test('竖排只有侧转西文需要中西文缝，纵中横及直立西文仍紧排', async ({ page }) => {
  await open(page, '<p style="writing-mode:vertical-rl;height:420px;font-size:24px">甲<span id="side">AV</span>乙<span style="text-orientation:upright">AB</span>丙<span style="text-combine-upright:all">12</span>%丁</p>');
  const result = await page.evaluate(() => {
    const p = document.querySelector('#host p');
    // A generated gap may be inside the author's span. Measure the original text nodes.
    const cells = [...p.childNodes].slice(0, 6).map(n => n.nodeType === Node.TEXT_NODE ? n : n.firstChild);
    Katsuji.applyHangAvoidance(p.parentNode, { hanFallback: false });
    const range = new Range();
    const boxes = cells.map(text => {
      range.selectNodeContents(text);
      return range.getBoundingClientRect();
    });
    return {
      distances: boxes.slice(1).map((box, i) => box.top - boxes[i].bottom),
      lines: Katsuji.measurePlannedLines(p).length,
      gaps: [...p.querySelectorAll('[data-ts-plan-gap-kind=script]')].map((gap) => gap.getBoundingClientRect().height),
    };
  });
  expect(result.lines).toBe(1);
  expect(result.gaps).toEqual([4, 4]);
  expect(result.distances).toHaveLength(5);
  result.distances.forEach((d, i) => requireEdge(d, '竖排第 ' + (i + 1) + ' 个间隔', i < 2 ? 4 : 0));
});

for (const label of ['Optical layout notes', 'https://example.org/typography/test']) {
  test(`链接和同样的正文使用相同断点，保留复制内容 (${label})`, async ({ page }) => {
    await open(page, `<p lang="en">资料<a href="https://example.net/resource">${label}</a>结束。</p>
      <p lang="en">资料<span>${label}</span>结束。</p>`, 144);
    const result = await page.evaluate(() => {
      const host = document.querySelector('#host');
      const [linked, plain] = host.querySelectorAll('p');
      const a = linked.querySelector('a');
      Katsuji.applyHangAvoidance(host, { hanFallback: false });
      const breaks = p => {
        const lines = Katsuji.measurePlannedLines(p);
        alignment.plannedEdges(p, lines);
        return lines.map(({ text, breakType, hyphen }) => [text, breakType, hyphen]);
      };
      const range = document.createRange();
      range.selectNodeContents(a);
      getSelection().addRange(range);
      const copied = getSelection().toString();
      getSelection().removeAllRanges();
      return { linked: breaks(linked), plain: breaks(plain), copied, same: linked.querySelector('a') === a };
    });
    expect(result.linked.length).toBeGreaterThan(1);
    expect(result.linked).toEqual(result.plain);
    expect(result.linked.every(([, type]) => type !== 'url')).toBe(true);
    expect(result.copied).toBe(label);
    expect(result.same).toBe(true);
  });
}

test('作者断字符紧跟末项，不能落进标点、注音或行内块里', async ({ page }) => {
  await openHost(page);
  const count = await page.evaluate(modes => {
    const host = document.querySelector('#host');
    const samples = [
      '甲乙，', '甲乙。', '<i>甲乙，</i>', '<span style="display:inline-block">甲乙</span>',
      '<code>AB</code>', '<ruby>甲<rt>あい</rt></ruby>', '<span style="text-combine-upright:all">12</span>',
      '<span style="white-space:nowrap">AV.</span>', 'AV,', '<a href="#">AV</a>',
    ];
    let count = 0;
    for (const mode of modes) for (const sample of samples) {
      const p = document.createElement('p');
      host.replaceChildren(p);
      p.style.cssText = 'margin:0;font:20px/32px "PingFang SC",sans-serif;text-align:start;inline-size:96px';
      p.style.writingMode = mode;
      p.innerHTML = sample + '&shy;<span style="white-space:nowrap">天地玄黄</span>';
      Katsuji.apply(host);
      const name = mode + ' ' + sample;
      const original = p.cloneNode(true);
      Katsuji.applyHangAvoidance(host, {
        lineBreakStrategy: 'optimal', hangingPunctuation: { hangRight: 'stops' }, hanFallback: false,
      });
      const lines = Katsuji.measurePlannedLines(p);
      const first = lines[0];
      const markers = p.querySelectorAll('[data-ts-plan-hyphen]');
      if (first.breakType !== 'soft' || !first.hyphen || markers.length !== 1 || lines.length !== 2) {
        throw Error(name + ' 没有在作者指定的地方断开');
      }
      const mark = markers[0];
      if (mark.closest('code,ruby,rt,[data-ts-plan-ruby],[data-ts-plan-punct]')) {
        throw Error(name + ' 断字符落在末项内部');
      }
      const rail = alignment.rails(p);
      const rect = mark.getBoundingClientRect();
      const cell = p.querySelector('[data-ts-plan-punct]');
      if (cell && !(rail.size(cell.getBoundingClientRect()) > 0)) throw Error(name + ' 断字符前标点被悬挂');
      if (!(rail.size(rect) > 0)) throw Error(name + ' 断字符无宽度');
      alignment.requireEdge(rail.leading(rect) + rail.size(rect), name + ' 实际断字符末边',
        first.width + first.adjustment);
      alignment.plannedEdges(p, lines, { allowShort: true });
      Katsuji.resetHangAdjustments(host);
      if (!p.isEqualNode(original)) throw Error(name + ' 复位改变原文');
      count++;
    }
    return count;
  }, cjkModes);
  expect(count).toBe(50);
});

test('补充断字词典按 lang 工作，实际折行和探针有相同的字体', async ({ page }) => {
  await open(page, '<style>#host p:first-of-type{font: 20px/1.4 monospace}</style><p lang="zh">汉<a lang="en">typographic</a>字</p>', 90);
  const result = await page.evaluate(() => {
    const host = document.getElementById('host');
    const p = host.querySelector('p');
    const called = [];
    Katsuji.applyHangAvoidance(host, { hanFallback: false, hyphenate(word, lang) {
      called.push([word, lang]);
      return word === 'typographic' ? [4, 7] : [];
    } });
    const lines = Katsuji.measurePlannedLines(p);
    alignment.plannedEdges(p, lines);
    const visual = [];
    const range = document.createRange();
    const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
    const rows = [];
    const halfLineHeight = parseFloat(getComputedStyle(p).lineHeight) / 2;
    while (walker.nextNode()) {
      const text = walker.currentNode;
      if (text.parentElement.closest('[data-ts-plan-gap]')) continue;
      for (let i = 0; i < text.length; i++) {
        range.setStart(text, i);
        range.setEnd(text, i + 1);
        const rect = range.getBoundingClientRect();
        const center = (rect.top + rect.bottom) / 2;
        const row = rows.find((r) => Math.abs(center - r.center) < halfLineHeight);
        if (row) row.text += text.data[i];
        else rows.push({ center, text: text.data[i] });
      }
    }
    for (const row of rows) visual.push(row.text);
    const hyphens = [...p.querySelectorAll('[data-ts-plan-hyphen]')].map(el => el.getBoundingClientRect().width);
    return { called, lines, visual, hyphens };
  });
  expect(result.called).toContainEqual(['typographic', 'en']);
  expect(result.lines.some((line) => line.breakType === 'auto')).toBe(true);
  expect(result.visual).toEqual(result.lines.map((line) => line.text));
  expect(result.hyphens).toHaveLength(result.lines.filter(line => line.breakType === 'auto').length);
  for (const width of result.hyphens) expect(width).toBeGreaterThan(0);
  expect(result.lines.every((line) => line.width <= line.target + 0.125)).toBe(true);
});

test('系统断字与原生首行逐像素对照，语言、行尾连字符和页面缩放不改变断点', async ({ page }) => {
  await openHost(page);
  const results = await page.evaluate(async () => {
    const { paragraphFor } = await import('/src/katsuji/modules/core/paragraph-state.js');
    const host = document.getElementById('host');
    const cases = [
      ['en', 'archive'], ['en', 'local'], ['en-US', 'index'],
      ['en', 'interoperability'], ['en', 'characteristically'],
      ['de', 'Silbentrennung'], ['fr', 'typographie'],
    ];
    // No engine probes, break decisions or estimated prefix widths in the
    // reference. Grow the box by one CSS pixel and read each first line.
    function reference(lang, word) {
      const ruler = document.createElement('section');
      ruler.lang = lang;
      ruler.style.cssText = 'font:21px/32px Georgia;inline-size:max-content;white-space:normal;' +
        'line-break:auto;word-break:normal;overflow-wrap:normal;hyphens:auto;-webkit-hyphens:auto;hyphenate-character:"-"';
      ruler.textContent = word;
      document.body.appendChild(ruler);
      const rows = [];
      for (let width = 1; width < ruler.offsetWidth + 1; width++) {
        const row = ruler.cloneNode(true);
        row.style.inlineSize = width + 'px';
        rows.push(row);
      }
      ruler.replaceWith(...rows);
      const offsets = new Set();
      const range = new Range();
      for (const row of rows) {
        if (row.offsetHeight < 48) continue;
        const text = row.firstChild;
        range.setStart(text, 0);
        range.setEnd(text, 1);
        const first = range.getBoundingClientRect().bottom;
        for (let end = 2; end <= word.length; end++) {
          range.setEnd(text, end);
          if (range.getBoundingClientRect().bottom > first + 16) {
            offsets.add(end - 1);
            break;
          }
        }
      }
      for (const row of rows) row.remove();
      return [...offsets].filter(i => i >= 2 && word.length - i >= 2).sort((a, b) => a - b);
    }
    const samples = cases.map(([lang, word]) => ({ lang, word, native: reference(lang, word) }));
    const results = [];
    for (const zoom of [1, 1.25]) {
      document.body.style.zoom = zoom;
      const paragraphs = samples.map(({ lang, word }) => {
        const p = document.createElement('p');
        p.style.cssText = 'font:21px/32px Georgia;inline-size:113px';
        p.innerHTML = '<span lang="' + lang + '"><i style="font-style:normal">' + word + '</i></span>';
        return p;
      });
      host.replaceChildren(...paragraphs);
      Katsuji.apply(host);
      Katsuji.applyHangAvoidance(host, {
        // Delegating through the public callback must preserve native candidates.
        hyphenate: zoom === 1 ? true : (_word, _lang, defaults) => defaults(),
        lineBreakStrategy: 'optimal', hanFallback: false, snapToEm: false, hangingPunctuation: false,
      });
      for (const [i, p] of paragraphs.entries()) {
        const { units, breaks } = paragraphFor(p).source;
        const actual = [...breaks].filter(([, rule]) => rule.type === 'auto').map(([i]) => units[i].index);
        const lines = Katsuji.measurePlannedLines(p);
        const text = Katsuji.measureBlockVisualLines(p).lines.map(line => line.text).join('');
        if (text !== samples[i].word) throw Error(text + ' 重排后文字改变');
        alignment.plannedEdges(p, lines, { allowShort: lines.length === 1 });
        results.push({ ...samples[i], zoom, actual });
      }
      Katsuji.resetHangAdjustments(host);
    }
    return results;
  });
  expect(results).toHaveLength(14);
  for (const { word, lang, native, actual, zoom } of results) {
    const key = [word, lang, zoom].join(' ');
    // Some browser builds ship without platform dictionaries. In that case
    // only the bundled English patterns can contribute automatic breaks.
    if (native.length || !lang.startsWith('en')) expect(actual, key).toEqual(native);
    else if (word === 'index' || word === 'local') expect(actual, key).toEqual([2]);
    else if (word === 'archive') expect(actual, key).toEqual([]);
    else expect(actual.length, key).toBeGreaterThan(0);
  }
});

test('系统未给出候选时按语言回退，英语实际折行优先使用断字', async ({ page }) => {
  await open(page, '<p style="font:20px Georgia">字<span lang="en">internationalization</span>例</p>', 108);
  const result = await page.evaluate(async () => {
    const { createHyphenator } = await import('/src/katsuji/modules/process/hyphenation/hyphen.js');
    const p = document.querySelector('#host p');
    // No layout or native hyphenation in a document without a browsing
    // context. Exercise the actual fallback even on a host with dictionaries.
    const detached = document.implementation.createHTMLDocument();
    const style = getComputedStyle(p.querySelector('span'));
    const lookup = createHyphenator();
    const fallback = ['en', 'en-US', 'en-GB', 'de', ''].map(lang => {
      const piece = { style, lang };
      const units = [...'internationalization'].map((text, index) => ({ text, index, piece }));
      return lookup(units, detached.body);
    });
    const piece = { lang: 'en', style };
    const units = [...'internationalization'].map((text, index) => ({ text, index, piece }));
    const merged = createHyphenator((word, lang, defaults) => {
      const copy = defaults();
      copy.length = 0;
      return [1, 4, ...defaults(), 4, word.length];
    })(units, detached.body);
    if (detached.body.childNodes.length) throw Error('断字探针未移除');
    Katsuji.applyHangAvoidance(p.parentNode, { hanFallback: false });
    const lines = Katsuji.measurePlannedLines(p);
    alignment.plannedEdges(p, lines);
    return { lines, fallback, merged };
  });
  const expected = [2, 5, 7, 11, 13, 16];
  expect(result.fallback).toEqual([expected, expected, [], [], []]);
  expect(result.merged).toEqual([2, 4, 5, 7, 11, 13, 16]);
  expect(result.lines.some((line) => line.breakType === 'auto')).toBe(true);
  expect(result.lines.some((line) => line.breakType === 'emergency')).toBe(false);
});

test('占宽下界剪枝与完整候选搜索选出相同断点', async ({ page }) => {
  await open(page, '<p><span>汉字、两段 office work 和数字 22%。测试 CJK与西文。</span>再加上拉丁<span> alphabet text 和标点组合「结束。」</span></p>', 170);
  const result = await page.evaluate(() => {
    const p = document.querySelector('#host p');
    const span = p.querySelector('span');
    Katsuji.applyHangAvoidance(p.parentNode, { hanFallback: false });
    const bounded = Katsuji.measurePlannedLines(p);
    alignment.plannedEdges(p, bounded);
    span.style.position = 'relative';
    Katsuji.applyHangAvoidance(p.parentNode, { hanFallback: false });
    const exact = Katsuji.measurePlannedLines(p);
    alignment.plannedEdges(p, exact);
    return { bounded, exact };
  });
  expect(result.bounded.length).toBeGreaterThan(3);
  expect(result.bounded).toEqual(result.exact);
});

test('候选宽度只扣一次悬挂沟，整格和任意行长都能复位作者的 !important 声明', async ({ page }) => {
  await open(page, '<p style="inline-size:240px !important; padding-inline:7px !important; font: 20px monospace">甲<span>office</span>乙</p>');
  const result = await page.evaluate(() => {
    const p = document.querySelector('#host p');
    const before = p.cloneNode(true);
    const run = snapToEm => Katsuji.applyHangAvoidance(p.parentNode, { hanFallback: false, hangingPunctuation: true, snapToEm });
    run(true);
    const grid = Katsuji.measurePlannedLines(p);
    alignment.requireEdge(alignment.rails(p).width, '整格内容盒', 220);
    alignment.requireEdge(p.getBoundingClientRect().width, '保留外框', 254);
    run(false);
    const range = document.createRange();
    range.selectNodeContents(p);
    const result = {
      grid,
      lines: Katsuji.measurePlannedLines(p),
      actualWidth: range.getBoundingClientRect().width,
      padding: getComputedStyle(p).paddingInlineStart,
    };
    Katsuji.resetHangAdjustments(p.parentNode);
    if (!before.isEqualNode(p)) throw Error('原有声明没有恢复');
    return result;
  });
  expect(result.grid).toHaveLength(1);
  expect(result.grid[0].target).toBe(220);
  expect(result.grid[0].width).toBeCloseTo(result.actualWidth, 1);
  expect(result.lines).toHaveLength(1);
  expect(result.lines[0].width).toBeCloseTo(result.actualWidth, 1);
  expect(result.lines[0].target).toBe(240);
  expect(result.padding).toBe('17px');
});

test('嵌套列表里重排混排段落时，父列表项不修改作者行内节点', async ({ page }) => {
  await open(page, '<ol><li><p>「中文 <a href="#x">optical spacing</a>。」<br>换行有 Ruby <ruby>活<rt>かつ</rt></ruby>。</p></li></ol>', 180);
  const result = await page.evaluate(() => {
    const host = document.getElementById('host');
    const paragraph = host.querySelector('p');
    const link = paragraph.querySelector('a');
    const ruby = paragraph.querySelector('ruby');
    const br = paragraph.querySelector('br');
    const text = paragraph.textContent;
    Katsuji.applyHangAvoidance(host, { hanFallback: false });
    const first = Katsuji.measurePlannedLines(paragraph);
    Katsuji.applyHangAvoidance(host, { hanFallback: false });
    const second = Katsuji.measurePlannedLines(paragraph);
    Katsuji.resetHangAdjustments(host);
    return { first, second, same: paragraph.textContent === text &&
      paragraph.querySelector('a') === link && paragraph.querySelector('ruby') === ruby && paragraph.querySelector('br') === br };
  });
  expect(result.first.length).toBeGreaterThan(1);
  expect(result.second).toEqual(result.first);
  expect(result.same).toBe(true);
});

test('同行时作者的西文词距和逗号后空白保留自然宽', async ({ page }) => {
  await open(page, '<p style="font: 20px Georgia; word-spacing:7px">中<span id="hello">hello,</span> <span id="world">world.</span>文</p>', 335);
  const result = await page.evaluate(() => {
    const p = document.querySelector('#host p');
    const hello = document.getElementById('hello');
    const world = document.getElementById('world');
    const gap = () => world.getBoundingClientRect().left - hello.getBoundingClientRect().right;
    const original = gap();
    Katsuji.applyHangAvoidance(p.parentNode, { hanFallback: false });
    const lines = Katsuji.measurePlannedLines(p);
    return { original, current: gap(), lines };
  });
  expect(result.original).toBeGreaterThan(7);
  expect(result.current).toBeCloseTo(result.original, 1);
  expect(result.lines).toHaveLength(1);
});

test('作者保留的换行、不换行范围及不间断空白有效', async ({ page }) => {
  await open(page, '<p style="white-space:pre-wrap;font:18px/1.3 monospace">甲  abc\n乙<span style="white-space:nowrap">do not split</span>。丙a&nbsp;b</p>', 100);
  const result = await page.evaluate(() => {
    const p = document.querySelector('#host p');
    const author = p.querySelector('span');
    const text = p.textContent;
    Katsuji.applyHangAvoidance(p.parentNode, { hanFallback: false });
    const lines = Katsuji.measurePlannedLines(p);
    Katsuji.resetHangAdjustments(p.parentNode);
    return { lines, text: p.textContent === text, style: p.style.whiteSpace, same: p.querySelector('span') === author };
  });
  expect(result.lines[0]).toMatchObject({ text: '甲  abc', breakType: 'hard' });
  expect(result.lines.some((line) => line.text.includes('do not split'))).toBe(true);
  expect(result.lines.some((line) => line.text.includes('a\u00a0b'))).toBe(true);
  expect(result).toMatchObject({ text: true, style: 'pre-wrap', same: true });
});

test('text-align-last 只作用于段末和作者硬断，自动换行仍沿作者正文边对齐', async ({ page }) => {
  await open(page, '<p style="font:20px/1.5 monospace;text-align:left;text-align-last:right">中 beta gamma 丁 alpha delta<br>端 office 后</p>', 135);
  const result = await page.evaluate(() => {
    const p = document.querySelector('#host p');
    Katsuji.applyHangAvoidance(p.parentNode, { hanFallback: false });
    const selected = document.createRange();
    const lines = Katsuji.measurePlannedLines(p);
    alignment.plannedEdges(p, lines, { lastAlign: 'right' });
    const terminal = [...p.childNodes].filter(n => n.nodeType === 3 && /(?:delta|后)$/.test(n.data));
    const ends = terminal.map(lastText => {
      selected.setStart(lastText, lastText.length - 1);
      selected.setEnd(lastText, lastText.length);
      return alignment.rails(p).trailing(selected.getBoundingClientRect());
    });
    Katsuji.resetHangAdjustments(p.parentNode);
    return { ends, restored: p.style.textAlignLast };
  });
  expect(result.ends).toHaveLength(2);
  result.ends.forEach((value, i) => requireEdge(value, i ? '段末' : '作者硬断前'));
  expect(result.restored).toBe('right');
});

for (const width of [160, 190, 220, 250, 270, 320, 380, 420, 460]) {
  test(`样张 ${width}px 两种悬挂设置下实测行宽，并保持字形变换关闭`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1260, height: 1100 });
    await page.goto('/examples/mixed.html?width=' + width);
    await page.waitForFunction(() => window.__typesetReady);
    await expect(page.locator('#snap')).toBeChecked();
    await expect(page.locator('#hang')).not.toBeChecked();
    await expect(page.locator('#measure')).toHaveValue(String(width));
    await page.locator('#show-guides').check();
    // Start with the rendered page, then change a single control per pass.
    // A broken checkbox listener must not be masked by a synthetic resize.
    for (const [snap, hang, change] of [
      [true, false], [true, true, '#hang'], [false, true, '#snap'], [false, false, '#hang'],
    ]) {
      if (change) {
        await page.evaluate(() => { window.__typesetReady = false; });
        await page.locator(change).click();
        await page.waitForFunction(() => window.__typesetReady);
        await expect(page.locator('#snap')).toBeChecked({ checked: snap });
        await expect(page.locator('#hang')).toBeChecked({ checked: hang });
      }
      const { paragraphs, reports, sizes } = await page.evaluate(async () => {
        const { afterPaint, galleryEdges, checkGalleryGuides, rails } = await import('/test/support/alignment.js');
        await afterPaint();
        const paragraphs = galleryEdges();
        const sizes = [...document.querySelectorAll('.paper p')].map(p => rails(p).width);
        return { paragraphs, reports: checkGalleryGuides(paragraphs), sizes };
      });
      const key = width + 'px ' + (hang ? '悬挂' : '不悬挂') + (snap ? ' 整数 em' : ' 原行长');
      expect(paragraphs, key).toHaveLength(7);
      const usable = width - (hang ? (snap ? 10.5 : 21) : 0);
      for (const size of sizes) requireEdge(size, key + ' 正文框', snap ? Math.floor(usable / 21) * 21 : usable);
      const measurements = paragraphs.flatMap(p => p.rows);
      // A correctly reported shortfall is still a shortfall. Keep the
      // actual geometry separate from the assertion about the labels.
      await testInfo.attach('gallery-geometry', {
        body: JSON.stringify({ width, hang, snap, sizes, paragraphs }), contentType: 'application/json',
      });
      expect(measurements.length, key).toBeGreaterThan(0);
      expect(reports, key).toBe(measurements.length);
      await expect(page.locator('.guides .guide')).toHaveCount(paragraphs.length);
      await expect(page.locator('.paper [style*="scaleX"], .paper [style*="scaleY"]')).toHaveCount(0);
      await expect(page.locator('.paper [data-ts-plan-gap-kind="han"]')).toHaveCount(0);
      for (const vertical of [true, false]) {
        expect(paragraphs.some(p => p.vertical === vertical && p.rows.length), key).toBe(true);
      }
      if ((width === 270 || width === 420) && hang) {
        for (const paragraph of paragraphs) {
          expect(paragraph.rows.length, key).toBeGreaterThan(0);
          if (snap || paragraph.fixed) for (const row of paragraph.rows) {
            requireEdge(row.start, key + ' 行首 ' + row.text, 0, 0.025);
            requireEdge(row.actual, key + ' 行尾 ' + row.text, 0, 0.025);
          }
        }
        const short = !snap && width === 270;
        if (short) requireEdge(paragraphs[5].rows[0].actual, key + ' 首行缺口', 18);
        await expect(page.locator('.guides .unfilled')).toHaveCount(short ? 1 : 0);
      }
    }
  });
}

test('样张滚动后缺口仍在正文末字和虚线之间，移错 1px 会被检出', async ({ page }) => {
  await page.goto('/examples/mixed.html?width=260&hang=1&guides=1&snap=0');
  await page.waitForFunction(() => window.__typesetReady);
  await page.locator('#measure').press('ArrowRight');
  await expect(page.locator('#pixels')).toHaveText('270 px');
  await page.waitForFunction(() => window.__typesetReady);
  const result = await page.evaluate(async () => {
    const { afterPaint, galleryEdges, checkGalleryGuides } = await import('/test/support/alignment.js');
    const segment = document.querySelector('.shortfall-line');
    const panel = segment.closest('section');
    panel.style.maxHeight = '110px';
    await afterPaint();
    const before = segment.getBoundingClientRect().top;
    panel.scrollTop = 100;
    await afterPaint();
    const moved = before - segment.getBoundingClientRect().top;
    const rows = galleryEdges();
    checkGalleryGuides(rows);
    function perturb(el, property, value) {
      el.style.setProperty(property, value);
      try { checkGalleryGuides(rows); } catch (err) { return err.message; }
      finally { el.style.removeProperty(property); }
      return '未检出';
    }
    const label = segment.nextElementSibling;
    const vertical = document.querySelector('.vertical-guide').nextElementSibling;
    const messages = [
      perturb(segment, 'transform', 'translateX(1px)'),
      perturb(segment, 'transform', 'translateY(1px)'),
      perturb(label, 'transform', 'translateY(1px)'),
      perturb(label, 'opacity', '0'),
      perturb(vertical, 'transform', 'translateX(1px)'),
      perturb(vertical, 'transform', 'translateY(1px)'),
    ];
    checkGalleryGuides(rows);
    return { moved, scroll: panel.scrollTop, messages };
  });
  expect(result.scroll).toBeGreaterThan(0);
  requireEdge(result.moved, '滚动后缺口线段的位移', result.scroll);
  expect(result.messages).toEqual(['缺口起点', '缺口所在行', '标注所在行', '标注不可见', '标注所在行', '标注与段边']
    .map(message => expect.stringContaining(message)));
});

test('方块字连排无可调缝时保持原字宽，如实报告行尾余量', async ({ page }) => {
  await open(page, '<p style="font-size:20px">天地玄黃宇宙洪荒日月盈昃<br>中 office 文</p>', 400);
  const result = await page.evaluate(() => {
    const p = document.querySelector('#host p');
    const text = p.firstChild;
    const range = document.createRange();
    range.setStart(text, 0);
    range.setEnd(text, 7);
    const seven = range.getBoundingClientRect().width;
    range.setEnd(text, 8);
    const eight = range.getBoundingClientRect().width;
    const available = (seven + eight) / 2;
    p.style.inlineSize = available + 'px';
    Katsuji.applyHangAvoidance(p.parentNode, { hanFallback: false, snapToEm: false });
    const lines = Katsuji.measurePlannedLines(p);
    alignment.plannedEdges(p, lines);
    const [first] = lines;
    range.setStart(text, 0);
    range.setEnd(text, 7);
    const used = p.getBoundingClientRect().width;
    return { first, expected: used - seven, after: range.getBoundingClientRect().width, seven, eight };
  });
  expect(result.first.text).toBe('天地玄黃宇宙洪');
  expect(result.first.stretch).toBe(0);
  expect(result.first.target).toBeLessThan(result.eight);
  expect(result.after).toBeCloseTo(result.seven, 3);
  expect(result.first.renderedResidual).toBeCloseTo(result.expected, 2);
});

test('作者的小型大写和 nowrap 原盒保留字形、字宽及可见范围', async ({ page }) => {
  await open(page, '<p style="font:24px Georgia">漢字、詠唱、<a href="#x" style="font-variant-caps:small-caps;white-space:nowrap">small caps</a>。結び。</p>', 148);
  const result = await page.evaluate(() => {
    const p = document.querySelector('#host p');
    const a = p.querySelector('a');
    const authorGlyphs = a.firstChild;
    const before = a.getBoundingClientRect().width;
    const text = p.textContent;
    Katsuji.applyHangAvoidance(p.parentNode, { hanFallback: false });
    const after = a.getBoundingClientRect().width;
    const style = getComputedStyle(a);
    const lines = Katsuji.measurePlannedLines(p);
    alignment.plannedEdges(p, lines);
    return {
      before, after, lines, caps: style.fontVariantCaps, wrap: style.textWrapMode,
      same: p.querySelector('a') === a && a.firstChild === authorGlyphs && p.textContent === text,
    };
  });
  expect(result.caps).toBe('small-caps');
  expect(result.wrap).toBe('nowrap');
  expect(result.after).toBeCloseTo(result.before, 3);
  expect(result.lines.filter((line) => line.text.includes('small caps'))).toHaveLength(1);
  expect(result.same).toBe(true);
});

test('小型大写仍能在两个词之间换行', async ({ page }) => {
  await open(page, '<p style="font:24px Georgia">中<span id="caps" style="font-variant-caps:small-caps" lang="en">small caps</span>字</p>', 78);
  const result = await page.evaluate(() => {
    const p = document.querySelector('#host p');
    const styleSpan = document.querySelector('#caps');
    Katsuji.applyHangAvoidance(p.parentNode, { hanFallback: false, hyphenate: false });
    const lines = Katsuji.measurePlannedLines(p);
    alignment.plannedEdges(p, lines);
    return {
      physical: Katsuji.measureBlockVisualLines(p).lines.map(line => line.text.trim()),
      caps: getComputedStyle(styleSpan).fontVariantCaps,
      text: styleSpan.textContent,
      lines: lines.map((line) => line.text),
    };
  });
  expect(result.caps).toBe('small-caps');
  expect(result.text).toBe('small caps');
  expect(result.physical).toEqual(result.lines);
  expect(result.lines.some((line) => line.endsWith('small'))).toBe(true);
  expect(result.lines.some((line) => line.startsWith('caps'))).toBe(true);
});

test('作者的正文居中仍在浏览器实际居中', async ({ page }) => {
  // In an integer 7em frame seven full-width glyphs can have no space to
  // center. Keep the last two together so both modes have visible margins.
  await open(page, '<p style="font:20px monospace;text-align:center">天地玄黃宇宙<span style="white-space:nowrap">洪荒</span><br>中 office 文</p>', 150);
  for (const snapToEm of [true, false]) {
    const result = await page.evaluate(snapToEm => {
      const p = document.querySelector('#host p');
      const text = p.firstChild;
      const author = alignment.authoredAlignment(p);
      Katsuji.applyHangAvoidance(p.parentNode, { hanFallback: false, snapToEm });
      const lines = Katsuji.measurePlannedLines(p);
      alignment.plannedEdges(p, lines, { ...author, allowShort: true });
      const first = lines[0];
      if (!p.contains(text) || text.data !== first.text) throw Error('找不到原文的第一行');
      const selected = new Range();
      selected.selectNodeContents(text);
      const rect = selected.getBoundingClientRect();
      const rail = alignment.rails(p);
      const expected = (rail.width - alignment.plainAdvance(p, first.text)) / 2;
      const value = { align: getComputedStyle(p).textAlign, first, expected, start: rail.leading(rect), end: rail.trailing(rect) };
      Katsuji.resetHangAdjustments(p.parentNode);
      return value;
    }, snapToEm);
    expect(result.align).toBe('center');
    expect(result.first.residual).toBeGreaterThan(0);
    requireEdge(result.first.residual, '居中行总余量', 2 * result.expected);
    requireEdge(result.start, '居中行首', result.expected);
    requireEdge(result.end, '居中行尾', result.expected);
    requireEdge(result.first.renderedResidual, '居中行读数', result.expected);
  }
});

test('实际渲染把词间空格和中西文交界放大相同比例', async ({ page }) => {
  await open(page, '<p style="font:20px monospace">中<span id="first">ab</span> <span id="second">cd</span> nextterm后</p>', 95);
  const result = await page.evaluate(() => {
    const p = document.querySelector('#host p');
    const first = document.getElementById('first');
    const second = document.getElementById('second');
    const wordSpace = () => second.getBoundingClientRect().left - first.getBoundingClientRect().right;
    const wordBase = wordSpace();
    Katsuji.applyHangAvoidance(p.parentNode, { hanFallback: false, snapToEm: false });
    const lines = Katsuji.measurePlannedLines(p);
    alignment.plannedEdges(p, lines);
    const [line] = lines;
    const script = p.querySelector('[data-ts-plan-gap-kind="script"]');
    return { line, wordRatio: wordSpace() / wordBase, scriptRatio: script.getBoundingClientRect().width / (20 / 6) };
  });
  expect(result.line.text.replace(/\s+/g, ' ')).toBe('中ab cd');
  expect(result.wordRatio).toBeGreaterThan(1);
  expect(result.wordRatio).toBeCloseTo(result.scriptRatio, 2);
  requireEdge(result.line.renderedResidual, result.line.text);
});

for (const writingMode of ['horizontal-tb', 'vertical-rl']) {
  test(`西文逗号和句号按实际字宽悬挂，保留字偶与原标记 (${writingMode})`, async ({ page }) => {
    await open(page, `<p style="font:22px Georgia;writing-mode:${writingMode};inline-size:420px">甲<a id="comma" href="#x">AV,</a><br>乙<span id="period">To.</span></p>`, 500);
    const result = await page.evaluate((writingMode) => {
      const p = document.querySelector('#host p');
      const vertical = writingMode === 'vertical-rl';
      const comma = p.querySelector('#comma');
      const period = p.querySelector('#period');
      const full = ['AV,', 'To.'].map(word => alignment.plainAdvance(p, word));
      const natural = ['AV', 'To'].map((word, i) => full[i] - alignment.plainAdvance(p, word));
      const widths = () => [comma, period].map((el) => {
        const range = document.createRange();
        const text = [...el.childNodes].findLast((node) => node.nodeType === Node.TEXT_NODE);
        range.selectNodeContents(text);
        const rect = range.getBoundingClientRect();
        return vertical ? rect.height : rect.width;
      });
      Katsuji.applyHangAvoidance(p.parentNode, { hanFallback: false });
      // Compare the actual inline ends before and after hanging. Both lines
      // here end naturally, so the target is the body edge, not the column.
      const ends = () => {
        const rail = alignment.rails(p);
        return [comma, period].map(el => rail.width - rail.trailing(el.getBoundingClientRect()));
      };
      const before = ends();
      const plain = Katsuji.measurePlannedLines(p);
      Katsuji.applyHangAvoidance(p.parentNode, { hanFallback: false, hangingPunctuation: true });
      const hung = Katsuji.measurePlannedLines(p);
      const markers = [...p.querySelectorAll('[data-ts-plan-edge-hang=end]')];
      return {
        natural, full, after: widths(),
        pulled: ends().map((end, i) => before[i] - end),
        saved: plain.map((line, index) => line.width - hung[index].width),
        margins: markers.map((el) => -parseFloat(el.style.marginInlineEnd)),
        same: p.querySelector('#comma') === comma && p.querySelector('#period') === period,
      };
    }, writingMode);
    expect(result.same).toBe(true);
    expect(result.margins).toHaveLength(2);
    expect(result.natural.every((advance) => advance > 0)).toBe(true);
    for (let i = 0; i < 2; i++) {
      requireEdge(result.pulled[i], writingMode + ' 第 ' + (i + 1) + ' 行正文', result.natural[i]);
      requireEdge(result.after[i], writingMode + ' 带标点的整词保持原宽', result.full[i]);
      requireEdge(result.margins[i], writingMode + ' 悬挂宽度', result.natural[i]);
      requireEdge(result.saved[i], writingMode + ' 候选扣除量', result.natural[i]);
    }
  });
}

test('西文括号使用作者缩进，链接内外的标点遵守同一悬挂规则', async ({ page }) => {
  await open(page, '<p style="font:22px Georgia;text-indent:2em">(<span lang="en">Office)</span><br>甲<a href="https://example.org/">Collection?</a><br>乙 <span>−1,234.5%</span><br>丙<a href="https://example.org/a">Index</a>.</p>', 500);
  const hung = await page.evaluate(() => {
    const p = document.querySelector('#host p');
    Katsuji.applyHangAvoidance(p.parentNode, {
      hanFallback: false, hangingPunctuation: { hangRight: 'all', hangLeftIndent: true },
    });
    const result = [];
    for (const marker of p.querySelectorAll('[data-ts-plan-edge-hang]')) {
      const side = marker.dataset.tsPlanEdgeHang;
      const text = side === 'start' ? marker.nextSibling?.textContent : marker.previousSibling?.textContent;
      result.push({ side, glyph: side === 'start' ? text?.[0] : text?.at(-1) });
    }
    return result;
  });
  expect(hung).toEqual([
    { side: 'start', glyph: '(' }, { side: 'end', glyph: ')' }, { side: 'end', glyph: '?' },
    { side: 'end', glyph: '.' },
  ]);
});

test('西文标点实际伸入右沟，正文和行尾标记在栏边', async ({ page }) => {
  await open(page, '<p style="font:22px Georgia">中<a href="#x" id="marked">word,</a> alphabet后</p>', 400);
  const result = await page.evaluate(() => {
    const p = document.querySelector('#host p');
    const anchor = p.querySelector('#marked');
    const range = document.createRange();
    range.setStart(p, 0);
    range.setEndBefore(anchor);
    const body = alignment.plainAdvance(p, 'word');
    const full = alignment.plainAdvance(p, 'word,');
    const prefixWidth = range.getBoundingClientRect().width + body;
    p.style.inlineSize = (prefixWidth + 22 / 6 + 3) + 'px';
    Katsuji.applyHangAvoidance(p.parentNode, {
      hanFallback: false, hangingPunctuation: true, snapToEm: false,
    });
    const text = [...anchor.childNodes].find((node) => node.nodeType === Node.TEXT_NODE && node.data.endsWith(','));
    range.selectNodeContents(text);
    const rail = p.getBoundingClientRect().right - parseFloat(getComputedStyle(p).paddingInlineEnd);
    const glyph = range.getBoundingClientRect();
    alignment.requireEdge(anchor.getBoundingClientRect().right - rail, '链接正文右边');
    const lines = Katsuji.measurePlannedLines(p);
    alignment.plannedEdges(p, lines);
    return { line: lines[0], beyond: glyph.right - rail, natural: full - body, end: glyph.left + body - rail };
  });
  expect(result.line.text).toBe('中word,');
  requireEdge(result.line.renderedResidual, result.line.text);
  expect(result.beyond).toBeGreaterThan(0);
  requireEdge(result.end, '去掉逗号后的正文边');
  requireEdge(result.beyond, '逗号实际挂出宽度', result.natural);
});

test('断字词典按作者的字母数限制筛选，跨标签的重音和代理对仍是一个字母', async ({ page }) => {
  await openHost(page);
  const result = await page.evaluate(async () => {
    const { paragraphFor } = await import('/src/katsuji/modules/core/paragraph-state.js');
    const host = document.querySelector('#host');
    const cases = [
      ['co<span>\u0308</span>perate', '6 3 3', [4, 5, 6], [3, 4, 5, 6, 7]],
      ['co\u0308perate', '9 2 2', [], [3, 4, 5, 6, 7]],
      ['a\u{1df00}bcd', '5 3 2', [4], [3, 4]],
      ['able', '4 2 2', [2], []],
      ['index', 'auto', [2, 3], [2, 3]],
      ['abcdefgh', 'auto 3', [3, 4, 5], [2, 3, 4, 5, 6]],
      ['abcdefgh', 'auto 3 2', [3, 4, 5, 6], [2, 3, 4, 5, 6]],
      ['abcdefgh', 'auto 3 auto', [3, 4, 5, 6], [2, 3, 4, 5, 6]],
      ['abcdefgh', 'auto', [], [], 'none'],
    ];
    const paragraphs = cases.map(([html, limit, allowed, fallback, hyphens = 'auto']) => {
      const p = document.createElement('p');
      p.lang = 'en';
      p.style.cssText = 'font:20px/32px monospace;inline-size:66px;hyphens:' + hyphens + ';hyphenate-limit-chars:' + limit;
      p.innerHTML = html;
      host.append(p);
      // Some CSSOM implementations collapse “auto 3 auto” to “auto 3”.
      // Respect the computed value, including inherited and overridden rules.
      const used = getComputedStyle(p).getPropertyValue('hyphenate-limit-chars');
      const expected = !used ? fallback : used === 'auto 3' ? [3, 4, 5] : allowed;
      return { p, text: p.textContent, expected };
    });
    Katsuji.apply(host);
    const saved = paragraphs.map(({ p }) => p.cloneNode(true));
    Katsuji.applyHangAvoidance(host, {
      lineBreakStrategy: 'optimal', hanFallback: false, snapToEm: false, hangingPunctuation: false,
      hyphenate: word => Array.from({ length: word.length + 1 }, (_, i) => i),
    });
    let wrapped = 0;
    for (const { p, text, expected } of paragraphs) {
      const { units, breaks } = paragraphFor(p).source;
      const actual = [...breaks].filter(([, rule]) => rule.type === 'auto').map(([i]) => units[i].index);
      if (String(actual) !== String(expected)) throw Error(text + ' 的候选为 ' + actual + '，预期 ' + expected);
      const plan = Katsuji.measurePlannedLines(p);
      const visual = Katsuji.measureBlockVisualLines(p).lines;
      if (visual.length !== plan.length || plan.some((line, i) => line.text !== visual[i].text) ||
          plan.map(line => line.text).join('') !== text) throw Error(text + ' 实际分行或文字不符');
      alignment.plannedEdges(p, plan, { allowShort: true });
      const hyphens = [...p.querySelectorAll('[data-ts-plan-hyphen]')];
      const automatic = plan.filter(line => line.breakType === 'auto');
      if (hyphens.length !== automatic.length || hyphens.some(el => !el.getBoundingClientRect().width) ||
          automatic.some(line => !expected.includes(line.sourceEnd))) throw Error(text + ' 断字符位置错误');
      if (automatic.length) wrapped++;
    }
    Katsuji.resetHangAdjustments(host);
    Katsuji.unrelaxBuiltinLineBreak(host);
    if (host.children.length !== saved.length || paragraphs.some(({ p }, i) =>
      p !== host.children[i] || !p.isEqualNode(saved[i]))) throw Error('复位后丢失原文或作者样式');
    return wrapped;
  });
  expect(result).toBeGreaterThan(0);
});
