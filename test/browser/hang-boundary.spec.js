import { expect, test } from '@playwright/test';
import { requireEdge } from '../support/alignment.js';
import { openExactHost } from '../support/host.js';

test('竖排行内偏角句读能收回一个实际布局刻度，不能把多个刻度拼起来', async ({ page }) => {
  await openExactHost(page);
  const failures = await page.evaluate(async () => {
    const host = document.querySelector('#host');
    const probe = document.createElement('div');
    probe.style.width = '0.02px';
    host.replaceChildren(probe);
    const step = probe.getBoundingClientRect().width;
    if (!(step > 0 && step < .02)) throw Error('测不到浏览器的布局刻度');
    const bad = [];
    Katsuji.setPunctConfig({ punctAlign: 'corner' });
    for (const mode of ['vertical-rl', 'vertical-lr']) for (const mark of '，。、') {
      const p = document.createElement('p');
      p.style.cssText = 'margin:0;writing-mode:' + mode + ';font:18px/1.5 "Songti SC",serif;inline-size:max-content';
      p.innerHTML = '甲、乙' + mark + '<span style="display:inline-block;inline-size:72px">春夏</span>秋冬';
      host.replaceChildren(p);
      await document.fonts.ready;
      const full = alignment.plainAdvance(p, '甲、乙' + mark) + 72;
      const body = '甲、乙' + mark + '春夏';
      for (const diff of [0, step, 2 * step, .125]) {
        p.style.inlineSize = full - diff + 'px';
        Katsuji.apply(host);
        const original = p.cloneNode(true);
        Katsuji.applyHangAvoidance(host, {
          lineBreakStrategy: 'optimal', hangingPunctuation: false, hanFallback: false,
        });
        const lines = Katsuji.measurePlannedLines(p);
        const actual = Katsuji.measureBlockVisualLines(p).lines;
        const rail = alignment.rails(p);
        const cells = [...p.querySelectorAll('[data-ts-plan-punct]')];
        const widths = cells.map(el => rail.size(el.getBoundingClientRect()));
        const size = alignment.plainAdvance(p, mark);
        const shouldFit = diff <= step;
        if (lines.length !== actual.length || lines[0].text !== actual[0].text ||
            (actual[0].text === body) !== shouldFit || widths.length !== 2 ||
            (shouldFit && (Math.abs(lines[0].renderedResidual) >= step / 2 ||
              Math.abs(widths[0] - size) >= step / 2 || Math.abs(widths[1] - size + diff) >= step / 2))) {
          bad.push({ mode, mark, step, diff, width: rail.width, text: actual[0].text, widths, size });
        } else if (shouldFit) {
          alignment.plannedEdges(p, lines, { flush: true, hangStops: false, tightContents: true });
        }
        Katsuji.resetHangAdjustments(host);
        if (!p.isEqualNode(original)) throw Error('修改了原文');
      }
    }
    return bad;
  });
  expect(failures).toEqual([]);
});

test('半角句读落在两个布局刻度中间时能贴边，真正短了八分之一像素要换行', async ({ page }) => {
  await openExactHost(page);
  const failures = await page.evaluate(async () => {
    const host = document.querySelector('#host');
    host.removeAttribute('id');
    const errors = [];
    for (const mode of ['horizontal-tb', 'sideways-rl', 'sideways-lr']) {
      for (const size of [18.5, 20, 21.6]) for (const mark of '，。、') {
        const p = document.createElement('p');
        p.style.cssText = 'margin:0;writing-mode:' + mode + ';font:' + size + 'px/1.5 "PingFang SC",sans-serif';
        p.textContent = '甲乙' + mark + '丙丁';
        host.replaceChildren(p);
        await document.fonts.ready;
        const half = alignment.plainAdvance(p, mark) / 2;
        const target = alignment.plainAdvance(p, '甲乙') + half;
        Katsuji.apply(host);
        for (const delta of [0, -0.125]) {
          p.style.inlineSize = target + delta + 'px';
          const saved = p.cloneNode(true);
          Katsuji.applyHangAvoidance(host, { lineBreakStrategy: 'optimal', hangingPunctuation: false, hanFallback: false });
          const lines = Katsuji.measurePlannedLines(p);
          const physical = alignment.physicalRows(p, Katsuji.measureBlockVisualLines(p).lines);
          const first = physical[0].text;
          if (lines.length !== physical.length || lines.some((line, i) => line.text !== physical[i].text) ||
              (delta === 0 ? first !== '甲乙' + mark : first !== '甲')) {
            errors.push({ mode, size, mark, target, delta, first });
          } else if (!delta) {
            alignment.plannedEdges(p, lines, { flush: true, tightContents: true, hangStops: false });
            const cell = p.querySelector('[data-ts-plan-punct]');
            alignment.requireEdge(alignment.rails(p).size(cell.getBoundingClientRect()), '半角盒', half, 0.02);
          }
          Katsuji.resetHangAdjustments(host);
          if (!p.isEqualNode(saved)) throw Error('重排改变原文');
        }
      }
    }
    return errors;
  });
  expect(failures).toEqual([]);
});

test('竖排连写只差取整时实排确认，真正少了八分之一像素就移走整组', async ({ page }) => {
  await openExactHost(page);
  const checked = await page.evaluate(async () => {
    const host = document.querySelector('#host');
    host.removeAttribute('id');
    const prefix = '空？！';
    const group = '「『海』」：';
    let count = 0;
    const errors = [];
    for (const mode of ['vertical-rl', 'vertical-lr']) for (const em of [16, 17.5, 18.5, 21.6, 20.3, 21.333]) {
      host.style.cssText = 'writing-mode:' + mode + ';font:' + em + 'px/1.5 "PingFang SC",sans-serif';
      // The rigid part is a shaped run plus two separate full cells.
      // Compare with four independent half cells on the browser's grid.
      const ruler = document.createElement('div');
      const half = '<span style="display:inline-block;inline-size:.5em"></span>';
      ruler.style.cssText = 'inline-size:max-content;white-space:nowrap';
      ruler.innerHTML = prefix + half.repeat(2) + '海' + half.repeat(2) + '：';
      host.replaceChildren(ruler);
      await document.fonts.ready;
      const natural = ruler.getBoundingClientRect().height;
      for (const delta of [0, -0.125, 'snap']) {
        const snapToEm = delta === 'snap';
        const p = document.createElement('p');
        const size = snapToEm ? em * 7 + 2 : natural + delta;
        p.style.cssText = 'margin:0;box-sizing:border-box;inline-size:' + size + 'px';
        p.textContent = prefix + group + '山；川。';
        host.replaceChildren(p);
        Katsuji.apply(host);
        const saved = p.cloneNode(true);
        Katsuji.applyHangAvoidance(host, { snapToEm, hangingPunctuation: false, hanFallback: false });
        const rows = alignment.liveEdges(p);
        const first = rows[0];
        const room = alignment.rails(p).width - natural;
        const fit = room >= -0.02;
        const expected = fit ? prefix + group : prefix;
        if (first.text !== expected || (fit && Math.abs(first.edge) > 0.009) ||
            (!fit && !rows[1]?.text.startsWith(group))) {
          errors.push({ mode, em, delta, natural, room, actual: first.text, residual: first.edge });
        }
        if (delta === -0.125 && room >= -0.1) throw Error('负对照没有缩短正文框');
        Katsuji.resetHangAdjustments(host);
        if (!p.isEqualNode(saved)) throw Error('试排后没有复位');
        count++;
      }
    }
    return { count, errors };
  });
  expect(checked.count).toBe(36);
  expect(checked.errors).toEqual([]);
});

