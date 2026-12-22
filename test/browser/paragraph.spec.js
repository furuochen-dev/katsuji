import { expect, test } from '@playwright/test';
import { requireEdge } from '../support/alignment.js';
import { openHost } from '../support/host.js';

async function open(page, html, width = 135) {
  await openHost(page);
  await page.evaluate(({ html, width }) => {
    const host = document.getElementById('host');
    host.style.width = width + 'px';
    host.innerHTML = html;
    Katsuji.apply(host);
  }, { html, width });
}

test('无参排版识别正文中的词、数值和交界缝，单步重排得到相同结果', async ({ page }) => {
  await open(page, '<p style="font:24px/1.5 monospace">甲AV To乙<br>丙−1,200.50%丁</p>', 300);
  const result = await page.evaluate(() => {
    const host = document.getElementById('host');
    const p = host.firstElementChild;
    const snapshot = () => ({
      rows: Katsuji.measurePlannedLines(p),
      text: p.textContent,
      html: p.innerHTML,
    });
    Katsuji.applyHangAvoidance(host);
    const all = snapshot();
    Katsuji.resetHangAdjustments(host);
    for (let n = 0; n < 10 && Katsuji.stepHangAvoidance(host); n++) { /* finish */ }
    return { all, stepped: snapshot() };
  });
  expect(result.all.rows.map(row => row.text)).toEqual(['甲AV To乙', '丙−1,200.50%丁']);
  // Four-pixel script spaces on both sides. The first line also has a word space.
  expect(result.all.rows[0].stretch).toBeGreaterThan(6);
  expect(result.all.rows[1].stretch).toBeCloseTo(6, 2);
  expect(result.all.text).toBe('甲AV To乙丙−1,200.50%丁');
  expect(result.stepped).toEqual(result.all);
});

test('整段寻优时汉字补白只受 hanFallback 控制，无需在段内放入其他文字', async ({ page }) => {
  await open(page, '<p style="font-size:20px">甲乙丙丁戊己庚辛壬癸</p>', 90);
  const result = await page.evaluate(() => {
    const p = document.querySelector('p');
    const run = options => {
      Katsuji.applyHangAvoidance(p, { lineBreakStrategy: 'optimal', snapToEm: false, ...options });
      const rows = Katsuji.measurePlannedLines(p);
      const allowHan = options?.hanFallback !== false;
      const edges = alignment.plannedEdges(p, rows, { allowHan, flush: allowHan });
      if (!allowHan) for (const row of edges) {
        alignment.requireEdge(row.actual, row.text, alignment.rails(p).width - alignment.plainAdvance(p, row.text));
      }
      return rows;
    };
    const strict = run({ hanFallback: false });
    const defaults = run();
    const enabled = run({ hanFallback: true });
    const strictAgain = run({ hanFallback: false });
    Katsuji.applyHangAvoidance(p);
    return { strict, defaults, enabled, strictAgain, initial: Katsuji.measurePlannedLines(p) };
  });
  expect(result.initial).toEqual([]);
  expect(result.strictAgain).toEqual(result.strict);
  expect(result.strict.every(row => !row.hanAdjustment)).toBe(true);
  expect(result.strict.some(row => row.renderedResidual > 1)).toBe(true);
  expect(result.enabled).toEqual(result.defaults);
  expect(result.enabled.some(row => row.hanAdjustment > 1)).toBe(true);
  for (const row of result.enabled.slice(0, -1)) requireEdge(row.renderedResidual, row.text);
});

test('词典选项只改变词内断点，保留词界和作者的软连字符', async ({ page }) => {
  await open(page, '<p lang="en" style="font:20px monospace">abcdef<br>abc&shy;def<br>abc def</p>', 54);
  const result = await page.evaluate(() => {
    const p = document.querySelector('p');
    const calls = [];
    const run = hyphenate => {
      Katsuji.applyHangAvoidance(p, { hyphenate, snapToEm: false });
      const lines = Katsuji.measurePlannedLines(p);
      alignment.plannedEdges(p, lines);
      return lines.map(row => [row.text, row.breakType]);
    };
    const custom = run((word, lang) => { calls.push([word, lang]); return [3]; });
    const disabled = run(false);
    return { calls, custom, disabled };
  });
  expect(result.calls).toEqual([['abcdef', 'en']]);
  expect(result.custom[0]).toEqual(['abc', 'auto']);
  expect(result.disabled[0][1]).toBe('emergency');
  for (const lines of [result.custom, result.disabled]) {
    expect(lines.slice(-4)).toEqual([['abc', 'soft'], ['def', 'hard'], ['abc', 'normal'], ['def', 'end']]);
  }
});

test('纯方块字也能比较整段候选，禁用补白后仍按组断行', async ({ page }) => {
  await open(page, '<p>甲乙「𠮷野家」天地……玄黃，宇宙洪荒。<br>「戊己」庚辛壬癸。</p>', 96);
  const result = await page.evaluate(() => {
    const p = document.querySelector('#host p');
    const host = p.parentElement;
    function run() {
      Katsuji.applyHangAvoidance(host, { lineBreakStrategy: 'optimal', hanFallback: false, hangingPunctuation: true });
      const rows = Katsuji.measurePlannedLines(p);
      alignment.plannedEdges(p, rows);
      return {
        rows,
        html: p.innerHTML,
        breaks: p.querySelectorAll('[data-ts-plan-break]').length,
      };
    }
    const first = run();
    const repeated = run();
    Katsuji.applyHangAvoidance(host);
    return { first, repeated, restored: !p.querySelector('[data-ts-plan-break]') };
  });
  expect(result.first.rows.length).toBeGreaterThan(2);
  expect(result.first.breaks).toBe(result.first.rows.length - 2);
  expect(result.first.rows.map((line) => line.text).join('')).toBe('甲乙「𠮷野家」天地……玄黃，宇宙洪荒。「戊己」庚辛壬癸。');
  expect(result.first.rows.filter((line) => line.breakType === 'hard')).toHaveLength(1);
  for (const line of result.first.rows) {
    expect(line.text).not.toMatch(/^[」、，。]|「$|(?<!…)…$|^…(?!…)/u);
    expect(line.hanAdjustment).toBe(0);
  }
  expect(result.repeated).toEqual(result.first);
  expect(result.restored).toBe(true);
});

