import { expect, test } from '@playwright/test';
import { openExactHost, openHost } from '../support/host.js';

test.use({ deviceScaleFactor: 2, viewport: { width: 360, height: 360 } });

// Colour a row or column. The glyphs of the two opening brackets
// extend outside their reduced boxes, so comparing box edges is insufficient.
function bracketInk({ pixels, width, scale }, { left, right, top, bottom, count = 6, horizontal = false, native }) {
  const x0 = horizontal ? 0 : Math.ceil(left * scale);
  const x1 = horizontal ? width : right * scale;
  const y0 = horizontal ? Math.ceil(top * scale) : 0;
  const y1 = horizontal ? bottom * scale : pixels.length / (width * 4);
  const boxes = Array.from({ length: count }, () => [Infinity, -Infinity]);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * width + x) * 4;
      const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
      const low = Math.min(r, g, b), high = Math.max(r, g, b);
      if (high - low < 48) continue;
      const mid = (high + low) / 2;
      const colour = Number(r > mid) + 2 * Number(g > mid) + 4 * Number(b > mid);
      const bounds = boxes[colour - 1];
      const position = (horizontal ? x : y) / scale;
      bounds[0] = Math.min(bounds[0], position);
      bounds[1] = Math.max(bounds[1], position);
    }
  }
  if (boxes.flat().some(v => !Number.isFinite(v))) throw Error('缺少括号、底字或标点的墨迹');
  return native ? [boxes, bracketInk({ pixels, width, scale }, native)] : boxes;
}

test('横排置中问号可以用自己的半格，叹号和开引号不能二次收窄或压住邻字', async ({ page }) => {
  await openExactHost(page);
  const row = await page.evaluate(async () => {
    document.documentElement.lang = 'zh-Hant-TW';
    const host = document.querySelector('#host');
    host.style.width = 'auto';
    const p = document.createElement('p');
    p.style.cssText = 'margin:0;font:32px/48px "PingFang TC","Noto Serif CJK TC",serif';
    const text = '空？！「山';
    const colors = ['#d00', '#090', '#990', '#00d', '#909'];
    for (const ch of text) {
      const span = document.createElement('span');
      span.textContent = ch;
      span.style.color = colors[p.childElementCount];
      p.append(span);
    }
    p.append('河日月');
    host.replaceChildren(p);
    await document.fonts.ready;
    const widths = Array.from(text, ch => alignment.plainAdvance(p, ch));
    const width = widths.reduce((sum, w, i) => sum + (i === 1 || i === 3 ? w / 2 : w), 0);
    p.style.inlineSize = width + 0.125 + 'px';
    Katsuji.setPunctConfig({ punctAlign: 'center' });
    Katsuji.apply(host);
    Katsuji.applyHangAvoidance(host, { lineBreakStrategy: 'optimal', hanFallback: false });
    const lines = Katsuji.measurePlannedLines(p);
    if (lines[0]?.text !== text) throw Error('问号的侧空被丢弃 ' + lines.map(l => l.text));
    alignment.plannedEdges(p, lines, { flush: true, tightContents: true });
    const cells = [...p.querySelectorAll('[data-ts-plan-punct]')].map(el => el.getBoundingClientRect());
    if (cells.length !== 3) throw Error('标点盒数量不符');
    alignment.requireEdge(cells[1].width, '叹号原宽', widths[2]);
    alignment.requireEdge(cells[2].width, '开引号半宽', widths[3] / 2);
    alignment.requireEdge(cells[0].width, '问号只收余量', widths[1] / 2 + 0.125);
    return { top: cells[0].top, bottom: cells[0].bottom, count: text.length, horizontal: true };
  });
  const ink = await readPixels(page, bracketInk, row);
  for (let i = 1; i < ink.length; i++) {
    expect(ink[i][0], '墨迹相交 ' + JSON.stringify(ink)).toBeGreaterThan(ink[i - 1][1]);
  }
});