test('竖排括号之间有合法断点时，也要比较保留整行的排法', async ({ page }) => {
  await openExactHost(page);
  const cases = await page.evaluate(async () => {
    const host = document.querySelector('#host');
    const p = document.createElement('p');
    host.replaceChildren(p);
    Katsuji.setPunctConfig({ punctAlign: 'center', rotateColon: true });
    let checked = 0;
    const ruler = document.createElement('p');
    ruler.style.cssText = 'margin:0;inline-size:max-content';
    for (const mode of ['vertical-rl', 'vertical-lr']) for (const em of [18.5, 32]) {
      host.style.cssText = 'writing-mode:' + mode + ';font:' + em + 'px/1.5 "PingFang SC",sans-serif';
      // Keep the bracket cells separate. At fractional sizes the advances
      // of three consecutive characters may differ from three single cells.
      ruler.innerHTML = '<span style="display:inline-block">「</span>天地玄<span style="display:inline-block">」</span>';
      host.append(ruler);
      await document.fonts.ready;
      const natural = ruler.getBoundingClientRect().height;
      ruler.textContent = '黃宇宙洪';
      const tail = ruler.getBoundingClientRect().height;
      ruler.remove();
      for (const [prefix, hang, cells] of [
        ['「天、地」。', true, 4],
        ['「天地玄」', false, 4],
        ['（春夏秋）', false, 4.5],
        ['「天、地」。', true, 4.75],
        ['「天地玄」', false, 5],
      ]) {
        const width = cells === 5 ? natural : em * cells;
        const key = [mode, prefix, em, cells].join(' ');
        p.style.cssText = 'margin:0;inline-size:' + width + 'px;box-sizing:content-box';
        p.textContent = prefix + '黃宇宙洪';
        await document.fonts.ready;
        const tailFits = tail <= width + 1 / 64;
        Katsuji.apply(host);
        const saved = p.cloneNode(true);
        Katsuji.applyHangAvoidance(host, {
          lineBreakStrategy: 'optimal', hangingPunctuation: hang && { hangRight: 'stops' },
          hanFallback: false, snapToEm: false,
        });
        const plan = Katsuji.measurePlannedLines(p);
        const rows = alignment.physicalRows(p, Katsuji.measureBlockVisualLines(p).lines);
        const expected = tailFits ? [prefix, '黃宇宙洪'] : [prefix, '黃宇宙', '洪'];
        if (rows.length !== expected.length || rows.some((r, i) => r.text !== expected[i])) {
          throw Error(key + ' 本可贴边却拆行 ' + rows.map(r => r.text));
        }
        const edges = alignment.plannedEdges(p, plan, { label: key, tightContents: true });
        alignment.requireEdge(edges[0].actual, key + ' 第一行应能贴边');
        const rail = alignment.rails(p);
        const marks = [...p.querySelectorAll('[data-ts-plan-punct]')];
        const brackets = marks.filter(el => '「」（）'.includes(el.textContent));
        if (brackets.length !== 2) throw Error(key + ' 括号数量不符');
        for (const b of brackets) {
          const full = rail.size(b.firstElementChild.getBoundingClientRect());
          const actual = rail.size(b.getBoundingClientRect());
          if (cells >= 4.75) alignment.requireEdge(actual, key + ' 常规可齐时保留括号原宽', full);
          else if (actual >= full || actual < full / 2 - .05) throw Error(key + ' 括号压缩量不符');
        }
        if (hang) alignment.requireEdge(rail.hanging(marks.at(-1).getBoundingClientRect()), key + ' 句号');
        if (p.querySelector('[data-ts-plan-gap-kind=han]')) throw Error(key + ' 汉字间加空');
        Katsuji.resetHangAdjustments(host);
        if (!p.isEqualNode(saved)) throw Error(key + ' 复位失败');
        checked++;
      }
    }
    return checked;
  });
  expect(cases).toBe(20);
});

test('竖排首尾括号按缺口再用外侧半格，不改变汉字间距或重复扣悬挂量', async ({ page }) => {
  await openExactHost(page);
  const checked = await page.evaluate(async () => {
    const host = document.querySelector('#host');
    const p = document.createElement('p');
    const hanging = { hangRight: 'all', hangLeft: true };
    const cases = [
      ['「甲乙」', 96, [16, 16]], ['「甲乙」', 88, [12, 12]], ['「甲乙」', 80, [8, 8]],
      ['「甲乙」', 72, [4, 4]], ['「甲乙」', 64, [0, 0]],
      ['甲乙」', 72, [8]], ['「甲乙', 72, [8]],
      ['「甲乙」', 96, [16, 16], false],
    ];
    let count = 0;
    host.replaceChildren(p);
    for (const mode of ['vertical-rl', 'vertical-lr']) {
      for (const [text, width, cells, hangingPunctuation = hanging] of cases) {
        p.style.cssText = 'margin:0;font:32px/48px "PingFang SC",sans-serif;writing-mode:' + mode +
          ';inline-size:' + width + 'px';
        p.textContent = text + '丙丁';
        await document.fonts.ready;
        Katsuji.apply(host);
        const saved = p.cloneNode(true);
        Katsuji.applyHangAvoidance(host, { lineBreakStrategy: 'optimal', hangingPunctuation, hanFallback: false });
        const lines = Katsuji.measurePlannedLines(p);
        const key = [mode, text, width, !!hangingPunctuation].join(' ');
        const physical = alignment.physicalRows(p, Katsuji.measureBlockVisualLines(p).lines);
        if (lines.length !== 2 || physical.length !== 2 || lines[0].text !== text ||
            physical[0].text !== text || physical[1].text !== '丙丁') throw Error(key + ' 分行错误');
        alignment.plannedEdges(p, lines, { label: key, flush: true, tightContents: true });
        const marks = [...p.querySelectorAll('[data-ts-plan-punct]')];
        if (marks.length !== cells.length) throw Error(key + ' 标点盒数量不符');
        marks.forEach((mark, i) => alignment.requireEdge(mark.getBoundingClientRect().height, key + mark.textContent, cells[i]));
        const body = document.createRange();
        const walk = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
        while (walk.nextNode()) {
          const node = walk.currentNode;
          if (node.data.includes('甲')) body.setStart(node, node.data.indexOf('甲'));
          if (node.data.includes('乙')) body.setEnd(node, node.data.indexOf('乙') + 1);
        }
        alignment.requireEdge(body.getBoundingClientRect().height, key + ' 甲乙密排', 64);
        Katsuji.resetHangAdjustments(host);
        if (!p.isEqualNode(saved)) throw Error(key + ' 复位改变了原文');
        count++;
      }
    }
    return count;
  });
  expect(checked).toBe(16);
});

test('窄于不可拆分组时标出实测越线，不能把直立冒号当成悬挂句读', async ({ page }) => {
  await openExactHost(page);
  const rows = await page.evaluate(async () => {
    const host = document.querySelector('#host');
    const p = document.createElement('p');
    host.replaceChildren(p);
    const result = [];
    for (const mode of ['vertical-rl', 'vertical-lr']) for (const width of [64, 72, 80]) {
      p.style.cssText = 'margin:0;font:32px/48px "PingFang SC",sans-serif;writing-mode:' + mode +
        ';inline-size:' + width + 'px';
      p.textContent = '「甲乙」：丙丁';
      await document.fonts.ready;
      Katsuji.setPunctConfig({ rotateColon: false });
      Katsuji.apply(host);
      Katsuji.applyHangAvoidance(host, {
        lineBreakStrategy: 'optimal', hangingPunctuation: { hangRight: 'all', hangLeft: true }, hanFallback: false,
      });
      const lines = Katsuji.measurePlannedLines(p);
      const physical = alignment.physicalRows(p, Katsuji.measureBlockVisualLines(p).lines);
      const i = lines.findIndex(line => line.text === '乙」：');
      if (i < 0 || physical[i]?.text !== '乙」：') throw Error(mode + ' 禁则组被拆开');
      let rejected = false;
      try {
        alignment.plannedEdges(p, lines, { allowShort: true, tightContents: true });
      } catch (error) {
        if (!error.message.includes('超出正文边')) throw error;
        rejected = true;
      }
      result.push({ width, actual: lines[i].renderedResidual, rejected });
      Katsuji.resetHangAdjustments(host);
    }
    return result;
  });
  expect(rows).toHaveLength(6);
  for (const { width, actual, rejected } of rows) {
    requireEdge(actual, '不可拆分组实际余量', width - 80);
    expect(rejected).toBe(width < 80);
  }
});

test('固定断点的竖排窄栏装不下整组括号时，先用括号外侧的半格', async ({ page }) => {
  await openExactHost(page);
  const checked = await page.evaluate(async () => {
    const host = document.querySelector('#host');
    const p = document.createElement('p');
    host.replaceChildren(p);
    Katsuji.setPunctConfig({ punctAlign: 'center', rotateColon: true });
    let count = 0;
    for (const mode of ['vertical-rl', 'vertical-lr']) {
      for (const [text, group, width, em] of [
        ['曰：「天、地」。朝，夕。空？！「『海』」：山；川。さっきのページには小さなぁ。', '「『海』」：', 97.25, 18.5],
        ['「𠮷野家」『東京』。（甲）「乙……」丙——丁。子丑寅卯辰巳午未申酉戌亥', '「乙……」', 98.5, 16],
        ['前文已完。『「漢」』：今夕何夕。', '『「漢」』：', 113.25, 21],
      ]) {
        host.style.cssText = 'writing-mode:' + mode + ';font:' + em + 'px/1.5 "PingFang SC",sans-serif';
        p.style.cssText = 'margin:0;inline-size:' + width + 'px;box-sizing:border-box;text-indent:1em';
        p.textContent = text;
        await document.fonts.ready;
        Katsuji.apply(host);
        const saved = p.cloneNode(true);
        Katsuji.applyHangAvoidance(host, {
          lineBreakStrategy: 'optimal', hangingPunctuation: { hangRight: 'stops' }, hanFallback: false, snapToEm: true,
        });
        const key = mode + ' ' + width;
        const lines = Katsuji.measurePlannedLines(p);
        const physical = alignment.physicalRows(p, Katsuji.measureBlockVisualLines(p).lines);
        if (lines.length !== physical.length || physical.some((r, i) => r.text !== lines[i].text) ||
            !physical.some(r => r.text.includes(group))) throw Error(key + ' 错误断行 ' + physical.map(r => r.text));
        alignment.plannedEdges(p, lines, { label: key, tightContents: true });
        const rail = alignment.rails(p);
        for (const el of p.querySelectorAll('[data-ts-plan-punct]')) {
          const full = rail.size(el.firstChild.getBoundingClientRect());
          const used = rail.size(el.getBoundingClientRect());
          if ('「『』」'.includes(el.textContent) && used < full / 2 - .05) throw Error(key + ' 括号压过半格');
          if (el.textContent === '：') alignment.requireEdge(used, key + ' 冒号保持原宽', full);
        }
        Katsuji.resetHangAdjustments(host);
        if (!p.isEqualNode(saved)) throw Error(key + ' 原文改变');
        count++;
      }
    }
    return count;
  });
  expect(checked).toBe(6);
});