test('词边界自身就能要求控制折行，不依赖段内是否出现汉字', async ({ page }) => {
  await open(page, '<p style="font:20px monospace">first second third fourth</p>', 100);
  const rows = await page.evaluate(() => {
    const p = document.querySelector('p');
    Katsuji.applyHangAvoidance(p.parentNode);
    const lines = Katsuji.measurePlannedLines(p);
    for (const row of alignment.plannedEdges(p, lines)) {
      alignment.requireEdge(row.actual, row.text, alignment.rails(p).width - alignment.plainAdvance(p, row.text));
    }
    return lines.map(row => row.text);
  });
  expect(rows).toEqual(['first', 'second', 'third', 'fourth']);
});

test('作者逐行回调收到实际的挤推量，none 保留自然缝，不污染下一次排版', async ({ page }) => {
  await open(page, '<p style="font:20px monospace">中ab cd ef gh ij kl 中西文</p>', 110);
  const result = await page.evaluate(() => {
    const p = document.querySelector('p');
    const defaults = Katsuji.config.hang.strategyDecider;
    const calls = [];
    const options = { hanFallback: false, hyphenate: false };
    Katsuji.applyHangAvoidance(p.parentNode, { ...options,
      hang: { strategyDecider: (...args) => { calls.push(args); return 'none'; } } });
    const rows = Katsuji.measurePlannedLines(p);
    alignment.plannedEdges(p, rows, { natural: true });
    const count = calls.length;
    Katsuji.applyHangAvoidance(p.parentNode, options);
    alignment.plannedEdges(p, Katsuji.measurePlannedLines(p), { flush: true });
    return { rows, count, calls, same: defaults === Katsuji.config.hang.strategyDecider };
  });
  expect(result.rows.length).toBeGreaterThan(1);
  expect(result.count).toBeGreaterThan(0);
  expect(result.count).toBeLessThan(result.rows.length);
  expect(result.calls).toHaveLength(result.count);
  for (const args of result.calls) {
    expect(args).toHaveLength(4);
    expect(args.every((arg) => Number.isFinite(arg) && arg >= 0)).toBe(true);
  }
  expect(result.rows[0].text).toBe('中ab cd');
  expect(result.rows[0].adjustment).toBe(0);
  expect(result.rows[0].residual).toBeGreaterThan(0);
  expect(result.same).toBe(true);
});

test('逐行与一次排完整篇相同，跨段、硬断、取消和重新排版都复用同一进度', async ({ page }) => {
  await open(page, '<p>「本行」一二三四五六，七八九十。</p><p>中文 alpha beta gamma delta<br>甲乙 ab cd ef gh 又一行文字。</p>');
  const result = await page.evaluate(() => {
    const host = document.getElementById('host');
    const second = host.lastElementChild;
    const options = { hanFallback: false, hangingPunctuation: true };
    Katsuji.applyHangAvoidance(host, options);
    const snapshot = () => ({ html: host.innerHTML, lines: Katsuji.measurePlannedLines(second) });
    const expected = snapshot();
    Katsuji.resetHangAdjustments(host);
    const reset = host.innerHTML;
    function step() { return Katsuji.stepHangAvoidance(host, options); }
    for (let i = 0; i < 40; i++) if (step()?.block === second) break;
    const partial = Katsuji.measurePlannedLines(second).length;
    Katsuji.resetHangAdjustments(host);
    const clean = host.innerHTML === reset;
    const steps = [];
    for (let i = 0; i < 40; i++) {
      const hit = step();
      if (!hit) break;
      if (hit.block === second) steps.push([hit.kind, hit.blockIndex, hit.lineIndex, Katsuji.measurePlannedLines(second).length]);
    }
    return { expected, actual: snapshot(), partial, clean, steps, finished: step() === null };
  });
  expect(result.expected.lines.length).toBeGreaterThan(2);
  expect(result.partial).toBe(1);
  expect(result.clean).toBe(true);
  expect(result.steps).toEqual(result.expected.lines.map((_, i) => ['line', 1, i, i + 1]));
  expect(result.actual).toEqual(result.expected);
  expect(result.finished).toBe(true);
});

for (const wrapper of ['jukugo', 'phonetic-run']) {
  test('只合成选中行内的熟语，保留原始节点和硬断前注音 ' + wrapper, async ({ page }) => {
    const group = (base) => '<' + wrapper + '>' + [...base].map((c) =>
      '<ruby><b>' + c + '</b><rt>か</rt></ruby>').join('') + '</' + wrapper + '>';
    await open(page, '<p>' + group('一二三四五六七八九十') + '甲 office 乙丙丁戊<br>' + group('辛壬') + '</p>', 94);
    const result = await page.evaluate((wrapper) => {
      const p = document.querySelector('p');
      const host = p.parentElement;
      const original = p.innerHTML;
      const text = p.textContent;
      const nodes = [...p.querySelectorAll('ruby, b, rt')];
      Katsuji.applyHangAvoidance(host, { hanFallback: false, jukugo: wrapper });
      const rows = Katsuji.measurePlannedLines(p);
      const merged = [...p.querySelectorAll('ruby[data-ts-jukugo-merged]')].map((ruby) =>
        [...ruby.querySelectorAll('b')].map((e) => e.textContent).join(''));
      const identity = nodes.every((node) => p.contains(node));
      const sameText = text === p.textContent;
      Katsuji.resetHangAdjustments(host);
      return { rows, merged, sameText, identity, same: nodes.every((node) => p.contains(node)) && p.innerHTML === original };
    }, wrapper);
    expect(result.rows[0].text.length).toBeLessThan(10);
    expect(result.rows[0].text.length).toBeGreaterThan(1);
    expect(result.rows[0].width).toBeLessThanOrEqual(result.rows[0].target + 0.125);
    expect(result.merged).toContain(result.rows[0].text);
    expect(result.merged).not.toContain('辛壬');
    expect(result).toMatchObject({ same: true, identity: true, sameText: true });
  });
}