test('连续开括号之前的竖排叹号与开引号要有分开的墨迹', async ({ page }) => {
  await openHost(page);
  for (const mode of ['vertical-rl', 'vertical-lr']) for (const em of [6, 7]) {
    const sameColumn = await page.evaluate(async ({ mode, em }) => {
      const host = document.querySelector('#host');
      host.style.cssText = 'width:auto;writing-mode:' + mode + ';font:32px/48px "PingFang SC",sans-serif';
      const p = document.createElement('p');
      p.style.cssText = 'margin:0;box-sizing:border-box;inline-size:' + ((em + 1) * 32 + 3.25) + 'px';
      p.innerHTML = '空？<span style="color:#d00">！</span><span style="color:#090">「</span>『海』」：山；川。';
      host.replaceChildren(p);
      await document.fonts.ready;
      Katsuji.setPunctConfig({ punctAlign: 'center', rotateColon: true });
      Katsuji.apply(host);
      Katsuji.applyHangAvoidance(host, {
        hangingPunctuation: { hangRight: 'stops', hangLeftIndent: true }, hanFallback: false,
      });
      return Katsuji.measureBlockVisualLines(p).lines.some(row => row.text.includes('！「'));
    }, { mode, em });
    if (em === 7) expect(sameColumn, mode + ' 七格要覆盖同行').toBe(true);
    const bounds = await readPixels(page, ({ pixels, width, scale }, sameColumn) => {
      const bounds = [[Infinity, -Infinity], [Infinity, -Infinity]];
      for (let i = 0; i < pixels.length; i += 4) {
        const diff = pixels[i] - pixels[i + 1];
        if (Math.abs(diff) < 48) continue;
        const b = bounds[Number(diff < 0)];
        const pos = (sameColumn ? Math.floor(i / 4 / width) : i / 4 % width) / scale;
        b[0] = Math.min(b[0], pos);
        b[1] = Math.max(b[1], pos);
      }
      return bounds;
    }, sameColumn);
    expect(bounds.flat().every(Number.isFinite), mode + ' 两个字都要画出来').toBe(true);
    if (!sameColumn && mode === 'vertical-rl') bounds.reverse();
    expect(bounds[1][0], mode + ' ' + em + 'em ' + JSON.stringify(bounds)).toBeGreaterThan(bounds[0][1]);
  }
});

test('竖排首尾括号挂出后，墨迹与相邻汉字分开，正文仍密排', async ({ page }) => {
  await openExactHost(page);
  for (const mode of ['vertical-rl', 'vertical-lr']) for (const width of [64, 80, 96]) {
    const column = await page.evaluate(async ({ mode, width }) => {
      const host = document.querySelector('#host');
      const p = document.createElement('p');
      p.style.cssText = 'position:absolute;margin:0;top:64px;left:96px;writing-mode:' + mode +
        ';font:32px/48px "PingFang SC",sans-serif;inline-size:' + width + 'px;block-size:96px';
      const sample = '<span style="color:#d00">「</span><span style="color:#090">甲</span>' +
        '<span style="color:#990">乙</span><span style="color:#00d">」</span>';
      p.innerHTML = sample + '丙丁';
      host.replaceChildren(p);
      // Keep a native, unprocessed column outside the engine's root. Some
      // Firefox fonts paint above the top of their cell, even in plain text.
      // The first body cell starts after a 16px gutter and half the slack.
      const native = p.cloneNode(false);
      native.innerHTML = sample;
      native.style.cssText += ';left:248px;block-size:48px;inline-size:128px;white-space:nowrap;top:' +
        (64 + 16 + (width - 64) / 2 - 32) + 'px';
      document.querySelector('#native-column')?.remove();
      native.id = 'native-column';
      document.body.append(native);
      await document.fonts.ready;
      Katsuji.apply(host);
      Katsuji.applyHangAvoidance(host, {
        lineBreakStrategy: 'optimal', hanFallback: false, hangingPunctuation: { hangLeft: true, hangRight: 'all' },
      });
      const plan = Katsuji.measurePlannedLines(p);
      if (plan.length !== 2 || plan[0].text !== '「甲乙」') throw Error('首尾括号未保留在同一列');
      alignment.plannedEdges(p, plan, { flush: true, tightContents: true });
      const { left, right } = p.querySelector('[data-ts-plan-punct]').getBoundingClientRect();
      const control = native.getBoundingClientRect();
      return { left, right, count: 4, native: { left: control.left, right: control.right, count: 4 } };
    }, { mode, width });
    const [ink, control] = await readPixels(page, bracketInk, column);
    const label = mode + ' ' + width + 'px ' + JSON.stringify(ink);
    for (let i = 1; i < ink.length; i++) expect(ink[i][0], label).toBeGreaterThan(ink[i - 1][1]);
    expect(ink, label).toEqual(control);
  }
});