test('收回句号时，略超和略欠一个排版步长都校正到最近的底线', async ({ page }) => {
  await openExactHost(page);
  const count = await page.evaluate(() => {
    const host = document.querySelector('#host');
    Katsuji.setPunctConfig({ punctAlign: 'center' });
    let count = 0;
    for (const mode of ['horizontal-tb', 'vertical-rl', 'vertical-lr', 'sideways-rl', 'sideways-lr']) {
      const axis = mode === 'horizontal-tb' ? 'width' : 'height';
      for (const zoom of [1, 1.125, 0.85]) for (const size of [20, 21.6, 32]) {
        for (const delta of [-0.125, -1 / 32, -1 / 64, 0, 1 / 64, 1 / 16, 0.125, 0.5]) {
          const key = [mode, zoom, size, delta].join(' ');
          const p = document.createElement('p');
          host.replaceChildren(p);
          p.style.cssText = 'width:auto;writing-mode:' + mode + ';font:' + size +
            'px/1.5 "PingFang TC",serif;text-indent:0;white-space:nowrap;box-sizing:border-box;zoom:' + zoom;
          p.innerHTML = '<span>江</span>边，喜鹊打<span>架</span>。';
          const last = p.lastElementChild;
          const range = new Range();
          range.setStart(p, 0);
          range.setEndAfter(last);
          p.style.inlineSize = range.getBoundingClientRect()[axis] / zoom + size + delta + 'px';
          p.style.removeProperty('white-space');
          Katsuji.apply(host);
          const original = p.cloneNode(true);
          Katsuji.applyHangAvoidance(host, { hangingPunctuation: { hangRight: 'stops' }, hanFallback: false });
          const rail = alignment.rails(p);
          const marker = p.querySelector('[data-ts-hang-end]');
          const rows = alignment.liveEdges(p);
          if (!marker || rows.length !== 1 || !rows[0].hang) throw Error(key + ' 句号应在原行悬挂');
          // The marker moves on the browser's 1/60 or 1/64 px grid.
          // The glyph fragment can have its own fractional edge.
          alignment.requireEdge(rail.hanging(marker.getBoundingClientRect()) * rail.zoom, key + ' 句号', 0, 0.009);
          alignment.requireEdge(rail.trailing(last.getBoundingClientRect()) * rail.zoom, key + ' 末字', 0, 0.025);
          Katsuji.resetHangAdjustments(host);
          if (!p.isEqualNode(original) || !p.contains(last)) throw Error(key + ' 复位后 DOM 改变');
          count++;
        }
      }
    }
    return count;
  });
  expect(count).toBe(360);
});

test('收回末尾句号时，只能对称收窄行内未锁的置中句读，偏角竖排保留字身', async ({ page }) => {
  await openExactHost(page);
  const rows = await page.evaluate(() => {
    const host = document.querySelector('#host');
    const rows = [];
    for (const mode of ['horizontal-tb', 'vertical-rl', 'vertical-lr']) {
      const axis = mode === 'horizontal-tb' ? 'width' : 'height';
      const edge = mode === 'horizontal-tb' ? 'right' : 'bottom';
      host.style.cssText = 'width:auto;font-size:20px;writing-mode:' + mode;
      for (const align of ['center', 'corner']) {
        Katsuji.setPunctConfig({ punctAlign: align });
        host.innerHTML = '<p style="inline-size:32em">河上，微风过，水面泛起波纹。</p>';
        const p = host.firstElementChild;
        const opts = { lineBreakStrategy: 'optimal', hangingPunctuation: { hangRight: 'stops' }, hanFallback: false };
        Katsuji.apply(host);
        Katsuji.applyHangAvoidance(host, opts);
        const marks = () => [...p.querySelectorAll('[data-ts-plan-punct]')];
        const cells = marks().map(el => el.getBoundingClientRect()[axis]);
        const base = Katsuji.measurePlannedLines(p)[0].width - cells.at(-1);
        Katsuji.resetHangAdjustments(host);
        p.style.inlineSize = base - 6 + 'px';
        Katsuji.applyHangAvoidance(host, opts);
        const plan = Katsuji.measurePlannedLines(p);
        alignment.plannedEdges(p, plan);
        const penultimate = Katsuji.flattenParagraph(p).find(item => item.ch === '纹');
        const r = new Range();
        r.setStart(penultimate.node, penultimate.offset);
        r.setEnd(penultimate.node, penultimate.offset + 1);
        const rail = p.getBoundingClientRect()[edge] - parseFloat(getComputedStyle(p).paddingInlineEnd);
        rows.push({ mode, align, lines: plan.length, edge: rail - r.getBoundingClientRect()[edge],
          marks: marks().slice(0, 2).map((el, i) => ({
            reduced: cells[i] - el.getBoundingClientRect()[axis],
            shift: parseFloat(getComputedStyle(el.firstElementChild).marginInlineStart),
          })) });
        Katsuji.resetHangAdjustments(host);
      }
    }
    return rows;
  });
  expect(rows).toHaveLength(6);
  for (const row of rows) {
    expect(row.marks).toHaveLength(2);
    const key = JSON.stringify(row);
    if (row.align === 'center' || row.mode === 'horizontal-tb') {
      expect(row.lines, key).toBe(1);
      requireEdge(row.edge, key);
      for (const mark of row.marks) {
        expect(mark.reduced, key).toBeCloseTo(3, 1);
        expect(mark.shift, key).toBeCloseTo(row.align === 'center' ? -mark.reduced / 2 : 0, 1);
      }
    } else {
      for (const mark of row.marks) expect(mark.reduced, key).toBe(0);
    }
  }
});

for (const mode of ['horizontal-tb', 'vertical-rl', 'vertical-lr']) {
  test('收回段末或硬断前的句号后，正文末字与悬挂盒一起齐边 · ' + mode, async ({ page }) => {
    await openExactHost(page);
    const results = await page.evaluate(mode => {
      const host = document.querySelector('#host');
      const vertical = mode !== 'horizontal-tb';
      const edge = vertical ? 'bottom' : 'right';
      const start = vertical ? 'top' : 'left';
      const range = new Range();
      const rows = [];
      host.style.cssText = 'width:auto;writing-mode:' + mode + ';text-orientation:upright';
      const prefix = '山边，树下，几只喜鹊在打架';
      for (const punctAlign of ['center', 'corner']) {
        Katsuji.setPunctConfig({ punctAlign, rotateColon: vertical });
        for (const [size, lineBreakStrategy] of [[18, 'auto'], [21.6, 'auto'], [18, 'optimal'], [21.6, 'optimal']]) {
          for (const hard of [false, true]) {
            const p = document.createElement('p');
            host.replaceChildren(p);
            p.style.cssText = 'font-size:' + size + 'px;white-space:nowrap;box-sizing:border-box;text-indent:1em';
            p.innerHTML = prefix + '。' + (hard ? '<br>风，停了。' : '');
            range.setStart(p.firstChild, 0);
            range.setEnd(p.firstChild, prefix.length);
            const advance = range.getBoundingClientRect()[vertical ? 'height' : 'width'];
            p.style.inlineSize = advance + 2 * size + 0.375 + 'px';
            p.style.removeProperty('white-space');
            Katsuji.apply(host);
            const original = p.innerHTML;
            Katsuji.applyHangAvoidance(host, { hangingPunctuation: { hangRight: 'stops' }, hanFallback: false, lineBreakStrategy });
            const plan = Katsuji.measurePlannedLines(p);
            const lines = Katsuji.measureBlockVisualLines(p).lines;
            const rail = p.getBoundingClientRect()[edge] - parseFloat(getComputedStyle(p).paddingInlineEnd);
            const chars = Katsuji.flattenParagraph(p).filter(i => i.type === 'char');
            const last = chars[prefix.length - 1];
            range.setStart(last.node, last.offset);
            range.setEnd(last.node, last.offset + last.ch.length);
            const stop = chars[prefix.length].node.parentElement.closest('[data-ts-hang-end], [data-ts-plan-punct]');
            const row = {
              punctAlign, size, hard, lineBreakStrategy, text: lines.map(line => line.text), expected: prefix + '。',
              charEdge: rail - range.getBoundingClientRect()[edge],
              stopEdge: stop && rail - stop.getBoundingClientRect()[start],
              reported: lines[0].renderedResidual, tail: lines[1]?.renderedResidual,
              hangs: p.querySelectorAll('[data-ts-hang-end]').length,
              softBreaks: p.querySelectorAll('[data-ts-plan-break]').length,
              planned: plan.map(l => [l.breakType, l.renderedResidual, l.residual]),
            };
            Katsuji.resetHangAdjustments(host);
            rows.push({ ...row, restored: p.innerHTML === original });
          }
        }
      }
      return rows;
    }, mode);
    expect(results).toHaveLength(16);
    for (const row of results) {
      const key = JSON.stringify(row);
      expect(row.text, key).toEqual(row.hard ? [row.expected, '风，停了。'] : [row.expected]);
      expect(row.softBreaks, key).toBe(0);
      if (row.lineBreakStrategy === 'optimal') {
        expect(row.planned[0][0], key).toBe(row.hard ? 'hard' : 'end');
        expect(row.planned[0][1], key).toBeCloseTo(row.reported, 3);
        expect(row.planned[0][2], key).toBeCloseTo(0, 3);
        if (row.hard) expect(row.planned[1][1], key).toBeNull();
      } else {
        expect(row.hangs, key).toBe(1);
      }
      expect(row.restored, key).toBe(true);
      if (row.hard) expect(row.tail, key).toBeNull();
      for (const edge of [row.charEdge, row.stopEdge, row.reported]) {
        requireEdge(edge, key);
      }
    }
  });
}