test('浏览器初排的熟语复位后仍是同一批作者元素，保留事件和属性', async ({ page }) => {
  await open(page, '<p><jukugo><ruby id="one"><b>甲</b><rt>か</rt></ruby><ruby>乙<rt>き</rt></ruby></jukugo>天地玄黃宇宙洪荒日月盈昃。</p>', 103);
  const result = await page.evaluate(() => {
    const p = document.querySelector('p');
    const original = p.innerHTML;
    const first = p.querySelector('#one');
    let fired = false;
    first.addEventListener('test', () => { fired = true; });
    Katsuji.applyHangAvoidance(p.parentNode);
    const merged = !!p.querySelector('ruby[data-ts-jukugo-merged]');
    Katsuji.resetHangAdjustments(p.parentNode);
    p.querySelector('ruby').dispatchEvent(new Event('test'));
    return { merged, fired, same: first === p.querySelector('#one') && original === p.innerHTML };
  });
  expect(result).toEqual({ merged: true, fired: true, same: true });
});

test('收下段末或硬断前的最后一个句号时可用悬挂沟，原本放得下的短行照常收尾', async ({ page }) => {
  await open(page, '<p style="font-size:20px;inline-size:80px;box-sizing:content-box">甲乙丙丁。<br>甲。<br>戊己庚辛。</p>');
  const rows = await page.evaluate(() => {
    const p = document.querySelector('p');
    const ruler = document.createElement('span');
    ruler.style.whiteSpace = 'nowrap';
    p.append(ruler);
    function width(text) {
      ruler.textContent = text;
      return ruler.getBoundingClientRect().width;
    }
    const widths = ['甲乙丙丁', '甲。', '戊己庚辛'].map(width);
    ruler.remove();
    p.style.inlineSize = Math.max(...widths) + 'px';
    Katsuji.applyHangAvoidance(p.parentNode, { lineBreakStrategy: 'optimal', hangingPunctuation: true,
      hanFallback: false, snapToEm: false });
    const lines = Katsuji.measurePlannedLines(p);
    const checked = alignment.plannedEdges(p, lines, { flush: true }).map(row => row.i);
    return { widths, lines, checked };
  });
  expect(rows.checked).toEqual([0, 2]);
  expect(rows.lines[1].renderedResidual).toBeNull();
  expect(rows.lines.map(row => [row.text, row.breakType])).toEqual([['甲乙丙丁。', 'hard'], ['甲。', 'hard'], ['戊己庚辛。', 'end']]);
  rows.lines.forEach((row, i) => expect(row.width).toBeCloseTo(rows.widths[i], 1));
});

test('策略出错时撤销本轮操作，下一轮仍可从第一段重新开始', async ({ page }) => {
  await open(page, '<p>甲乙丙丁戊己庚辛壬癸。</p><p style="text-align:justify!important">甲 alpha beta gamma delta 乙。</p>', 104);
  const result = await page.evaluate(() => {
    const host = document.getElementById('host');
    const before = host.innerHTML;
    let error;
    try {
      Katsuji.applyHangAvoidance(host, { hangingPunctuation: true,
        hanFallback: false, hyphenate() { throw Error('dictionary unavailable'); },
      });
    } catch (err) { error = err.message; }
    const clean = before === host.innerHTML;
    const first = Katsuji.stepHangAvoidance(host, { hanFallback: false });
    Katsuji.applyHangAvoidance(host, { hanFallback: false });
    return { error, clean, block: first.blockIndex, line: first.lineIndex, count: Katsuji.measurePlannedLines(host.lastChild).length };
  });
  expect(result).toMatchObject({ error: 'dictionary unavailable', clean: true, block: 0, line: 0 });
  expect(result.count).toBeGreaterThan(1);
});

test('只有方块单元的段落保留原排法，包括直立西文、纵中横、隐藏单词和西文注音', async ({ page }) => {
  await open(page, '<p style="writing-mode:vertical-rl;inline-size:150px">甲<span style="text-orientation:upright">ABC</span>、<span style="text-combine-upright:all">12</span>%乙<ruby>𠮷<rt>kichi</rt></ruby><span hidden>hidden text</span>野家。丙丁戊己庚辛壬癸。</p>');
  const result = await page.evaluate(() => {
    const p = document.querySelector('p');
    function run(options) {
      Katsuji.applyHangAvoidance(p.parentNode, { hangingPunctuation: true, ...options });
      const range = document.createRange();
      range.selectNodeContents(p);
      return { lines: Katsuji.measurePlannedLines(p), fixed: p.hasAttribute('data-ts-plan'),
        rects: [...range.getClientRects()].map(r => [r.x, r.y, r.width, r.height]) };
    }
    const before = run();
    const after = run({ hanFallback: false });
    return { before, after };
  });
  expect(result.after.fixed).toBe(false);
  expect(result.after).toEqual(result.before);
});

test('候选数量增长时复用 Range，测量不在原段落留下探针', async ({ page }) => {
  await open(page, '<p>甲 office text、乙 AV To、丙 ffi text。丁 office note 甲乙。</p>', 118);
  const result = await page.evaluate(() => {
    const p = document.querySelector('p');
    const create = document.createRange;
    let created = 0;
    document.createRange = function () { created++; return create.call(this); };
    try {
      Katsuji.applyHangAvoidance(p.parentElement, { hanFallback: false, hyphenate: false });
      return { created, lines: Katsuji.measurePlannedLines(p).length,
        probes: document.querySelectorAll('[data-ts-plan-probe]').length };
    } finally {
      delete document.createRange;
    }
  });
  expect(result.lines).toBeGreaterThan(2);
  expect(result.probes).toBe(0);
  expect(result.created).toBeLessThan(result.lines);
});