test('竖排双层括号压入四格时逐字核对墨迹，不能压住底字或越过正文框', async ({ page }) => {
  await openExactHost(page);
  for (const mode of ['vertical-rl', 'vertical-lr']) {
    const column = await page.evaluate(async mode => {
      const host = document.querySelector('#host');
      const p = document.createElement('p');
      p.style.cssText = 'position:absolute;margin:0;top:64px;left:96px;writing-mode:' + mode +
        ';font:32px/48px "PingFang SC",sans-serif;inline-size:128px;block-size:96px';
      p.textContent = '「『海』」：山';
      host.replaceChildren(p);
      await document.fonts.ready;
      Katsuji.setPunctConfig({ punctAlign: 'center', rotateColon: true });
      Katsuji.apply(host);
      Katsuji.applyHangAvoidance(host, {
        lineBreakStrategy: 'optimal', hangingPunctuation: false, hanFallback: false,
      });
      const plan = Katsuji.measurePlannedLines(p);
      if (plan.length !== 2 || plan[0].text !== '「『海』」：') throw Error('未按整组压入');
      alignment.plannedEdges(p, plan, { flush: true, tightContents: true });
      p.style.color = '#990';
      const marks = p.querySelectorAll('[data-ts-plan-punct]');
      if (marks.length !== 5) throw Error('标点数不符');
      marks.forEach((el, i) => el.firstElementChild.style.setProperty('color',
        ['#d00', '#090', '#00d', '#909', '#099'][i], 'important'));
      const { left, right } = marks[0].getBoundingClientRect();
      const { top, bottom } = p.getBoundingClientRect();
      return { left, right, top, bottom };
    }, mode);
    const ink = await readPixels(page, bracketInk, column);
    expect(ink[0][0], mode + ' 起边').toBeGreaterThanOrEqual(column.top);
    expect(ink.at(-1)[1], mode + ' 末边').toBeLessThan(column.bottom);
    for (let i = 1; i < ink.length; i++) {
      expect(ink[i][0], mode + ' 相邻墨迹 ' + JSON.stringify(ink)).toBeGreaterThan(ink[i - 1][1]);
    }
  }
});

test('竖排括号内有断点时，压入不能让相邻墨迹相撞或挤走悬挂的句号', async ({ page }) => {
  await openExactHost(page);
  const cases = [['「天地玄」', 'corner'], ['（春夏秋）', 'corner'],
    ['「天、地」。', 'corner'], ['「天、地」。', 'center']];
  for (const mode of ['vertical-rl', 'vertical-lr']) for (const [text, punctAlign] of cases) {
    const column = await page.evaluate(async ({ mode, text, punctAlign }) => {
      const host = document.querySelector('#host');
      const p = document.createElement('p');
      const centered = punctAlign === 'center';
      document.documentElement.lang = centered ? 'zh-Hant-TW' : 'zh-Hans';
      const fonts = centered ? '"PingFang TC","Noto Serif CJK TC"' : '"PingFang SC","Noto Serif CJK SC"';
      p.style.cssText = 'position:absolute;margin:0;top:64px;left:96px;writing-mode:' + mode +
        ';font:32px/48px ' + fonts + ',serif;inline-size:128px;block-size:96px;box-sizing:content-box';
      const colors = ['#d00', '#090', '#990', '#00d', '#909', '#099'];
      for (const ch of text) {
        const span = document.createElement('span');
        span.textContent = ch;
        span.style.color = colors[p.childElementCount];
        p.append(span);
      }
      p.append('山河');
      host.replaceChildren(p);
      await document.fonts.ready;
      Katsuji.setPunctConfig({ punctAlign });
      Katsuji.apply(host);
      Katsuji.applyHangAvoidance(host, {
        lineBreakStrategy: 'optimal', hangingPunctuation: text.endsWith('。'), hanFallback: false,
      });
      const lines = Katsuji.measurePlannedLines(p);
      if (lines.length !== 2 || lines[0].text !== text) throw Error('错误断行 ' + lines.map(l => l.text));
      alignment.plannedEdges(p, lines, { flush: true, tightContents: true });
      const { left, right } = p.querySelector('[data-ts-plan-punct]').getBoundingClientRect();
      const { top, bottom } = p.getBoundingClientRect();
      const css = getComputedStyle(p);
      return { left, right, top: top + parseFloat(css.paddingTop), bottom: bottom - parseFloat(css.paddingBottom),
        count: text.length };
    }, { mode, text, punctAlign });
    const ink = await readPixels(page, bracketInk, column);
    const key = mode + ' ' + punctAlign + ' ' + text + ' ' + JSON.stringify(ink);
    for (let i = 1; i < ink.length; i++) expect(ink[i][0], key).toBeGreaterThan(ink[i - 1][1]);
    expect(ink[0][0], key).toBeGreaterThanOrEqual(column.top);
    if (text.endsWith('。')) expect(ink.pop()[0], key).toBeGreaterThanOrEqual(column.bottom);
    expect(ink.at(-1)[1], key).toBeLessThan(column.bottom);
  }
});