for (const mode of ['horizontal-tb', 'vertical-rl', 'vertical-lr']) {
  for (const size of [16, 21.6, 24]) {
    test(`行尾悬挂跨越回折临界点 · ${mode} · ${size}px`, async ({ page }) => {
      await openExactHost(page);
      const results = await page.evaluate(({ mode, size }) => {
        const host = document.querySelector('#host');
        host.style.cssText = `writing-mode:${mode};text-orientation:upright;width:auto`;
        const vertical = mode !== 'horizontal-tb';
        const edge = vertical ? 'bottom' : 'right';
        const range = new Range();
        const rows = [];
        let count = 0;
        Katsuji.setPunctConfig({ rotateColon: vertical, punctAlign: 'center' });
        const options = { hangingPunctuation: { hangRight: 'stops', hangLeftIndent: true } };
        const prefix = '既可以横书和纵书，是一种独属于汉文化圈的文字性质。';
        const source = prefix + '但在现代，经过大幅度西方化，欧洲化，竖排已经见的越来越少了。';
        const p = document.createElement('p');
        host.replaceChildren(p);
        p.style.cssText = `font-size:${size}px;line-height:1.5;text-indent:1em;box-sizing:border-box;white-space:nowrap`;
        p.textContent = source;
        range.setStart(p.firstChild, 0);
        range.setEnd(p.firstChild, prefix.length);
        const base = range.getBoundingClientRect()[vertical ? 'height' : 'width'] + 2 * size;
        p.style.removeProperty('white-space');
        Katsuji.apply(host);
        function snapshot() {
          const visual = Katsuji.measureBlockVisualLines(p).lines;
          const [first, second] = visual;
          const physical = alignment.liveEdges(p, visual);
          if (physical.map(row => row.text).join('') !== source) throw Error('正文被截断');
          for (const row of physical.filter(row => row.checked)) {
            alignment.requireEdge(row.gap, row.text + ' 末字');
            alignment.requireEdge(row.edge, row.text + ' 标点');
          }
          const stop = Katsuji.flattenParagraph(p).find((item) => item.ch === '。');
          const span = stop.node.parentElement.closest('[data-ts-hang-end]');
          const rail = p.getBoundingClientRect()[edge] - parseFloat(getComputedStyle(p).paddingInlineEnd);
          range.setStart(stop.node, stop.offset);
          range.setEnd(stop.node, stop.offset + 1);
          return { first: first.text.trim(), next: second?.text.trim()[0], hung: !!span,
            boxOffset: span && span.getBoundingClientRect()[vertical ? 'top' : 'left'] - rail,
            extent: range.getBoundingClientRect()[edge] - rail };
        }
        for (let slack = -1; slack <= size + 1; slack += 0.5) {
          p.style.inlineSize = base + slack + 'px';
          Katsuji.applyHangAvoidance(host, options);
          const row = snapshot();
          const terminal = row.first === prefix;
          if (terminal !== row.hung || (terminal && (row.next !== '但' || row.extent <= 0 || Math.abs(row.boxOffset) > 0.05))) {
            rows.push({ slack, ...row });
          }
          if (terminal) count++;
          Katsuji.resetHangAdjustments(host);
          if (p.textContent !== source || p.querySelector('[data-ts-hang-end]')) throw Error('撤销失败');
        }
        return { rows, count };
      }, { mode, size });
      expect(results.rows).toEqual([]);
      expect(results.count).toBeGreaterThan(0);
    });
  }
}

for (const mode of ['horizontal-tb', 'vertical-rl', 'vertical-lr']) {
  test(`行首开括号、连写、熟语与宽注音改变占位后仍按实际断点悬挂 · ${mode}`, async ({ page }) => {
    await openExactHost(page);
    const errors = await page.evaluate((mode) => {
      const host = document.querySelector('#host');
      host.style.cssText = `writing-mode:${mode};width:auto;font-size:18.5px`;
      const errors = [];
      const samples = [
        '甲乙丙丁戊己庚。辛壬癸甲乙丙丁',
        '「甲乙」『丙丁』，戊己庚辛壬癸甲乙丙丁',
        '甲乙，丙<em>丁戊</em>己、<ruby>庚<rt>かんかんかん</rt></ruby>辛壬癸甲乙',
        '甲乙<jukugo><ruby>熟<rt>じゅく</rt></ruby><ruby>語<rt>ご</rt></ruby></jukugo>丙丁。戊己庚辛壬癸甲乙',
        '甲乙。<br>「丙丁。',
      ];
      const options = { hangingPunctuation: { hangRight: 'stops', hangLeft: true } };
      Katsuji.setPunctConfig({ rotateColon: mode !== 'horizontal-tb', punctAlign: 'center' });
      for (const html of samples) {
        host.innerHTML = '<p>' + html + '</p>';
        const p = host.firstElementChild;
        const original = p.textContent;
        Katsuji.apply(host);
        // Measure the same unbroken run, preserving ruby readings and any
        // merged jukugo. A bare text copy would miss the wider annotation.
        const widths = new Map();
        function naturalWidth(chars) {
          const first = chars[0];
          const last = chars.at(-1);
          const prefix = first.node === last.node ? first.offset : 0;
          const key = first.node.data.slice(0, prefix) + '|' + chars.map(item => item.ch).join('');
          if (widths.has(key)) return widths.get(key);
          const range = new Range();
          const firstRuby = first.node.parentElement.closest('ruby');
          const lastRuby = last.node.parentElement.closest('ruby');
          if (firstRuby) range.setStartBefore(firstRuby);
          else range.setStart(first.node, first.offset - prefix);
          if (lastRuby) range.setEndAfter(lastRuby);
          else range.setEnd(last.node, last.offset + last.ch.length);
          const copy = p.cloneNode(false);
          copy.style.cssText = 'position:absolute;visibility:hidden;inline-size:max-content;white-space:nowrap';
          copy.append(range.cloneContents());
          p.after(copy);
          try {
            // Ruby overhang can move the following glyph inside its
            // annotation even when max-content reserved the full width.
            range.selectNodeContents(copy);
            const rail = alignment.rails(copy);
            const fragments = range.getClientRects();
            const end = rail.trailing(fragments[fragments.length - 1]);
            // Firefox can give the first glyph in a vertical text run a
            // different advance. Keep its prefix when the run crossed a line.
            const advance = prefix ? alignment.plainAdvance(copy, first.node.data.slice(0, prefix)) : 0;
            widths.set(key, rail.width - end - advance);
            return widths.get(key);
          } finally {
            copy.remove();
          }
        }
        for (let width = 110; width <= 185; width += 1.25) {
          p.style.inlineSize = width + 'px';
          Katsuji.applyHangAvoidance(host, options);
          const layout = Katsuji.buildBlockLayout(p);
          const physical = alignment.liveEdges(p);
          if (physical.length !== layout.heads.length || physical.length < 2) throw Error('缺少实测行');
          for (const [i, row] of physical.entries()) {
            const slice = layout.items.slice(layout.heads[i], layout.heads[i + 1]);
            const chars = slice.filter((item) => item.type === 'char');
            const key = [mode, width, row.text].join(' ');
            if (row.text !== chars.map(item => item.ch).join('')) throw Error('行文不符 ' + key);
            if (/^[，。、」』]/u.test(row.text)) errors.push({ key, error: '行首禁则' });
            if (row.checked) {
              const body = row.hang ? row.text.slice(0, -1) : row.text;
              // The punctuation in each of these specimens leaves an interior
              // gap. A dense line may legitimately be short, even with a ruby.
              const expected = /^\p{Ideographic}+$/u.test(body)
                ? alignment.rails(p).width - naturalWidth(row.hang ? chars.slice(0, -1) : chars)
                : 0;
              alignment.requireEdge(row.gap, key + ' 正文', expected);
              alignment.requireEdge(row.edge, key + ' 标点', expected);
            }
            const soft = i + 1 < layout.heads.length && !slice.some((item) => item.type === 'br');
            for (const item of chars) {
              const hung = item.node.parentElement.closest('[data-ts-hang-end]');
              const expected = soft && item === chars.at(-1) && '，。、'.includes(item.ch);
              if (Boolean(hung) !== expected) {
                errors.push({ html, width, line: chars.map((it) => it.ch).join(''), mark: item.ch, expected });
              }
            }
          }
        }
        Katsuji.resetHangAdjustments(host);
        if (p.textContent !== original) throw Error('撤销后原文改变 ' + html);
      }
      return errors;
    }, mode);
    expect(errors).toEqual([]);
  });
}