test('重新扫描正文撤销单步进度，整段重排和切换策略都不会累积标点缝', async ({ page }) => {
  await open(page, '<p>中文「三个，」四五六。七八九 <a href="#a">alpha beta</a> gamma 结尾。</p>', 150);
  const result = await page.evaluate(() => {
    const host = document.getElementById('host');
    const p = host.firstElementChild;
    const link = p.querySelector('a');
    const source = p.textContent;
    const count = () => p.querySelectorAll('.ts-gap').length;
    const expected = count();
    const options = { hanFallback: false };
    const rows = [];
    Katsuji.stepHangAvoidance(host, options);
    for (const opts of [options, {}, { lineBreakStrategy: 'optimal' }, options]) {
      Katsuji.apply(host);
      rows.push([count(), p.textContent === source, p.querySelector('a') === link,
        host.hasAttribute('data-ts-step-phase'), p.querySelectorAll('[data-ts-plan-break]').length]);
      Katsuji.applyHangAvoidance(host, opts);
    }
    return { expected, rows };
  });
  expect(result.expected).toBeGreaterThan(0);
  for (const row of result.rows) expect(row).toEqual([result.expected, true, true, false, 0]);
});

test('直接在段落上调用时，两种断行策略都能重排并保留作者的链接和样式', async ({ page }) => {
  await open(page, '<p style="text-align:justify!important;padding-inline-end:5px!important">甲<a>word phrase</a>乙丙丁。甲乙丙丁。</p>', 130);
  const result = await page.evaluate(() => {
    const p = document.querySelector('p');
    const a = p.querySelector('a');
    const source = p.textContent;
    const outcomes = [];
    for (const lineBreakStrategy of ['local', 'optimal']) {
      Katsuji.applyHangAvoidance(p, { lineBreakStrategy, hanFallback: false, hangingPunctuation: true });
      const lines = Katsuji.measurePlannedLines(p);
      alignment.plannedEdges(p, lines);
      outcomes.push([lines.length, getComputedStyle(p).lineBreak]);
      Katsuji.resetHangAdjustments(p);
    }
    return { outcomes, source: p.textContent === source, link: a === p.querySelector('a'),
      align: p.style.textAlign, padding: p.style.paddingInlineEnd, priority: p.style.getPropertyPriority('padding-inline-end') };
  });
  expect(result).toMatchObject({ source: true, link: true, align: 'justify', padding: '5px', priority: 'important' });
  for (const [count, lineBreak] of result.outcomes) {
    expect(count).toBeGreaterThan(1);
    expect(lineBreak).toBe('anywhere');
  }
});

test('连写的半角盒和余下标点缝与逐行反馈一致，尤其是两条朝内的缝', async ({ page }) => {
  await open(page, '<p>甲）（乙</p><p>甲（（乙</p><p>甲」「乙</p><p>甲「（乙</p><p>甲，。乙</p>');
  const result = await page.evaluate(() => {
    const host = document.getElementById('host');
    const blocks = [...host.children];
    Katsuji.applyHangAvoidance(host);
    const original = blocks.map(p => ({
      halves: [...p.querySelectorAll('.ts-half-punct')].map(e => e.textContent),
      stretch: p.querySelectorAll('span.ts-gap').length * 16 * 3 / 8,
    }));
    Katsuji.applyHangAvoidance(host, { lineBreakStrategy: 'optimal' });
    return { original, planned: blocks.map(p => ({
      halves: [...p.querySelectorAll('[data-ts-plan-punct]')].filter(e => e.getBoundingClientRect().width < 12).map(e => e.textContent),
      stretch: Katsuji.measurePlannedLines(p)[0].stretch,
    })) };
  });
  expect(result.original[0].stretch).toBeGreaterThan(0);
  expect(result.planned).toEqual(result.original);
});

test('样张切换断行策略时保留正文、词距和实测标记', async ({ page }) => {
  await page.goto('/examples/mixed.html?width=270&hang=1&guides=1');
  await page.waitForFunction(() => window.__typesetReady);
  const labels = () => page.locator('.paper p').evaluateAll(blocks => blocks.map(p => {
    const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
    let base = '';
    let reading = '';
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (node.parentElement.closest('rt')) reading += node.data;
      else base += node.data;
    }
    return { base, reading, raw: p.textContent };
  }));
  const original = await labels();
  const authors = await page.locator('.paper a, .paper ruby:not([data-ts-jukugo-merged]), .paper rt:not([data-ts-jukugo-reading]), .paper br').elementHandles();
  await expect(page.locator('#measure')).toHaveValue('270');
  await expect(page.locator('#hang')).toBeChecked();
  await expect(page.locator('#show-guides')).toBeChecked();
  const check = async (optimal) => {
    await page.waitForFunction(() => window.__typesetReady);
    const snapshot = await page.evaluate(async () => {
      const alignment = await import('/test/support/alignment.js');
      await alignment.afterPaint();
      const paragraphs = alignment.galleryEdges();
      const lines = window.plannedLines();
      return {
        first: lines[0].length,
        square: lines[5].length,
        breaks: lines.flat().filter(line => line.breakType !== 'hard' && line.breakType !== 'end').length,
        fixed: paragraphs.filter(p => p.fixed).flatMap(p => p.rows).length,
        visual: paragraphs.flatMap(p => p.rows).length,
        markers: document.querySelectorAll('[data-ts-plan-break]').length,
        labels: document.querySelectorAll('.shortfall').length,
        han: lines.flat().some(line => line.hanAdjustment !== 0),
        gaps: document.querySelectorAll('[data-ts-plan-gap-kind="script"]').length,
      };
    });
    expect(snapshot.first).toBeGreaterThan(0);
    expect(snapshot.square > 0).toBe(optimal);
    expect(snapshot.markers).toBe(snapshot.breaks);
    expect(snapshot.fixed).toBeGreaterThanOrEqual(snapshot.breaks);
    expect(snapshot.labels).toBe(snapshot.visual);
    expect(snapshot.labels - snapshot.fixed).toBe(optimal ? 0 : 2);
    expect(snapshot.han).toBe(false);
    expect(snapshot.gaps).toBeGreaterThan(0);
    expect(await labels()).toEqual(original);
  };
  await check(false);
  await page.locator('#strategy').selectOption('local');
  await check(false);
  await page.locator('#strategy').selectOption('optimal');
  await check(true);
  await page.locator('#strategy').selectOption('auto');
  await check(false);
  expect(await page.evaluate(async nodes => {
    const { default: k } = await import('/src/katsuji/index.js');
    k.resetHangAdjustments(document.querySelector('.gallery'));
    return nodes.every(node => node.isConnected);
  }, authors)).toBe(true);
  expect(await labels()).toEqual(original);
});