test('竖排不悬挂时，行尾偏角和置中句读压到半格仍留在栏内', async ({ page }) => {
  await openExactHost(page);
  for (const mode of ['vertical-rl', 'vertical-lr']) for (const punctAlign of ['corner', 'center']) {
    const columns = await page.evaluate(async ({ mode, punctAlign }) => {
      const host = document.querySelector('#host');
      const centered = punctAlign === 'center';
      document.documentElement.lang = centered ? 'zh-Hant-TW' : 'zh-Hans';
      const fonts = centered ? '"PingFang TC","Noto Serif CJK TC"' : '"PingFang SC","Noto Serif CJK SC"';
      Katsuji.setPunctConfig({ punctAlign });
      const stops = ['。', '，', '、'];
      const paragraphs = stops.map((ch, i) => {
        const p = document.createElement('p');
        p.style.cssText = 'position:absolute;margin:0;top:64px;left:' + (8 + i * 112) + 'px;writing-mode:' + mode +
          ';font:32px/48px ' + fonts + ',serif;inline-size:112px;block-size:96px';
        p.innerHTML = '<span style="color:#d00">天</span><span style="color:#090">地</span>' +
          '<span style="color:#990">玄</span><span style="color:#00d">' + ch + '</span>宇宙';
        return p;
      });
      host.replaceChildren(...paragraphs);
      await document.fonts.ready;
      Katsuji.apply(host);
      Katsuji.applyHangAvoidance(host, {
        lineBreakStrategy: 'optimal', hangingPunctuation: false, hanFallback: false,
      });
      return paragraphs.map((p, i) => {
        const plan = Katsuji.measurePlannedLines(p);
        if (plan[0].text !== '天地玄' + stops[i]) throw Error('未收回行尾句读 ' + plan.map(l => l.text));
        alignment.plannedEdges(p, plan, { flush: true, tightContents: true });
        const { left, right, height } = p.querySelector('[data-ts-plan-punct]').getBoundingClientRect();
        alignment.requireEdge(height, '行末半格', 16);
        const { top, bottom } = p.getBoundingClientRect();
        return { left, right, top, bottom, count: 4 };
      });
    }, { mode, punctAlign });
    for (const [i, column] of columns.entries()) {
      const ink = await readPixels(page, bracketInk, column);
      const key = [mode, punctAlign, '。，、'[i], JSON.stringify(ink)].join(' ');
      expect(ink[3][0], key).toBeGreaterThan(ink[2][1]);
      expect(ink[3][1], key).toBeLessThan(column.bottom);
    }
  }
});

function compareDigits({ pixels, width, scale }) {
  const ink = [0, 0, 0, 0];
  const changed = [false, false];
  const distance = 160 * scale * 4;
  for (let y = 0; y < 208 * scale; y++) {
    const group = y < 104 * scale ? 0 : 1;
    for (let x = 0; x < 128 * scale; x++) {
      const i = (y * width + x) * 4;
      for (const j of [i, i + distance]) {
        if (pixels[j] - pixels[j + 1] > 32) ink[group + (j === i ? 0 : 2)]++;
      }
      for (let c = 0; c < 4; c++) {
        if (pixels[i + c] !== pixels[i + distance + c]) changed[group] = true;
      }
    }
  }
  if (ink.some(count => !count)) throw Error('两列的首尾数字都须有可见墨迹');
  return changed;
}