test('拆盒回弹时句号紧跟正文，只有可调的行贴边，无缝时如实报缺口', async ({ page }) => {
  await openExactHost(page);
  const rows = await page.evaluate(async () => {
    const { wrapLineEndPunct, protrudeHalfPunctEnd } = await import('/src/katsuji/modules/core/punct-wrap.js');
    const { restoreDisplacedHangs } = await import('/src/katsuji/modules/process/line-end.js');
    const host = document.querySelector('#host');
    const rows = [];
    for (const mode of ['horizontal-tb', 'vertical-rl']) {
      const vertical = mode !== 'horizontal-tb';
      host.style.cssText = `width:auto;writing-mode:${mode};font-size:20px`;
      for (const prefix of ['甲乙丙丁。', '甲，乙丙丁。']) {
        host.innerHTML = '<p>' + prefix + '戊己庚辛壬癸</p>';
        const p = host.firstElementChild;
        p.style.cssText = 'border:1px solid;padding-inline:10px 12px;white-space:nowrap';
        const r = new Range();
        r.setStart(p.firstChild, 0);
        r.setEnd(p.firstChild, prefix.length);
        const width = r.getBoundingClientRect()[vertical ? 'height' : 'width'] + 4.25;
        r.setEnd(p.firstChild, prefix.length - 1);
        const bodyWidth = r.getBoundingClientRect()[vertical ? 'height' : 'width'];
        p.style.inlineSize = width + 'px';
        p.style.removeProperty('white-space');
        Katsuji.setPunctConfig({ punctAlign: 'center', rotateColon: vertical });
        Katsuji.apply(host);
        Katsuji.relaxBuiltinLineBreak(host);
        const lines = () => Katsuji.measureBlockVisualLines(p).lines;
        const before = lines()[0].text;
        const stop = Katsuji.flattenParagraph(p).find((item) => item.ch === '。');
        const span = protrudeHalfPunctEnd(wrapLineEndPunct(stop, 'stops'));
        const pulled = lines()[0].text;
        restoreDisplacedHangs(p);
        const [first, second] = lines();
        const body = alignment.liveEdges(p)[0];
        const expected = prefix.includes('，') ? 0 : alignment.rails(p).width - bodyWidth;
        rows.push({ mode, prefix, before, pulled, first: first.text, next: second.text[0],
          body, expected, delta: first.lineWidthPx - (width - expected),
          stable: restoreDisplacedHangs(p) === 0 && p.contains(span) });
      }
    }
    return rows;
  });
  expect(rows).toHaveLength(4);
  for (const row of rows) {
    expect(row).toMatchObject({ before: row.prefix, first: row.prefix, next: '戊', stable: true });
    expect(row.pulled).toContain('戊');
    expect(row.body).toMatchObject({ checked: true, hang: true });
    requireEdge(row.body.gap, row.prefix + ' 正文', row.expected);
    requireEdge(row.body.edge, row.prefix + ' 句号', row.expected);
    requireEdge(row.delta, row.prefix + ' 正文占宽');
  }
});

test('词内有断点约束时，按实际选中的行尾悬挂、收半角并恢复原文', async ({ page }) => {
  await openExactHost(page);
  const results = await page.evaluate(() => {
    const host = document.querySelector('#host');
    const results = [];
    for (const [mode, punctAlign, mark, padding] of [
      ['horizontal-tb', 'corner', '。', 0.2],
      ['horizontal-tb', 'center', '。', 0],
      ['horizontal-tb', 'center', '；', 0],
      ['vertical-rl', 'corner', '。', 0],
      ['vertical-lr', 'corner', '。', 0],
      ['vertical-rl', 'center', '。', 0],
      ['vertical-lr', 'center', '，', 0],
    ]) {
      const vertical = mode !== 'horizontal-tb';
      const extent = vertical ? 'height' : 'width';
      const edge = vertical ? 'bottom' : 'right';
      const prefix = '一二三四五六七';
      const text = prefix + mark + '八九十一二三四五六七八九十abcdefghij';
      const p = document.createElement('p');
      host.replaceChildren(p);
      host.style.cssText = 'width:auto;writing-mode:' + mode;
      p.style.cssText = 'white-space:nowrap;box-sizing:border-box;padding-inline-end:' + padding + 'em';
      p.textContent = text;
      const em = parseFloat(getComputedStyle(p).fontSize);
      const range = new Range();
      range.setStart(p.firstChild, 0);
      range.setEnd(p.firstChild, prefix.length);
      const before = range.getBoundingClientRect()[extent];
      range.setStart(p.firstChild, prefix.length);
      range.setEnd(p.firstChild, prefix.length + 1);
      const cell = range.getBoundingClientRect()[extent];
      p.style.removeProperty('white-space');
      Katsuji.setPunctConfig({ punctAlign });
      Katsuji.apply(host);
      const original = p.innerHTML;
      // Exercise both the old fixture width and a measured rail that fits
      // the prefix plus the punctuation's actual in-line advance.
      const occupied = mark === '；' ? cell / 2 : 0;
      for (const lineBreakStrategy of ['auto', 'optimal', 'local']) {
        const local = lineBreakStrategy === 'local';
        p.style.inlineSize = (local ? before + occupied + (1 + padding) * em + 0.1 : 8.5 * em + 2) + 'px';
        Katsuji.applyHangAvoidance(host, { hangingPunctuation: { hangRight: 'stops' }, lineBreakStrategy });
        const rows = Katsuji.measurePlannedLines(p);
        const edges = alignment.plannedEdges(p, rows, { allowHan: !local, label: mode + ' ' + lineBreakStrategy + mark });
        if (local) {
          // A run of seven Han characters has no adjustable gaps. The
          // default local decider deliberately preserves the extra 0.1px.
          alignment.requireEdge(edges[0].actual, '无缝正文', 0.1);
        }
        const punct = p.querySelector('[data-ts-plan-punct]');
        const glyph = punct.firstElementChild;
        const chosen = rows.find(row => row.text.includes(mark));
        const atEnd = chosen.text.endsWith(mark);
        const rail = p.getBoundingClientRect()[edge] - parseFloat(getComputedStyle(p).paddingInlineEnd);
        range.selectNodeContents(glyph);
        const overflow = range.getBoundingClientRect()[edge] - rail;
        const actual = punct.getBoundingClientRect()[extent];
        const shift = parseFloat(getComputedStyle(glyph).marginInlineStart);
        const pad = parseFloat(getComputedStyle(p).paddingInlineEnd);
        const indent = parseFloat(getComputedStyle(punct).textIndent);
        const breaks = rows.map(row => row.text);
        const visual = Katsuji.measureBlockVisualLines(p).lines.map(line => line.text);
        Katsuji.resetHangAdjustments(host);
        results.push({ mode, mark, punctAlign, lineBreakStrategy, local, atEnd, actual, occupied, overflow,
          shift, pad, expectedPad: (0.5 + padding) * em, indent, cell, breaks, visual, text,
          clean: original === p.innerHTML && Math.abs(parseFloat(getComputedStyle(p).paddingInlineEnd) - padding * em) < 0.05 });
      }
    }
    return results;
  });
  expect(results).toHaveLength(21);
  for (const row of results) {
    const key = [row.mode, row.punctAlign, row.mark, row.lineBreakStrategy].join(' ');
    expect(row.clean, key).toBe(true);
    expect(row.indent, key).toBe(0);
    expect(row.pad, key).toBeCloseTo(row.expectedPad, 1);
    expect(row.breaks.join(''), key).toBe(row.text);
    expect(row.breaks, key).toEqual(row.visual);
    expect(row.breaks.some(line => line.startsWith(row.mark)), key).toBe(false);
    if (row.local) expect(row.atEnd, key).toBe(true);
    if (row.atEnd) {
      expect(row.actual, key).toBeCloseTo(row.occupied, 1);
      if (row.mark === '。') expect(row.overflow, key).toBeGreaterThan(1);
      if (row.punctAlign === 'center') expect(row.shift, key).toBeCloseTo(-row.cell / 4, 1);
    } else {
      expect(row.overflow, key).toBeLessThanOrEqual(0.05);
    }
  }
});