test('读取带 Ruby 的独立行内组件时只取底文，不触发自定义元素构造', async ({ page }) => {
  await open(page, '<p>甲<test-inline style="display:inline-block"><ruby>京<rt>きょう</rt>都</ruby></test-inline>乙 alpha beta</p>');
  const result = await page.evaluate(() => {
    const p = document.querySelector('#host p');
    let created = 0;
    customElements.define('test-inline', class extends HTMLElement {
      constructor() {
        super();
        created++;
      }
    });
    const el = p.querySelector('test-inline');
    const read = () => {
      Katsuji.applyHangAvoidance(p, { hanFallback: false });
      return Katsuji.measurePlannedLines(p).map(row => row.text).join('');
    };
    const first = read();
    const second = read();
    Katsuji.resetHangAdjustments(p);
    return { first, second, same: el === p.querySelector('test-inline'), created };
  });
  expect(result.created).toBe(1);
  expect(result.first).toContain('甲京都乙');
  expect(result.second).toBe(result.first);
  expect(result.same).toBe(true);
});

test('自定义前后有空标点在初排和显式候选内都能插缝', async ({ page }) => {
  await open(page, '<p>甲★乙☆丙 alpha beta</p>', 400);
  const result = await page.evaluate(() => {
    const p = document.querySelector('#host p');
    Katsuji.setPunctConfig({ gapAfter: '★', gapBefore: '☆' });
    Katsuji.apply(p);
    const count = () => p.querySelectorAll('.ts-gap').length;
    const initial = count();
    const runs = [];
    for (const lineBreakStrategy of ['local', 'optimal']) {
      Katsuji.applyHangAvoidance(p, { lineBreakStrategy });
      runs.push([...p.querySelectorAll('[data-ts-plan-gap-kind="punct"]')].map(gap => +gap.dataset.tsPlanGap));
    }
    Katsuji.resetHangAdjustments(p);
    return { initial, restored: count(), runs };
  });
  expect(result).toEqual({ initial: 2, restored: 2, runs: [[2, 3], [2, 3]] });
});

test('全角和直立数串的断点、标点盒及缝宽不受同段的其他词和数值影响', async ({ page }) => {
  const cases = [
    ['horizontal-tb', '東京１２３，４５６％。一二三四'],
    ['horizontal-tb', '甲乙:丙丁(戊己)庚辛'],
    ['vertical-lr', '如<span style="text-orientation:upright">123，456％</span>。正文结束。'],
  ];
  const html = cases.flatMap(([mode, text]) => ['末尾', 'office 50%', 'of&shy;fice'].map(tail =>
    `<p style="writing-mode:${mode};inline-size:90px"><span>${text}</span><br>${tail}</p>`));
  await open(page, html.join(''), 90);
  const result = await page.evaluate(() => {
    const host = document.querySelector('#host');
    Katsuji.applyHangAvoidance(host, { lineBreakStrategy: 'optimal', hanFallback: false });
    return [...host.children].map(p => {
      const first = p.firstElementChild;
      const rows = Katsuji.measurePlannedLines(p);
      return { html: first.innerHTML, rows: rows.slice(0, rows.findIndex(row => row.breakType === 'hard') + 1),
        punct: [...first.querySelectorAll('[data-ts-plan-punct]')].map(box => box.textContent) };
    });
  });
  for (let i = 0; i < result.length; i += 3) {
    expect(result[i].rows.length).toBeGreaterThan(1);
    if (cases[i / 3][1].includes('，')) expect(result[i].punct).toContain('，');
    expect(result[i + 1]).toEqual(result[i]);
    expect(result[i + 2]).toEqual(result[i]);
  }
});

test('汉字和方块单元间的可折叠空格归零，保留数内、词内和不间断空白', async ({ page }) => {
  await open(page, '<p style="writing-mode:vertical-rl;inline-size:800px">侧转 AV，甲 <span style="text-combine-upright:all">12</span> % 乙 <span style="text-orientation:upright">A B</span> 丙&nbsp;丁</p>');
  const result = await page.evaluate(() => {
    const p = document.querySelector('#host p');
    const original = p.textContent;
    Katsuji.applyHangAvoidance(p, { hanFallback: false });
    const intervals = [...p.querySelectorAll('[data-ts-plan-gap]')].filter(node => node.textContent === ' ')
      .map(node => [node.dataset.tsPlanGapKind, node.getBoundingClientRect().height]);
    return { intervals, preserved: p.textContent === original && p.textContent.includes('丙\u00a0丁') };
  });
  expect(result.preserved).toBe(true);
  expect(result.intervals.map(([type]) => type)).toEqual(['script', 'source', 'number', 'source', 'source', 'source', 'source']);
  expect(result.intervals.map(([, width]) => width > 0)).toEqual([true, false, true, false, false, true, false]);
});

test('逐行和整段熟语探针都不重新构造或挂载作者的行内组件', async ({ page }) => {
  await open(page, '<p>初め<reading-note>に<jukugo><ruby>東<rt>とう</rt></ruby><ruby>京<rt>きょう</rt></ruby></jukugo></reading-note>です。地球全体。別の行を書きます。</p>', 175);
  const result = await page.evaluate(() => {
    const style = document.createElement('style');
    style.textContent = 'reading-note { font-size: 125% }';
    document.head.appendChild(style);
    const p = document.querySelector('#host p');
    const element = p.querySelector('reading-note');
    const rubies = [...p.querySelectorAll('ruby')];
    const content = p.innerHTML;
    let constructed = 0;
    let connected = 0;
    customElements.define('reading-note', class extends HTMLElement {
      constructor() {
        super();
        constructed++;
      }
      connectedCallback() { connected++; }
    });
    const width = Katsuji.probeJukugoRunWidthPx(rubies);
    for (const lineBreakStrategy of ['local', 'optimal', 'auto']) {
      Katsuji.applyHangAvoidance(p, { lineBreakStrategy });
      Katsuji.resetHangAdjustments(p);
    }
    return { constructed, connected, width, restored: p.innerHTML === content &&
      p.querySelector('reading-note') === element && rubies.every(ruby => element.contains(ruby)) };
  });
  expect(result.width).toBeGreaterThan(0);
  expect(result.restored).toBe(true);
  expect(result.constructed).toBe(1);
  expect(result.connected).toBe(1);
});