for (const mode of ['vertical-rl', 'vertical-lr']) {
  test('首尾纵中横与原文逐像素相同，少画一位就能检出 · ' + mode, async ({ page }) => {
    for (const lineBreakStrategy of ['auto', 'optimal']) {
      await openExactHost(page);
      await page.evaluate(({ mode, lineBreakStrategy }) => {
        const p = document.createElement('p');
        p.style.cssText = 'position:absolute;margin:0;top:24px;left:40px;writing-mode:' + mode +
          ';font:32px/48px "PingFang SC",sans-serif;inline-size:160px;block-size:48px;text-indent:0';
        const tcy = digits => '<span style="text-combine-upright:all;color:#d00">' + digits + '</span>';
        p.innerHTML = tcy('12') + '月刊第' + tcy('2026');
        const host = document.querySelector('#host');
        host.replaceChildren(p);
        const ref = p.cloneNode(true);
        ref.id = 'unprocessed';
        ref.style.left = '200px';
        host.after(ref);
        Katsuji.apply(host);
        Katsuji.applyHangAvoidance(host, { lineBreakStrategy, hangingPunctuation: false, hanFallback: false });
        const rows = alignment.physicalRows(p, Katsuji.measureBlockVisualLines(p).lines);
        if (rows.length !== 1 || rows[0].text !== '12月刊第2026') throw Error('首尾数字丢失或被拆行');
        const [row] = rows;
        alignment.requireEdge(row.start, '首组数字上沿');
        alignment.requireEdge(row.gap, '末组数字下沿');
        const rail = alignment.rails(p);
        for (const cell of [row.first, row.last]) alignment.requireEdge(rail.size(cell.box), '纵中横占宽', 32);
      }, { mode, lineBreakStrategy });
      expect(await readPixels(page, compareDigits), lineBreakStrategy + ' 原文与排后像素').toEqual([false, false]);
      for (const index of [0, 1]) {
        await page.evaluate(index => {
          const cells = document.querySelectorAll('#unprocessed span');
          cells[0].textContent = index === 0 ? '1' : '12';
          cells[1].textContent = index === 1 ? '202' : '2026';
        }, index);
        expect(await readPixels(page, compareDigits), '漏画第 ' + (index + 1) + ' 组最后一位')
          .toEqual([index === 0, index === 1]);
      }
    }
  });
}