for (const mode of ['horizontal-tb', 'vertical-rl', 'vertical-lr']) {
  test('普通软行尾把预留宽度还给可调标点缝，行首缩进和硬断不动 · ' + mode, async ({ page }) => {
    await openExactHost(page);
    const results = await page.evaluate(mode => {
      const host = document.querySelector('#host');
      const vertical = mode !== 'horizontal-tb';
      const edge = vertical ? 'bottom' : 'right';
      const origin = vertical ? 'top' : 'left';
      const range = new Range();
      const rect = item => {
        range.setStart(item.node, item.offset);
        range.setEnd(item.node, item.offset + item.ch.length);
        return range.getBoundingClientRect();
      };
      const samples = [];
      host.style.cssText = 'width:auto;writing-mode:' + mode + ';text-orientation:upright';
      // Use unequal phrases so punctuation occurs at both edges and in the body.
      const text = '东风渐起，城中水面微动。隔岸的灯火，映着石桥和两排柳树，一路相接。';
      Katsuji.setPunctConfig({ punctAlign: 'center', rotateColon: vertical });
      for (const [font, width] of [[15.36, 430.08], [18, 504], [21.6, 604.8], [17.375, 337.5]]) {
        for (const hangingPunctuation of [false, true]) {
          const p = document.createElement('p');
          host.replaceChildren(p);
          p.style.cssText = 'text-indent:1em;line-height:1.5;box-sizing:border-box;inline-size:' + width +
            'px;font-size:' + font + 'px;border-inline:1px solid;padding-inline:2.25px 3.625px';
          p.innerHTML = text.repeat(4) + '<br>末，句。';
          Katsuji.apply(host);
          const original = p.innerHTML;
          Katsuji.applyHangAvoidance(host, { hangingPunctuation, hanFallback: false });
          const css = getComputedStyle(p);
          const bounds = p.getBoundingClientRect();
          const rail = bounds[edge] - parseFloat(css.paddingInlineEnd) - parseFloat(css.borderInlineEndWidth);
          const layout = Katsuji.buildBlockLayout(p);
          const physical = alignment.liveEdges(p);
          const rows = layout.heads.map((index, i) => {
            const end = layout.heads[i + 1] ?? layout.items.length;
            const items = layout.items.slice(index, end);
            const chars = items.filter(item => item.type === 'char');
            const last = chars.at(-1);
            const half = last.node.parentElement.closest('.ts-half-punct');
            const hang = half?.hasAttribute('data-ts-hang-end');
            const inlineEnd = half ? half.getBoundingClientRect()[hang ? origin : edge] : rect(last)[edge];
            return { text: chars.map(item => item.ch).join(''), slack: rail - inlineEnd, body: physical[i].gap,
              checked: physical[i].checked, hang: !!hang,
              offset: physical[i].start - (i === 0 ? parseFloat(css.textIndent) : 0),
              soft: end < layout.items.length && !layout.lineEndsBeforeBr[i], ordinary: !half };
          });
          Katsuji.resetHangAdjustments(host);
          samples.push({ font, width, hangingPunctuation, rows, text: text.repeat(4) + '末，句。', clean: p.innerHTML === original });
        }
      }
      return samples;
    }, mode);
    expect(results).toHaveLength(8);
    for (const { font, width, hangingPunctuation, rows, text, clean } of results) {
      const key = [mode, font, width, hangingPunctuation].join(' ');
      expect(clean, key).toBe(true);
      expect(rows.map(row => row.text).join(''), key).toBe(text);
      expect(rows.at(-1).slack, key).toBeGreaterThan(100);
      expect(rows.filter(row => row.soft && row.ordinary).length, key).toBeGreaterThan(1);
      for (const row of rows) {
        expect(row.checked, key + ' ' + row.text).toBe(row.soft || row.hang);
        requireEdge(row.offset, key + ' 行首 ' + row.text);
        if (!row.checked) continue;
        requireEdge(row.slack, key + ' ' + row.text);
        requireEdge(row.body, key + ' ' + row.text);
      }
    }
  });
}

test('软行补齐在小数栏宽和缩放下保留每个字的原行，不产生空行', async ({ page }) => {
  await openExactHost(page);
  const report = await page.evaluate(async () => {
    const { alignSoftLines } = await import('/src/katsuji/modules/process/line-end.js');
    const host = document.querySelector('#host');
    const range = new Range();
    const result = { samples: 0, changed: 0, failures: [], worst: 0 };
    const sample = '春风起，花已开。石桥下，流水清。两岸青山，远近可见。';
    for (const mode of ['horizontal-tb', 'vertical-rl', 'vertical-lr']) {
      const cross = mode === 'horizontal-tb' ? 'top' : mode === 'vertical-rl' ? 'right' : 'left';
      const edge = mode === 'horizontal-tb' ? 'right' : 'bottom';
      const block = mode === 'horizontal-tb' ? 'height' : 'width';
      host.style.cssText = 'inline-size:800px;writing-mode:' + mode;
      for (const zoom of [1, 1.25, 0.9, 0.625, 1.1, 4 / 3]) {
        for (const offset of [-0.5, -1 / 60, -1 / 64, 0, 1 / 64, 1 / 60, 0.5, 5.375]) {
          for (const html of [
            sample.repeat(2),
            '文，字<span class="nowrap" style="white-space:nowrap;padding-inline-end:1.375px">一二三四五六七八</span>' +
              '乙。「丙」' + sample + '<br>尾，行。',
          ]) {
            const p = document.createElement('p');
            p.style.cssText = 'margin:0;font-size:17.375px;line-height:29.5px;zoom:' + zoom +
              ';inline-size:' + (17.375 * 11 + offset) + 'px;line-break:anywhere';
            p.innerHTML = html;
            host.replaceChildren(p);
            Katsuji.apply(host);
            const chars = Katsuji.flattenParagraph(p).filter(item => item.type === 'char');
            // Follow the same DOM ranges, independently of the engine's cached heads or plans.
            function snapshot() {
              const box = p.getBoundingClientRect();
              const points = chars.map(item => {
                range.setStart(item.node, item.offset);
                range.setEnd(item.node, item.offset + item.ch.length);
                const rect = range.getBoundingClientRect();
                return { cross: rect[cross] - box[cross], slack: box[edge] - rect[edge] };
              });
              return { points, size: box[block] };
            }
            const before = snapshot();
            if (before.points.length !== [...p.textContent].length) throw Error('遗漏正文');
            alignSoftLines(p);
            const after = snapshot();
            const moved = after.points.findIndex((point, i) => Math.abs(point.cross - before.points[i].cross) > 1);
            if (moved >= 0 || Math.abs(after.size - before.size) > 0.05) {
              result.failures.push({ mode, offset, zoom, moved, before: before.size, after: after.size });
            }
            if (after.points.some((point, i) => before.points[i].slack - point.slack > 0.1)) result.changed++;
            const rows = alignment.liveEdges(p);
            const inline = p.querySelector('.nowrap');
            const rail = alignment.rails(p);
            let end = 0;
            let checked = 0;
            for (const row of rows) {
              end += [...row.text].length;
              if (!row.checked) continue;
              const i = end - 1;
              const key = [mode, offset, zoom, row.text].join(' ');
              // Without an interior gap the dense run must keep its natural width.
              if (/^\p{Ideographic}+[，。]?$/u.test(row.text)) {
                alignment.requireEdge(after.points[i].slack, key, before.points[i].slack);
                continue;
              }
              checked++;
              // The nowrap span includes author padding after the last glyph.
              const gap = inline?.contains(chars[i].node) ? rail.trailing(inline.getBoundingClientRect()) : row.gap;
              // Check both local CSS pixels and the viewport's layout grid.
              const slack = Math.abs(gap * rail.zoom);
              alignment.requireEdge(gap, key);
              alignment.requireEdge(slack, key + ' 视口', 0, 0.025);
              if (slack > result.worst) {
                result.worst = slack;
                result.example = { mode, offset, zoom, i, slack, before: before.points[i].slack };
              }
            }
            if (!checked || end !== chars.length) throw Error('遗漏可调软行或正文');
            result.samples++;
          }
        }
      }
    }
    return result;
  });
  expect(report.samples).toBe(288);
  expect(report.failures).toEqual([]);
  expect(report.changed).toBeGreaterThan(30);
  expect(report.worst, JSON.stringify(report.example)).toBeLessThan(0.025);
});