test('同行字距由可见邻字决定，跨标签、可选断点和同段尾文都不改变它', async ({ page }) => {
  await open(page, '', 720);
  const cases = await page.evaluate(() => {
    const host = document.getElementById('host');
    const results = [];
    const range = new Range();
    const glyph = tag => {
      const walker = document.createTreeWalker(host.querySelector(tag), NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        if (!walker.currentNode.data.trim()) continue;
        range.selectNodeContents(walker.currentNode);
        return range.getBoundingClientRect();
      }
    };
    for (const [left, right, expected] of [['汉', 'ABC', 4], ['ABC', '汉', 4], ['汉', '字', 0]]) {
      for (const marker of ['', ' ', '<wbr>', ' <wbr>', '<wbr> ', '<i> </i><wbr> ', '\u200b']) {
        for (const tail of ['', '甲 office 乙']) {
          host.innerHTML = '<p style="font-size:24px"><b>' + left + '</b>' + marker + '<u>' + right + '</u>' + tail + '</p>';
          Katsuji.apply(host);
          const p = host.firstElementChild;
          const original = p.innerHTML;
          const wbr = p.querySelector('wbr');
          const gaps = [];
          for (const lineBreakStrategy of ['auto', 'local', 'optimal']) {
            Katsuji.applyHangAvoidance(host, { lineBreakStrategy });
            gaps.push(glyph('u').left - glyph('b').right);
          }
          Katsuji.resetHangAdjustments(host);
          results.push({ left, right, marker, tail, expected, gaps,
            restored: p.innerHTML === original && wbr === p.querySelector('wbr') });
        }
      }
    }
    return results;
  });
  for (const entry of cases) {
    expect(entry.restored, JSON.stringify(entry)).toBe(true);
    for (const gap of entry.gaps) expect(gap, JSON.stringify(entry)).toBeCloseTo(entry.expected, 1);
  }
});

test('在可选断点处折行时连同相邻的可折叠空白一起消耗', async ({ page }) => {
  await open(page, '', 82);
  const cases = await page.evaluate(() => {
    const host = document.getElementById('host');
    const results = [];
    for (const marker of ['<wbr>', ' <wbr>', '<wbr> ', ' <wbr> ', '\u200b']) {
      host.innerHTML = '<p style="font:20px/1.5 monospace">甲乙丙丁' + marker + '<em>ABC</em></p>';
      const p = host.firstElementChild;
      const source = p.textContent;
      Katsuji.apply(host);
      Katsuji.applyHangAvoidance(host, { hanFallback: false, snapToEm: false });
      const rows = Katsuji.measurePlannedLines(p);
      alignment.plannedEdges(p, rows);
      const range = new Range();
      range.selectNodeContents(p.querySelector('em'));
      results.push({ marker, rows, text: p.textContent === source,
        indent: range.getBoundingClientRect().left - p.getBoundingClientRect().left });
    }
    return results;
  });
  for (const { rows, marker, text, indent } of cases) {
    expect(rows.map(row => [row.text, row.breakType]), marker).toEqual([['甲乙丙丁', 'wbr'], ['ABC', 'end']]);
    expect(rows[0].stretch).toBe(0);
    expect(rows[1].stretch).toBe(0);
    expect(indent).toBeCloseTo(0, 1);
    expect(text).toBe(true);
  }
});

test('作者的 justify 和自动平衡不能拉开汉字或重选断点，重排后能恢复原样', async ({ page }) => {
  const text = '一二三四五六七八九十，庭前花木繁盛，院中老树成荫。春天来了，细雨落在屋檐上。又是一年。';
  const style = 'text-align:justify!important;text-wrap:balance;line-break:strict!important';
  await open(page, '<p>' + text + '</p><p style="' + style + '">' + text + '</p>', 194.625);
  const report = await page.evaluate(() => {
    const host = document.querySelector('#host');
    const [a, b] = host.querySelectorAll('p');
    const rows = [];
    for (const mode of ['horizontal-tb', 'vertical-rl', 'vertical-lr']) {
      host.style.cssText = 'font-size:18px;line-height:32px;inline-size:194.625px;writing-mode:' + mode;
      for (const strategy of ['auto', 'local', 'optimal']) {
        const original = b.getAttribute('style');
        const config = { lineBreakStrategy: strategy, hanFallback: false, hangingPunctuation: true };
        Katsuji.applyHangAvoidance(host, config);
        const read = p => {
          const plan = Katsuji.measurePlannedLines(p);
          if (plan.length) alignment.plannedEdges(p, plan);
          else alignment.squareEdges(p);
          const range = new Range();
          const points = Katsuji.flattenParagraph(p).filter(t => t.type === 'char').slice(0, 6).map(item => {
            range.setStart(item.node, item.offset);
            range.setEnd(item.node, item.offset + item.ch.length);
            const rect = range.getBoundingClientRect();
            return mode === 'horizontal-tb' ? rect.left : rect.top;
          });
          return { text: Katsuji.measureBlockVisualLines(p).lines.map(l => l.text),
            advance: points.slice(1).map((x, i) => +(x - points[i]).toFixed(2)) };
        };
        const normal = read(a);
        const actual = read(b);
        const css = getComputedStyle(b);
        const flow = [css.textAlign, css.lineBreak, css.textWrapStyle];
        Katsuji.applyHangAvoidance(host, config);
        const second = read(b);
        Katsuji.resetHangAdjustments(host);
        rows.push({ mode, strategy, normal, actual, second, flow, clean: b.getAttribute('style') === original });
      }
    }
    return rows;
  });
  expect(report).toHaveLength(9);
  for (const { mode, strategy, normal, actual, second, flow, clean } of report) {
    expect(normal.advance).toHaveLength(5);
    const key = [mode, strategy].join(' ');
    expect(flow, key).toEqual(['start', 'anywhere', 'auto']);
    expect(actual.text, key).toEqual(normal.text);
    expect(actual.advance, key).toEqual(normal.advance);
    expect(second, key).toEqual(actual);
    expect(clean, key).toBe(true);
  }
});