async function paint({ mode, lineBreakStrategy, punctAlign, grid = false }) {
  const host = document.querySelector('#host');
  const vertical = mode !== 'horizontal-tb';
  // WebKit uses the document language to select localized punctuation,
  // even for an explicitly named Chinese font.
  const centered = punctAlign === 'center';
  document.documentElement.lang = centered ? 'zh-Hant-TW' : 'zh-Hans';
  const fonts = grid ? '"Songti SC","Noto Serif CJK SC"' :
    centered ? '"PingFang TC","Noto Serif CJK TC"' : '"PingFang SC","Noto Serif CJK SC"';
  const style = 'position:absolute;writing-mode:' + mode + ';text-orientation:upright;' +
    'font:32px/1.5 ' + fonts + ',serif;text-indent:0;margin:0;';
  const p = document.createElement('p');
  host.replaceChildren(p);
  p.style.cssText = style + 'left:24px;top:24px;white-space:nowrap;box-sizing:border-box';
  p.innerHTML = '<span id="first-body" style="color:green">江</span>边，喜鹊打' +
    '<span id="last-body" style="color:blue">架</span>。';
  const body = p.querySelector('#last-body');
  const range = new Range();
  range.setStart(p, 0);
  range.setEndAfter(body);
  const original = range.cloneContents();
  for (const el of original.querySelectorAll('[id]')) el.removeAttribute('id');
  const size = vertical ? 'height' : 'width';
  p.style.inlineSize = grid ? '251px' : range.getBoundingClientRect()[size] + 32 + 'px';
  p.style.removeProperty('white-space');
  Katsuji.setPunctConfig({ punctAlign });
  Katsuji.apply(host);
  Katsuji.applyHangAvoidance(host, { lineBreakStrategy, hangingPunctuation: { hangRight: 'stops' }, hanFallback: false });
  if (lineBreakStrategy === 'optimal') {
    alignment.plannedEdges(p, Katsuji.measurePlannedLines(p), { flush: true });
  } else {
    const [row] = alignment.liveEdges(p);
    alignment.requireEdge(row.start, '首字');
    alignment.requireEdge(row.gap, '末字');
    alignment.requireEdge(row.edge, '句号');
  }

  const stop = Katsuji.flattenParagraph(p).find(item => item.ch === '。').node.parentElement;
  stop.style.setProperty('color', 'red', 'important');
  stop.id = 'real-stop';
  const reverse = mode === 'sideways-lr';
  const box = p.getBoundingClientRect();
  const css = getComputedStyle(p);
  const origin = reverse ? 'bottom' : vertical ? 'top' : 'left';
  const start = (reverse ? innerHeight - box.bottom : box[origin]) + parseFloat(css.paddingInlineStart);
  const end = (reverse ? innerHeight - box.top : vertical ? box.bottom : box.right) - parseFloat(css.paddingInlineEnd);
  if (grid) {
    const outerStart = reverse ? innerHeight - 24 - 251 : 24;
    alignment.requireEdge(box[size], '外框', 251);
    alignment.requireEdge(start, '正文首字起边', outerStart + 11);
    alignment.requireEdge(end, '正文末字末边', outerStart + 11 + 224);
  }
  // Keep the entire, unprocessed body. Chromium can rasterize a single
  // rotated glyph differently from the same glyph inside a text run,
  // even with identical DOM coordinates. Anchor the run at the start
  // and independently check that its natural advance reaches the rail.
  const reference = document.createElement('span');
  const cross = (vertical ? 'left' : 'top') + ':184px;white-space:nowrap;';
  reference.style.cssText = style + cross;
  reference.append(original);
  document.body.appendChild(reference);
  reference.style[origin] = start + 'px';
  alignment.requireEdge(reference.getBoundingClientRect()[size], '未排版的正文宽度', end - start);

  // Center the stop over its half-width gutter. A sideways font may
  // advance by more than 1em. Explicit breaks use the measured advance.
  const dot = document.createElement('span');
  dot.style.cssText = style + cross + 'color:red';
  dot.textContent = '。';
  document.body.appendChild(dot);
  const full = lineBreakStrategy === 'optimal' ? dot.getBoundingClientRect()[size] : parseFloat(css.fontSize);
  dot.style[origin] = (centered ? end - full / 4 : end) + 'px';
  return (reverse ? end - innerHeight : end) * devicePixelRatio;
}

async function readPixels(page, check, mode) {
  const shot = await page.screenshot({ scale: 'device' });
  const bitmap = await page.evaluateHandle(async encoded => {
    const img = new Image();
    img.src = 'data:image/png;base64,' + encoded;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const pixels = ctx.getImageData(0, 0, img.width, img.height).data;
    const scale = img.width / innerWidth;
    if (scale !== 2) throw Error('需要两倍分辨率的截图');
    return { pixels, width: img.width, scale };
  }, shot.toString('base64'));
  try {
    return await bitmap.evaluate(check, mode);
  } finally {
    await bitmap.dispose();
  }
}

async function readInk(page, mode, compare = true) {
  const { bounds, differences } = await readPixels(page, ({ pixels, width, scale }, mode) => {
    const bounds = Array.from({ length: 6 }, () => [Infinity, -Infinity, Infinity, -Infinity]);
    const differences = { stop: 0, last: 0, first: 0 };
    const distance = 160 * scale * 4 * (mode === 'horizontal-tb' ? width : 1);
    for (let i = 0; i < pixels.length; i += 4) {
      const red = pixels[i], green = pixels[i + 1], blue = pixels[i + 2];
      if (Math.max(red, green, blue) - Math.min(red, green, blue) < 32) continue;
      const color = green > red && green > blue ? 4 : red > blue ? 0 : 2;
      const x = i / 4 % width;
      const y = Math.floor(i / 4 / width);
      const pos = mode === 'horizontal-tb' ? x : mode === 'sideways-lr' ? -y : y;
      const side = mode === 'horizontal-tb' ? y : x;
      const ref = side >= 140 * scale;
      // Look in both directions to catch missing as well as extra ink.
      const other = i + (ref ? -distance : distance);
      if (red !== pixels[other] || green !== pixels[other + 1] || blue !== pixels[other + 2]) {
        differences[color === 0 ? 'stop' : color === 2 ? 'last' : 'first']++;
      }
      const box = bounds[color + Number(ref)];
      const offset = side - (ref ? 160 * scale : 0);
      box[0] = Math.min(box[0], pos);
      box[1] = Math.max(box[1], pos);
      box[2] = Math.min(box[2], offset);
      box[3] = Math.max(box[3], offset);
    }
    return { bounds, differences };
  }, mode);
  expect(bounds.flat().every(Number.isFinite), '两组字和句号都要有可见墨迹').toBe(true);
  if (compare) expect(differences, '墨迹及抗锯齿像素').toEqual({ stop: 0, last: 0, first: 0 });
  return bounds;
}