test('同列的纵中横、直立文字和隐藏节点不会被当成断点再撑出额外行', async ({ page }) => {
  await openExactHost(page);
  const cases = await page.evaluate(() => {
    const host = document.querySelector('#host');
    const results = [];
    const range = new Range();
    for (const mode of ['vertical-rl', 'vertical-lr', 'horizontal-tb']) {
      const vertical = mode !== 'horizontal-tb';
      const cross = vertical ? 'left' : 'top';
      const thickness = vertical ? 'width' : 'height';
      for (const inline of [
        '<span style="text-combine-upright:all">12</span>%',
        '<span style="text-combine-upright:all">2026</span>年',
        '<span hidden>隐藏</span><i style="display:none">不显示</i>字',
        '<span style="position:absolute;inset:0 auto auto 0">旁注</span>字',
      ]) {
        const p = document.createElement('p');
        host.style.cssText = 'writing-mode:' + mode + ';inline-size:604.8px;font-size:21.6px;line-height:36px';
        host.replaceChildren(p);
        p.style.cssText = 'text-indent:1em;margin:0;inline-size:604.8px;text-orientation:upright';
        p.innerHTML = '第一章<span style="text-orientation:upright">甲乙丙</span>、图' + inline + 'の続き。結末。';
        Katsuji.apply(host);
        const original = p.innerHTML;
        const items = Katsuji.flattenParagraph(p);
        const first = items.find(item => item.ch === '第').node;
        const last = items.find(item => item.ch === '末').node;
        function position(node) {
          range.selectNodeContents(node);
          const r = range.getBoundingClientRect();
          return r[cross] + r[thickness] / 2;
        }
        Katsuji.applyHangAvoidance(host, { hanFallback: false });
        const lines = Katsuji.measureBlockVisualLines(p).lines;
        const same = Math.abs(position(first) - position(last));
        const size = p.getBoundingClientRect()[thickness];
        Katsuji.resetHangAdjustments(host);
        results.push({ mode, inline, same, size, texts: lines.map(line => line.text),
          clean: original === p.innerHTML });
      }
    }
    return results;
  });
  expect(cases).toHaveLength(12);
  for (const { mode, inline, same, size, texts, clean } of cases) {
    const key = mode + ' ' + inline;
    expect(texts, key).toHaveLength(1);
    expect(texts[0], key).not.toMatch(/隐藏|不显示|旁注/);
    expect(same, key).toBeLessThan(1);
    expect(size, key).toBeLessThan(40);
    expect(clean, key).toBe(true);
  }
});

test('段末补齐不能把更远的标点从下行挤出去，硬断前后各行都要保留', async ({ page }) => {
  await openExactHost(page);
  const rows = await page.evaluate(() => {
    const host = document.querySelector('#host');
    const rows = [];
    const range = new Range();
    for (const mode of ['horizontal-tb', 'vertical-rl', 'vertical-lr']) {
      for (const [size, width, center] of [[21.6, 270, true], [18.5, 159.25, false]]) {
        for (const offset of [-1 / 64, 0, 1 / 64]) {
          host.style.cssText = 'writing-mode:' + mode + ';font-family:PingFang SC,sans-serif;font-size:' + size + 'px;line-height:1.5';
          Katsuji.applyPunctPreset('default');
          Katsuji.setPunctConfig(center ? { punctAlign: 'center', rotateColon: true } : {});
          const p = document.createElement('p');
          host.replaceChildren(p);
          p.style.cssText = 'margin:0;box-sizing:border-box;inline-size:' + (width + offset) +
            'px;text-indent:1em;overflow-wrap:normal';
          p.innerHTML = '《古籍》「甲」　「乙」──第三章、……短句。<br><br>天地玄黃……——宇宙洪荒。';
          Katsuji.apply(host);
          const config = { hanFallback: false, hangingPunctuation: center ? { hangRight: 'stops', hangLeftIndent: true } : false };
          const cross = mode === 'horizontal-tb' ? 'top' : mode === 'vertical-rl' ? 'right' : 'left';
          const read = () => {
            const box = p.getBoundingClientRect();
            const points = [];
            for (const item of Katsuji.flattenParagraph(p)) {
              if (item.type === 'br') break;
              if (item.type !== 'char' || !item.ch.trim()) continue;
              range.setStart(item.node, item.offset);
              range.setEnd(item.node, item.offset + item.ch.length);
              points.push(range.getBoundingClientRect()[cross] - box[cross]);
            }
            return points;
          };
          // The last line is in a separate hard-break section. No adjustment
          // of its own can legitimately change the preceding section's breaks.
          let before;
          for (let L = 0; L < 15; L++) {
            const count = Katsuji.buildBlockLayout(p).heads.length;
            if (L === count - 1) before = read();
            if (!Katsuji.stepHangAvoidance(host, config)) break;
          }
          const after = read();
          rows.push({ mode, size, width, offset, before, after });
          Katsuji.resetHangAdjustments(host);
        }
      }
    }
    return rows;
  });
  expect(rows).toHaveLength(18);
  for (const { mode, size, width, offset, before, after } of rows) {
    const key = [mode, size, width, offset].join(' ');
    expect(before, key).toHaveLength([...'《古籍》「甲」「乙」──第三章、……短句。'].length);
    expect(after, key).toHaveLength(before.length);
    for (const [i, point] of after.entries()) expect(Math.abs(point - before[i]), key + ' 字 ' + i).toBeLessThan(1);
  }
});

test('无缝密排行装不下连在一起的句号和闭引号时，整组移到下行', async ({ page }) => {
  await openExactHost(page);
  const results = await page.evaluate(() => {
    const host = document.querySelector('#host');
    const results = [];
    for (const mode of ['horizontal-tb', 'vertical-rl', 'vertical-lr']) {
      for (const [last, marks] of [['戊', '。」'], ['戊', '。』'], ['𠮷', '。」']]) {
        const p = document.createElement('p');
        host.replaceChildren(p);
        p.style.cssText = 'writing-mode:' + mode + ';font-size:16px;line-height:1.5;inline-size:240px';
        p.innerHTML = '甲乙丙丁<em>' + last + '</em>' + marks + '次の一行。<br>尾。';
        const label = p.querySelector('em');
        const br = p.querySelector('br');
        const range = new Range();
        range.setStart(p.firstChild, 0);
        range.setEnd(label.firstChild, last.length);
        const natural = alignment.rails(p).size(range.getBoundingClientRect());
        p.style.inlineSize = natural + 0.625 + 'px';
        Katsuji.apply(host);
        const original = p.cloneNode(true);
        const read = () => {
          Katsuji.applyHangAvoidance(host, { hangingPunctuation: { hangRight: 'all' }, hanFallback: false });
          const rows = alignment.liveEdges(p);
          const expected = alignment.rails(p).width - alignment.plainAdvance(p, '甲乙丙丁');
          alignment.requireEdge(rows[0].gap, mode + last + marks, expected);
          return rows.map(row => row.text);
        };
        const first = read();
        const again = read();
        Katsuji.resetHangAdjustments(host);
        results.push({ mode, last, marks, first, again,
          restored: p.isEqualNode(original) && p.querySelector('em') === label && p.querySelector('br') === br });
      }
    }
    return results;
  });
  expect(results).toHaveLength(9);
  for (const { mode, last, marks, first, again, restored } of results) {
    const key = mode + ' ' + last + marks;
    expect(first[0], key).toBe('甲乙丙丁');
    expect(first[1].startsWith(last + marks), key).toBe(true);
    expect(first.at(-1), key).toBe('尾。');
    expect(again, key).toEqual(first);
    expect(restored, key).toBe(true);
  }
});

test('无缝行剩半格时恰好收下逗号，差一点则连前字一起换行', async ({ page }) => {
  await openExactHost(page);
  const rows = await page.evaluate(() => {
    const host = document.querySelector('#host');
    const results = [];
    for (const mode of ['horizontal-tb', 'vertical-rl', 'vertical-lr', 'sideways-rl', 'sideways-lr']) {
      const p = document.createElement('p');
      host.replaceChildren(p);
      p.style.cssText = 'writing-mode:' + mode + ';line-height:1.7;font-size:20px;inline-size:250px';
      p.textContent = '甲乙丙丁戊，己庚辛壬癸甲乙丙丁戊';
      const five = alignment.plainAdvance(p, '甲乙丙丁戊');
      const four = alignment.plainAdvance(p, '甲乙丙丁');
      const half = parseFloat(getComputedStyle(p).fontSize) / 2;
      Katsuji.apply(host);
      for (const extra of [-0.25, 0, 0.25, 1, 2.625]) {
        p.style.inlineSize = five + half + extra + 'px';
        for (const hang of [false, true]) {
          Katsuji.applyHangAvoidance(host, { hangingPunctuation: hang, hanFallback: false });
          const [first, next] = alignment.liveEdges(p);
          const width = alignment.rails(p).width;
          const canFit = hang || extra >= 0;
          const used = canFit ? five + (hang ? 0 : half) : four;
          const label = [mode, extra, hang, first.text].join(' ');
          alignment.requireEdge(first.gap, label + ' 末字', width - used);
          alignment.requireEdge(first.edge, label + ' 行尾', width - used);
          results.push({ label, hang, canFit, first: first.text, actual: first.hang, next: next.text });
        }
      }
    }
    return results;
  });
  expect(rows).toHaveLength(50);
  for (const { label, hang, canFit, first, actual, next } of rows) {
    expect(first, label).toBe(canFit ? '甲乙丙丁戊，' : '甲乙丙丁');
    expect(actual, label).toBe(hang);
    expect(next.startsWith(canFit ? '己' : '戊，'), label).toBe(true);
  }
});