test('逐行函数允许挤推的普通行要贴边，返回 none 的行保持原来的字距', async ({ page }) => {
  await open(page, '<p>清晨，远山一片云。河畔，晨光洒满小路。向北走，稻田一直铺到村外。春风渐起，花木成荫。</p>', 175.375);
  for (const snapToEm of [true, false]) {
    const output = await page.evaluate(snapToEm => {
      const host = document.querySelector('#host');
      const p = host.firstElementChild;
      // A half-em indent gives the first line room to move even when all
      // glyph advances equal the em in the snapped frame.
      p.style.textIndent = snapToEm ? '0.5em' : '';
      const decide = Katsuji.config.hang.strategyDecider;
      const render = strategyDecider => {
        const decisions = [];
        const options = { snapToEm };
        if (strategyDecider) options.hang = { strategyDecider: (...args) => {
          const value = strategyDecider(...args);
          decisions.push(value);
          return value;
        } };
        Katsuji.applyHangAvoidance(host, options);
        const lines = Katsuji.measureBlockVisualLines(p).lines;
        const actual = alignment.liveEdges(p, lines);
        const rows = lines.map((row, i) => ({
          text: row.text, edge: row.renderedResidual, gap: row.gapPmPx, body: actual[i].gap,
        }));
        return { rows, decisions };
      };
      const defaults = render();
      const chosen = render(decide);
      const natural = render(() => 'none');
      Katsuji.resetHangAdjustments(host);
      return { defaults, chosen, natural };
    }, snapToEm);
    expect(output.chosen.decisions.some(value => value !== 'none')).toBe(true);
    expect(output.chosen.decisions.length).toBe(output.chosen.rows.length - 1);
    expect(output.chosen.rows.map(row => row.text)).toEqual(output.defaults.rows.map(row => row.text));
    for (const [i, decision] of output.chosen.decisions.entries()) {
      if (decision === 'none') continue;
      for (const row of [output.defaults.rows[i], output.chosen.rows[i]]) {
        requireEdge(row.edge, row.text);
        requireEdge(row.body, row.text);
      }
    }
    expect(output.natural.rows.length).toBeGreaterThan(1);
    expect(output.natural.rows.every(row => row.gap === 0)).toBe(true);
  }
});

test('缩进的下一行、保留换行和空原子盒不串用相邻行的末边', async ({ page }) => {
  await open(page, '');
  const errors = await page.evaluate(() => {
    const host = document.querySelector('#host');
    const errors = [];
    const clean = text => text.replace(/\s/gu, '');
    for (const mode of ['horizontal-tb', 'vertical-rl', 'vertical-lr', 'sideways-rl', 'sideways-lr']) {
      host.style.cssText = 'width:auto;writing-mode:' + mode + ';font:20px/36px sans-serif';
      for (const [width, style, html, expected] of [
        [25, 'text-align-last:right', '甲乙', ['甲', '乙']],
        [25, '', '甲<span style="padding-inline-start:3px">乙</span>丙丁', ['甲', '乙', '丙', '丁']],
        [100, 'white-space:pre-wrap', '甲\n 乙丙丁', ['甲', '乙丙丁']],
        [100, 'line-height:5px', '甲<br>乙丙丁', ['甲', '乙丙丁']],
        [100, '', '甲<br><span style="vertical-align:40px">乙</span>丙丁', ['甲', '乙丙丁']],
        [68, '', '甲乙<br><span style="display:inline-block;width:60px;height:60px"></span>丙丁戊己庚辛', ['甲乙', '丙丁戊', '己庚辛']],
      ]) {
        host.innerHTML = '<p style="inline-size:' + width + 'px;' + style + '">' + html + '</p>';
        const p = host.firstElementChild;
        Katsuji.apply(host);
        Katsuji.applyHangAvoidance(host, { lineBreakStrategy: 'optimal', hanFallback: false, snapToEm: false });
        const plan = Katsuji.measurePlannedLines(p).filter(row => clean(row.text));
        const rows = Katsuji.measureBlockVisualLines(p).lines;
        const key = [mode, html].join(' ');
        if (plan.length !== expected.length || rows.length !== expected.length ||
            expected.some((text, i) => clean(plan[i].text) !== text || clean(rows[i].text) !== text)) {
          errors.push({ key, expected, planned: plan.map(row => row.text), actual: rows.map(row => row.text) });
        } else {
          for (const [i, row] of rows.entries()) {
            if (['hard', 'end'].includes(plan[i].breakType)) {
              if (row.renderedResidual !== null || row.endRect !== null) errors.push({ key, i, edge: row.renderedResidual });
            } else {
              alignment.requireEdge(row.renderedResidual, key + ' ' + i, plan[i].residual);
            }
          }
        }
        Katsuji.resetHangAdjustments(host);
      }
    }
    return errors;
  });
  expect(errors).toEqual([]);
});

test('上下标和独立盒内换行不切断外层正文，意外换行仍按实测报告', async ({ page }) => {
  await open(page, '');
  const errors = await page.evaluate(() => {
    const host = document.querySelector('#host');
    const errors = [];
    for (const mode of ['horizontal-tb', 'vertical-rl', 'vertical-lr', 'sideways-rl', 'sideways-lr']) {
      host.style.cssText = 'width:auto;writing-mode:' + mode + ';font:20px/36px sans-serif';
      for (const lineBreakStrategy of ['auto', 'optimal']) {
        host.innerHTML = '<p style="inline-size:350px">甲<sup>注</sup><sub>脚</sub>乙' +
          '<span style="display:inline-block">丙<br>丁</span>戊己</p>';
        const p = host.firstElementChild;
        Katsuji.apply(host);
        Katsuji.applyHangAvoidance(host, { lineBreakStrategy, hanFallback: false });
        const inspect = expected => {
          const rows = Katsuji.measureBlockVisualLines(p).lines;
          if (rows.length !== expected.length || rows.some((row, i) => row.text !== expected[i] || row.renderedResidual !== null)) {
            errors.push({ mode, lineBreakStrategy, expected, actual: rows.map(row => [row.text, row.renderedResidual]) });
          }
        };
        inspect(['甲注脚乙丙丁戊己']);
        p.querySelector('sub').after(document.createElement('br'));
        inspect(['甲注脚', '乙丙丁戊己']);
        Katsuji.resetHangAdjustments(host);
      }
    }
    return errors;
  });
  expect(errors).toEqual([]);
});