for (const mode of ['horizontal-tb', 'vertical-rl', 'vertical-lr', 'sideways-rl', 'sideways-lr']) {
  test('整格版心按独立字样核对「架。」的实际墨迹 · ' + mode, async ({ page }) => {
    for (const lineBreakStrategy of ['auto', 'optimal']) {
      await openHost(page);
      const edge = await page.evaluate(paint, { mode, lineBreakStrategy, punctAlign: 'corner', grid: true });
      const [stop, , body] = await readInk(page, mode);
      expect(stop[0], '句号应在正文框外').toBeGreaterThanOrEqual(Math.floor(edge));
      expect(stop[0], '末字与句号不能相交').toBeGreaterThan(body[1]);
    }
  });
  for (const punctAlign of ['corner', 'center']) test('截图逐像素核对首字、末字和句号 · ' + mode + ' · ' + punctAlign, async ({ page }) => {
    for (const lineBreakStrategy of ['auto', 'optimal']) {
      await openExactHost(page);
      const edge = await page.evaluate(paint, { mode, lineBreakStrategy, punctAlign });
      const [stop, expectedStop, body, expectedBody, first, expectedFirst] = await readInk(page, mode);
      expect(stop[0], '句号墨迹应在正文边外').toBeGreaterThanOrEqual(Math.floor(edge));
      expect(stop[0], '句号不能压到正文').toBeGreaterThan(body[1]);
      expect(first, lineBreakStrategy + ' 江').toEqual(expectedFirst);
      expect(stop, lineBreakStrategy + ' 句号').toEqual(expectedStop);
      expect(body, lineBreakStrategy + ' 架').toEqual(expectedBody);

      // Positioning an inline can start a new raster run. Take the
      // baseline for the deliberate shift with positioning already on.
      await page.evaluate(() => {
        const marker = document.querySelector('#real-stop');
        if (marker.hasAttribute('data-ts-hang-end')) {
          // Corner punctuation has no inner element until this negative control.
          const glyph = document.createElement('span');
          glyph.append(marker.firstChild);
          marker.append(glyph);
          glyph.id = marker.id;
          marker.removeAttribute('id');
        }
        for (const el of document.querySelectorAll('#first-body,#last-body,#real-stop')) {
          el.style.setProperty('position', 'relative', 'important');
          el.style.setProperty('inset-inline-start', '0px', 'important');
        }
      });
      const base = await readInk(page, mode, false);
      await page.evaluate(() => {
        const stop = document.querySelector('#real-stop');
        const marker = stop.parentElement;
        const before = marker.getBoundingClientRect();
        for (const [el, shift] of [[stop, '1px'], [document.querySelector('#last-body'), '-1px'],
          [document.querySelector('#first-body'), '1px']]) {
          el.style.setProperty('inset-inline-start', shift, 'important');
        }
        const after = marker.getBoundingClientRect();
        alignment.requireEdge(after.x, '标点外框横坐标', before.x);
        alignment.requireEdge(after.y, '标点外框纵坐标', before.y);
      });
      const moved = await readInk(page, mode, false);
      for (const [index, delta, glyph] of [[0, 2, '句号'], [2, -2, '末字'], [4, 2, '首字']]) {
        const [start, end, left, right] = base[index];
        expect(moved[index], lineBreakStrategy + ' 移动' + glyph).toEqual([start + delta, end + delta, left, right]);
        expect(moved[index + 1]).toEqual(base[index + 1]);
        expect(moved[index]).not.toEqual(moved[index + 1]);
      }
    }
  });
}