test('宽注音不能把本来悬在行末的逗号变成行内标点', async ({ page }) => {
  await openExactHost(page);
  const results = await page.evaluate(() => {
    const host = document.querySelector('#host');
    const out = [];
    for (const mode of ['horizontal-tb', 'vertical-rl', 'vertical-lr', 'sideways-rl']) {
      for (const width of [110, 138.75]) {
        const p = document.createElement('p');
        p.innerHTML = '纵排下，<ruby>你<rt>にんきもの</rt></ruby>在看<ruby>山<rt>やま</rt></ruby>，山上的<ruby>树<rt>き</rt></ruby>也在看你。好久不见。';
        p.style.cssText = 'font-size:18.5px;line-height:1.6;padding-inline:2.0625px 3.875px;writing-mode:' + mode;
        p.style.inlineSize = width + 'px';
        host.replaceChildren(p);
        Katsuji.apply(host);
        const before = p.cloneNode(true);
        const ruby = p.querySelector('ruby');
        const options = { hanFallback: false, hangingPunctuation: width === 110 && { hangRight: 'all', hangLeft: true } };
        function read() {
          Katsuji.applyHangAvoidance(host, options);
          return alignment.liveEdges(p);
        }
        const first = read();
        const expected = alignment.rails(p).width - alignment.plainAdvance(p, '纵排下');
        const again = read();
        Katsuji.resetHangAdjustments(host);
        out.push({ mode, width, first, again, expected, restored: p.isEqualNode(before) && ruby === p.querySelector('ruby') });
      }
    }
    return out;
  });
  expect(results).toHaveLength(8);
  for (const { mode, width, first, again, expected, restored } of results) {
    const key = mode + ' ' + width;
    expect(first.length, key).toBeGreaterThan(1);
    expect(first.map(row => row.text).join(''), key).toBe('纵排下，你在看山，山上的树也在看你。好久不见。');
    if (width === 110) {
      expect(first[0], key).toMatchObject({ text: '纵排下，', hang: true, checked: true });
      expect(first[1].text, key).toMatch(/^你/);
      requireEdge(first[0].gap, key + ' 正文', expected);
      requireEdge(first[0].edge, key + ' 逗号', expected);
    }
    expect(again.map(row => row.text), key).toEqual(first.map(row => row.text));
    expect(restored, key).toBe(true);
  }
});

test('调整后落到行尾的标点缝要清空，余量分给实际仍在行内的缝', async ({ page }) => {
  await openExactHost(page);
  const results = await page.evaluate(() => {
    const host = document.querySelector('#host');
    const out = [];
    for (const mode of ['horizontal-tb', 'vertical-rl', 'vertical-lr', 'sideways-rl', 'sideways-lr']) {
      for (const width of [110, 128.125, 138, 148, 157.25]) {
        const p = document.createElement('p');
        p.innerHTML = ' <span>风起</span>，\n <em>云涌</em>，\n <span>风雨</span>，果如其言。\n 疾风劲草，何其壮哉。';
        p.style.cssText = 'font-size:18.5px;line-height:1.6;padding-inline:2.0625px 3.875px;writing-mode:' + mode;
        p.style.inlineSize = width + 'px';
        host.replaceChildren(p);
        Katsuji.apply(host);
        const before = p.cloneNode(true);
        Katsuji.applyHangAvoidance(host, { hangingPunctuation: false, hanFallback: false });
        const rows = alignment.liveEdges(p);
        const marks = [...p.querySelectorAll('.ts-gap')];
        // Follow each punctuation mark in source order. A different font
        // or a visible source space can move the second comma mid-line.
        const ends = [];
        let index = 0;
        for (const row of rows) {
          index += (row.text.match(/[，。]/gu) || []).length;
          if (!row.checked || !/[，。]$/u.test(row.text)) continue;
          const gap = getComputedStyle(marks[index - 1]);
          ends.push({ text: row.text, padding: parseFloat(gap.paddingInlineStart),
            margin: parseFloat(gap.marginInlineStart) });
        }
        if (marks.length !== index) throw Error('每个句读应有一条后缝');
        Katsuji.resetHangAdjustments(host);
        out.push({ mode, width, rows, ends, restored: p.isEqualNode(before) });
      }
    }
    return out;
  });
  expect(results).toHaveLength(25);
  const modes = new Set(results.map(row => row.mode));
  expect(modes.size).toBe(5);
  for (const mode of modes) {
    const first = results.filter(row => row.mode === mode).map(row => row.rows[0].text);
    expect(first, mode + ' 第二个逗号在行尾').toContain('风起，云涌，');
    expect(first.some(text => text.startsWith('风起，云涌，风')), mode + ' 第二个逗号在行内').toBe(true);
  }
  for (const { mode, width, rows, ends, restored } of results) {
    const key = mode + ' ' + width;
    expect(rows.map(row => row.text).join(''), key).toBe('风起，云涌，风雨，果如其言。疾风劲草，何其壮哉。');
    for (const { text, margin, padding } of ends) {
      requireEdge(margin, key + text + ' 行尾外边距');
      requireEdge(padding, key + text + ' 行尾内边距');
    }
    expect(rows.length, key).toBeGreaterThan(1);
    for (const { text, checked, gap, edge } of rows.slice(0, -1)) {
      expect(checked, key + text).toBe(true);
      requireEdge(gap, key + text + ' 正文');
      requireEdge(edge, key + text + ' 行尾');
    }
    expect(restored, key).toBe(true);
  }
});

test('末尾句号收回链接时，按装饰外沿居中或靠末端，跨硬断的外层只计本行装饰', async ({ page }) => {
  await openExactHost(page);
  const count = await page.evaluate(() => {
    const host = document.querySelector('#host');
    const { rails, plainAdvance, requireEdge } = alignment;
    const modes = ['horizontal-tb', 'vertical-rl', 'vertical-lr', 'sideways-rl', 'sideways-lr'];
    let checked = 0;
    for (const mode of modes) for (const align of ['center', 'end']) for (const zoom of [1, 0.875]) {
      for (const variant of ['end', 'hard', 'slice', 'clone']) {
        const p = document.createElement('p');
        host.replaceChildren(p);
        p.style.cssText = 'font:20px/36px sans-serif;box-sizing:content-box;text-align-last:start';
        Object.assign(p.style, { writingMode: mode, textAlign: align, zoom });
        const label = [mode, align, zoom, variant].join(' ');
        const link = '<a style="padding-inline-end:2px;border-inline-end:1px solid;margin-inline-end:1.75px">甲乙丙丁。</a>';
        const across = variant === 'clone' || variant === 'slice';
        const deco = across ? '-webkit-box-decoration-break:' + variant + ';box-decoration-break:' + variant : '';
        const extra = '<br>甲';
        p.innerHTML = '<span style="padding-inline-end:1.5px;margin-inline-end:1px;' + deco + '">' +
          link + (across ? extra : '') + '</span>' + (variant === 'hard' ? extra : '');
        p.style.inlineSize = (plainAdvance(p, '甲乙丙丁') + 12) + 'px';
        Katsuji.apply(host);
        const before = p.cloneNode(true);
        const a = p.querySelector('a');
        const outer = a.parentElement;
        const authored = alignment.authoredAlignment(p);
        Katsuji.applyHangAvoidance(host, {
          lineBreakStrategy: 'optimal', hanFallback: false, hangingPunctuation: { hangRight: 'stops' },
        });
        const plan = Katsuji.measurePlannedLines(p);
        const lines = Katsuji.measureBlockVisualLines(p).lines;
        const expected = variant === 'end' ? 1 : 2;
        if (plan.length !== expected || lines.length !== expected || p.querySelector('[data-ts-plan-break]')) {
          throw Error(label + ' 收回句号后多断了一行');
        }
        const rail = rails(p);
        const range = new Range();
        range.selectNodeContents(a.firstChild);
        const start = rail.leading(range.getBoundingClientRect());
        const style = getComputedStyle(outer);
        const clone = (style.boxDecorationBreak || style.webkitBoxDecorationBreak) === 'clone';
        const edge = !across || clone ? outer : a;
        const gap = rail.trailing(edge.getClientRects()[0]) - parseFloat(getComputedStyle(edge).marginInlineEnd);
        if (align === 'center' && !(start > 0.5)) throw Error(label + ' 没有居中');
        requireEdge(gap, label + ' 实际装饰外沿', align === 'center' ? start : 0);
        requireEdge(plan[0].renderedResidual, label + ' 计划行读数', gap);
        requireEdge(lines[0].renderedResidual, label + ' 实际行读数', gap);
        alignment.plannedEdges(p, plan, { label, ...authored, tightContents: true });
        Katsuji.resetHangAdjustments(host);
        if (!p.isEqualNode(before) || !p.contains(a)) throw Error(label + ' 未复原链接');
        checked++;
      }
    }
    return checked;
  });
  expect(count).toBe(80);
});