test('浏览器意外折行后，带行首留白的第二行仍应计入实测', async ({ page }) => {
  await open(page, '<p style="font:20px/36px sans-serif">甲<span style="padding-inline-start:3px">乙</span></p>', 100);
  const result = await page.evaluate(() => {
    const p = document.querySelector('#host p');
    Katsuji.applyHangAvoidance(p, { lineBreakStrategy: 'optimal', hanFallback: false });
    const span = p.querySelector('span');
    p.style.inlineSize = '25px';
    for (const node of [p, span]) node.style.setProperty('text-wrap-mode', 'wrap', 'important');
    const range = new Range();
    range.selectNodeContents(p.firstChild);
    const first = range.getBoundingClientRect();
    range.selectNodeContents(span);
    const second = range.getBoundingClientRect();
    return { advance: second.left - first.left, cross: second.top - first.top,
      plan: Katsuji.measurePlannedLines(p).map(l => l.text),
      actual: Katsuji.measureBlockVisualLines(p).lines.map(l => l.text) };
  });
  expect(result.plan).toEqual(['甲乙']);
  expect(result.advance).toBeGreaterThan(0);
  expect(result.cross).toBeGreaterThan(20);
  expect(result.actual).toEqual(['甲', '乙']);
});

test('原生字宽证明整段能齐边时，前一行换断点也必须把后面的缺口消掉', async ({ page }) => {
  await openHost(page);
  const counts = await page.evaluate(() => {
    const host = document.querySelector('#host');
    const runs = [
      ['甲', '乙', 'AV', 'To', '活', '字', 'front', 'end', '丙', 'optical', '排', '版', 'office', 'flow', '丁'],
      'A short line of type with longer words needs careful spacing between letters'.split(' '),
      'Good type is easy to read but also needs a balanced line'.split(' '),
    ];
    const modes = ['horizontal-tb', 'vertical-rl', 'vertical-lr', 'sideways-rl', 'sideways-lr'];
    const counts = [];
    const han = word => /\p{Script=Han}/u.test(word);
    for (const mode of modes) {
      const p = document.createElement('p');
      p.style.cssText = 'font:18px/32px Georgia,serif;text-autospace:no-autospace;font-kerning:normal';
      p.style.writingMode = mode;
      host.replaceChildren(p);
      const em = parseFloat(getComputedStyle(p).fontSize);
      const space = alignment.plainAdvance(p, 'a a') - 2 * alignment.plainAdvance(p, 'a');
      if (!(space > 0)) throw Error('缺少自然词距');
      for (const words of runs) {
        const widths = words.map(word => alignment.plainAdvance(p, word));
        const n = words.length;
        const gaps = words.map((word, i) => !i ? 0 : han(word) !== han(words[i - 1]) ? em / 6 : han(word) ? 0 : space);
        const text = words.map((word, i) => (i && !han(word) && !han(words[i - 1]) ? ' ' : '') + word).join('');
        // Find a witness using only uncompressed words and ordinary spacing.
        // Do not query the planner's candidates, measurements or costs.
        const rows = words.map((_, i) => {
          const out = [];
          let rigid = 0, flexible = 0;
          for (let j = i; j < n; j++) {
            rigid += widths[j];
            if (j > i) flexible += gaps[j];
            out.push({ end: j + 1, natural: rigid + flexible, max: rigid + flexible * 4, limit: rigid + flexible * 6 });
          }
          return out;
        });
        const cases = [];
        for (let width = 96; width <= 255; width++) {
          const path = Array(n + 1);
          path[n] = [];
          for (let i = n - 1; i >= 0; i--) {
            const edge = rows[i].find(r => path[r.end] && r.natural + 0.25 < width &&
              (r.end === n || r.max > width + 0.25));
            if (edge) path[i] = [edge.end, ...path[edge.end]];
          }
          if (!path[0] || path[0].length < 3) continue;
          // Take a control case whose greedy layout leaves a hole even
          // with the maximum space allowance. Use actual font metrics.
          for (let i = 0; i < n;) {
            const greedy = rows[i].findLast(r => r.natural <= width);
            if (!greedy) break;
            if (greedy.end < n && greedy.limit < width - 1) {
              cases.push({ width, path: path[0] });
              break;
            }
            i = greedy.end;
          }
        }
        let control = 0;
        for (const { width, path } of cases.slice(0, 3)) {
          p.style.inlineSize = width + 'px';
          p.textContent = text;
          Katsuji.apply(host);
          for (const strategy of ['local', 'optimal']) {
            const options = { lineBreakStrategy: strategy, hangingPunctuation: false, snapToEm: false,
              hyphenate: false, hanFallback: false };
            if (strategy === 'local') options.hang = { strategyDecider: () => 'push' };
            Katsuji.applyHangAvoidance(host, options);
            const key = [mode, text.slice(0, 8), strategy, width, path].join(' ');
            const plan = Katsuji.measurePlannedLines(p);
            const rows = alignment.plannedEdges(p, plan, { label: key, flush: strategy === 'optimal' });
            if (strategy === 'local' && rows.some(r => r.actual > 1)) control++;
            if (plan.some(line => line.breakType === 'emergency')) throw Error(key + ' 不必拆词');
            alignment.requireEdge(alignment.rails(p).width, key + ' 实际栏宽', width);
            Katsuji.resetHangAdjustments(host);
          }
        }
        counts.push({ mode, text, samples: Math.min(3, cases.length), control });
      }
    }
    return counts;
  });
  expect(counts).toHaveLength(15);
  for (const { mode, text, samples, control } of counts) {
    expect(samples, mode + ' ' + text).toBeGreaterThan(0);
    expect(control, mode + ' ' + text).toBeGreaterThan(0);
  }
});