function rubyInk({ pixels, width, scale }) {
  // Per column, red is the base, green the reading and blue the next glyph.
  const columns = Array.from({ length: 3 }, () => Array.from({ length: 3 }, () =>
    ({ left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity })));
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
    if (Math.max(r, g, b) - Math.min(r, g, b) < 32) continue;
    const x = (i / 4 % width) / scale;
    const y = Math.floor(i / 4 / width) / scale;
    const box = columns[Math.floor(x / 120)][r > b && r > g ? 0 : g > b ? 1 : 2];
    box.left = Math.min(box.left, x);
    box.right = Math.max(box.right, x);
    box.top = Math.min(box.top, y);
    box.bottom = Math.max(box.bottom, y);
  }
  return columns.map(([base, rt, next]) => {
    if (![base, rt, next].every(box => Object.values(box).every(Number.isFinite))) throw Error('缺少底字、注音或邻字墨迹');
    return {
      clear: base.top > next.bottom && rt.right < base.left,
      offset: Math.abs(base.top + base.bottom - rt.top - rt.bottom) / 2,
    };
  });
}

for (const bidi of [false, true]) {
  test('反向侧排的底字和注音对中且不压邻字 · ' + (bidi ? '同页有双向文字' : '单向文字'), async ({ page }) => {
    for (const lineBreakStrategy of ['auto', 'optimal']) {
      await openExactHost(page);
      const aligned = await page.evaluate(({ bidi, lineBreakStrategy }) => {
        if (bidi) {
          const aside = document.createElement('aside');
          aside.dir = 'rtl';
          aside.textContent = 'שלום';
          document.body.append(aside);
          void aside.offsetHeight;
        }
        const host = document.querySelector('#host');
        const style = document.createElement('style');
        style.textContent = '#host ruby {color:red;ruby-overhang:none} #host rt {color:green}' +
          '#host :is(ruby,rt) {ruby-align:space-around} #host p:nth-child(2) :is(ruby,rt) {ruby-align:space-between}';
        document.head.append(style);
        const content = [
          '<ruby>漢<rt>山山山山山山</rt></ruby>',
          '<ruby>漢漢漢漢<rt>山山</rt></ruby>',
          '<jukugo>' + '<ruby>漢<rt>山</rt></ruby>'.repeat(4) + '</jukugo>',
        ];
        for (const [i, ruby] of content.entries()) {
          const p = document.createElement('p');
          p.style.cssText = 'position:absolute;top:24px;left:' + (36 + i * 120) + 'px;writing-mode:sideways-lr;' +
            'font:20px/1.5 "PingFang SC",sans-serif;inline-size:' + (i === 2 ? 132 : 240) + 'px;text-indent:0';
          p.innerHTML = '序' + ruby + '<span style="color:blue">字</span>' + (i === 2 ? '以后' : '');
          host.append(p);
        }
        Katsuji.apply(host);
        const original = [...host.querySelectorAll('ruby,rt')].map(node => [node, node.getAttribute('style')]);
        window.checkRestored = () => {
          Katsuji.resetHangAdjustments(host);
          return original.every(([node, style]) => host.contains(node) && node.getAttribute('style') === style);
        };
        Katsuji.applyHangAvoidance(host, { lineBreakStrategy, hangingPunctuation: false, hanFallback: false });
        if (!host.querySelector('ruby[data-ts-jukugo-merged]')) throw Error('没有测到合成的熟语');
        return [...host.querySelectorAll('p > ruby, p > ruby > rt')].map(el => getComputedStyle(el).rubyAlign);
      }, { bidi, lineBreakStrategy });
      if (bidi) expect(aligned).toEqual(['space-around', 'space-around', 'space-between', 'space-between']);
      const columns = await readPixels(page, rubyInk);
      for (const [i, col] of columns.entries()) {
        const key = lineBreakStrategy + ' ' + ['长注音', '短注音', '熟语'][i];
        expect(col.clear, key + ' 墨迹相交').toBe(true);
        // Different glyphs have different ink bearings inside their em squares.
        expect(col.offset, key + ' 底字和注音墨迹中心').toBeLessThan(2);
      }
      await page.evaluate(() => {
        const next = document.querySelector('#host p > span');
        next.style.position = 'relative';
        next.style.top = '40px';
      });
      expect((await readPixels(page, rubyInk))[0].clear, '故意把邻字移到底字上').toBe(false);
      expect(await page.evaluate(() => window.checkRestored()), '作者原始节点和样式').toBe(true);
    }
  });
}
