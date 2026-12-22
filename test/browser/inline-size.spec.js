import { expect, test } from '@playwright/test';
import { openHost } from '../support/host.js';
import { cjkModes } from '../support/cjk-samples.js';

for (const mode of cjkModes) {
  test('整数 em 版心按整块定宽，保持外框、原字距和缩进 · ' + mode, async ({ page }) => {
    await openHost(page);
    const counts = await page.evaluate(async mode => {
      const host = document.getElementById('host');
      host.style.cssText = 'width:auto;writing-mode:' + mode;
      Katsuji.relaxBuiltinLineBreak(host);
      const text = '天地玄黃宇宙洪荒日月盈昃辰宿列張寒來暑往秋收冬藏';
      host.textContent = text;
      await document.fonts.ready;
      const { rails, requireEdge } = alignment;
      const counts = { seen: 0, live: 0, fixed: 0 };
      const cases = [
        [false, 160, 8.5, 8.5],
        [true, 160, 7, 10],
        [{ hangLeft: true, hangRight: 'none' }, 160, 10, 7],
        [{ hangLeft: true, hangRight: 'all' }, 140, 18.5, 18.5],
      ];
      for (const box of ['border-box', 'content-box']) for (const [hang, width, start, end] of cases) {
        const p = document.createElement('p');
        p.style.cssText = 'font:20px/1.6 "Songti SC",serif;box-sizing:' + box +
          ';padding-inline:3px 6px;border-inline:2px solid;inline-size:' + (box === 'border-box' ? 190 : 177) +
          'px;text-indent:1em;letter-spacing:normal';
        p.textContent = text;
        host.replaceChildren(p);
        Katsuji.apply(host);
        const original = p.cloneNode(true);
        const node = p.firstChild;
        const rect = p.getBoundingClientRect();
        const railBefore = rails(p);
        const outer = railBefore.size(rect);
        requireEdge(railBefore.width, '样本内容宽', 177);
        requireEdge(outer, '样本外框', 190);
        for (const strategy of ['auto', 'local', 'optimal']) {
          const options = { hangingPunctuation: hang, lineBreakStrategy: strategy, hanFallback: false };
          const name = [mode, box, hang, strategy].join(' ');
          Katsuji.applyHangAvoidance(host, options);
          const rail = rails(p);
          const outerAfter = p.getBoundingClientRect();
          requireEdge(rail.width, name + ' 正文框', width);
          requireEdge(rail.size(outerAfter), name + ' 外框', outer);
          requireEdge(-rail.leading(outerAfter), name + ' 起侧', start + 5);
          requireEdge(-rail.trailing(outerAfter), name + ' 末侧', end + 8);
          if (p.querySelector('[data-ts-plan-gap-kind="han"]')) throw Error(name + ' 汉字被撑开');
          const range = document.createRange();
          range.selectNodeContents(p);
          const lines = [...range.getClientRects()].filter(r => rail.size(r) > 0);
          const per = width / 20;
          if (lines.length !== Math.ceil((text.length + 1) / per)) throw Error(name + ' 分行错误');
          for (const [i, line] of lines.entries()) {
            requireEdge(rail.leading(line), name + ' 第' + i + '行起点', i ? 0 : 20);
            if (i < lines.length - 1) requireEdge(rail.trailing(line), name + ' 第' + i + '行终点');
          }
          const plan = Katsuji.measurePlannedLines(p);
          if (strategy === 'optimal') {
            if (plan.length !== lines.length) throw Error(name + ' 断点与实排不符');
            for (const [i, line] of plan.entries()) requireEdge(line.target, name + ' 目标宽', width - (i ? 0 : 20));
            counts.fixed++;
          } else counts.live++;
          counts.seen++;
        }
        Katsuji.resetHangAdjustments(host);
        if (!original.isEqualNode(p) || p.firstChild !== node) throw Error('版心复位改变原文');
      }
      return counts;
    }, mode);
    expect(counts).toEqual({ seen: 24, fixed: 8, live: 16 });
  });

  test('小数字号、百分比、缩放和边框下的整格行长与实排断点 · ' + mode, async ({ page }) => {
    await openHost(page);
    const count = await page.evaluate(mode => {
      const host = document.querySelector('#host');
      const { rails, requireEdge } = alignment;
      const styles = [
        'box-sizing:border-box;inline-size:273.8px;padding-inline:3.125px 3.875px;border-inline:1.5px solid',
        'box-sizing:content-box;inline-size:97%;padding-inline:2.25% 1%;border-inline:1.5px solid',
        'inline-size:auto;padding-inline:calc(3% + 1.3px) 1.5%;border-inline:2px solid',
        'inline-size:12em',
        'inline-size:12.5em',
      ];
      let count = 0;
      for (const zoom of [0.8, 1, 1.125, 1.25]) for (const size of [18.5, 21.6]) {
        host.style.cssText = 'writing-mode:' + mode + ';width:auto;inline-size:292.125px;zoom:' + zoom;
        for (const style of styles) for (const sides of [0, 1, 2]) {
          const label = [mode, zoom, size, sides, style].join(' ');
          const p = document.createElement('p');
          p.style.cssText = 'font:' + size + 'px/1.6 Georgia,serif;' + style;
          p.innerHTML = '春风，AV To office 秋月，山水与文字，轻舟已过万重山。';
          host.replaceChildren(p);
          Katsuji.apply(host);
          const before = p.cloneNode(true);
          const original = rails(p);
          const outer = original.size(p.getBoundingClientRect());
          const em = parseFloat(getComputedStyle(p).fontSize);
          const nominal = style === 'inline-size:12em' ? 12 : style === 'inline-size:12.5em' ? 12.5 : original.width / em;
          const expected = Math.floor(nominal - sides / 2) * em;
          const hangingPunctuation = sides === 2 ? { hangRight: 'all', hangLeft: true } : sides === 1;
          Katsuji.applyHangAvoidance(host, { hangingPunctuation, hanFallback: false });
          const rail = rails(p);
          requireEdge(rail.width, label + ' 版心', expected);
          requireEdge(rail.size(p.getBoundingClientRect()), label + ' 外框', outer);
          const visual = Katsuji.measureBlockVisualLines(p).lines;
          const plan = Katsuji.measurePlannedLines(p);
          const text = rows => rows.map(line => line.text.replace(/\s/gu, '')).join('/');
          if (plan.length < 2 || text(visual) !== text(plan)) throw Error(label + ' 意外换行');
          for (const row of alignment.plannedEdges(p, plan, { label, tightContents: true })) {
            requireEdge(visual[row.i].renderedResidual, label + ' 余量读数', row.actual, 0.03125);
          }
          Katsuji.resetHangAdjustments(host);
          if (!p.isEqualNode(before)) throw Error(label + ' 复位后版心改变');
          count++;
        }
      }
      return count;
    }, mode);
    expect(count).toBe(120);
  });
}

test('取整只约束正文框，苹方、宋体和作者字距按实际字宽排满可容纳的字并报告真实余量', async ({ page }) => {
  await openHost(page);
  const result = await page.evaluate(async modes => {
    const host = document.querySelector('#host');
    const text = '天地玄黃宇宙洪荒日月盈昃辰宿列張寒來暑往秋收冬藏';
    const { rails, plainAdvance, requireEdge } = alignment;
    host.textContent = text;
    await document.fonts.ready;
    Katsuji.relaxBuiltinLineBreak(host);
    const results = [];
    const profiles = [
      [20, '"PingFang SC",sans-serif', 'normal', 177, 160, 20],
      [20, '"PingFang SC",sans-serif', '1px', 177, 160, 20],
      [16, '"PingFang SC",sans-serif', 'normal', 98.5, 96, 0],
      [16, '"Songti SC",serif', 'normal', 98.5, 96, 0],
    ];
    for (const mode of modes) for (const [size, family, spacing, width, frame, first] of profiles) {
      const p = document.createElement('p');
      host.style.cssText = 'width:auto;writing-mode:' + mode;
      p.style.cssText = `font:${size}px/1.6 ${family};inline-size:${width}px;` +
        `text-indent:${first}px;letter-spacing:${spacing}`;
      p.textContent = text;
      host.replaceChildren(p);
      // Measure an unmodified copy before either stage can alter the advance.
      await document.fonts.ready;
      const native = Array.from({ length: 10 }, (_, i) => i ? plainAdvance(p, text.slice(0, i)) : 0);
      Katsuji.apply(host);
      const before = p.cloneNode(true);
      for (const strategy of ['auto', 'optimal']) {
        const id = [mode, size, family, spacing, strategy].join(' ');
        Katsuji.applyHangAvoidance(host, { lineBreakStrategy: strategy, hanFallback: false });
        const rail = rails(p);
        requireEdge(rail.width, id + ' 框宽', frame);
        requireEdge(plainAdvance(p, text.slice(0, 9)), id + ' 独立量宽', native[9]);
        const lines = Katsuji.measureBlockVisualLines(p).lines;
        if (lines.map(line => line.text).join('') !== text) throw Error(id + ' 原文分行错误');
        const rows = alignment.physicalRows(p, lines);
        if (rows.length < 3) throw Error(id + ' 缺少软断行');
        for (const [i, row] of rows.entries()) {
          const indent = i ? 0 : first;
          requireEdge(row.start, id + ' 行首', indent);
          const n = row.text.length;
          const available = frame - indent;
          if (!n || n >= 9 || native[n] > available + 0.03) throw Error(id + ' 排入过多或过少的字');
          const remaining = available - native[n];
          requireEdge(row.gap, id + ' 字形末端', remaining);
          if (i + 1 === rows.length) continue;
          if (native[n + 1] <= available) throw Error(id + ' 还能再排一个字');
          requireEdge(lines[i].renderedResidual, id + ' 余量读数', row.gap, 0.03125);
          if (!i) results.push({ spacing, actual: row.gap });
        }
        Katsuji.resetHangAdjustments(host);
        if (!p.isEqualNode(before)) throw Error(id + ' 原文改变');
      }
    }
    return results;
  }, cjkModes);
  expect(result).toHaveLength(cjkModes.length * 8);
  // A known shortfall must stay measurable even on fonts without optical spacing.
  for (const row of result) if (row.spacing === '1px') expect(row.actual).toBeGreaterThan(1);
});

test('假名的字偶距也按整串实测，保留作者的 font-kerning 与真实行尾余量', async ({ page }) => {
  await openHost(page);
  await page.evaluate(async modes => {
    const host = document.querySelector('#host');
    const prefix = 'きのページに';
    for (const mode of modes) for (const kerning of ['normal', 'none']) {
      host.style.cssText = 'width:auto;writing-mode:' + mode;
      const p = document.createElement('p');
      p.style.cssText = 'font:16px/1.6 "PingFang SC",sans-serif;text-indent:0;font-kerning:' + kerning;
      p.textContent = prefix + '秋風が吹く';
      host.replaceChildren(p);
      await document.fonts.ready;
      const native = alignment.plainAdvance(p, prefix);
      const original = getComputedStyle(p).fontKerning;
      p.style.inlineSize = (native + 4) + 'px';
      Katsuji.apply(host);
      const saved = p.cloneNode(true);
      for (const strategy of ['auto', 'optimal']) {
        const key = [mode, kerning, strategy].join(' ');
        Katsuji.applyHangAvoidance(host, {
          lineBreakStrategy: strategy, snapToEm: false, hanFallback: false, hangingPunctuation: false,
        });
        const lines = Katsuji.measureBlockVisualLines(p).lines;
        const [first] = alignment.physicalRows(p, lines);
        if (first.text !== prefix || getComputedStyle(p).fontKerning !== original) {
          throw Error(key + ' 字偶距或断点改变 ' + first.text);
        }
        const expected = alignment.rails(p).width - native;
        alignment.requireEdge(first.start, key + ' 行首');
        alignment.requireEdge(first.gap, key + ' 行尾', expected);
        alignment.requireEdge(lines[0].renderedResidual, key + ' 余量读数', expected);
        Katsuji.resetHangAdjustments(host);
        if (!p.isEqualNode(saved)) throw Error(key + ' 复位失败');
      }
    }
  }, cjkModes);
});

test('默认、全局、单次和单步的取整开关可反复覆盖，重排从作者的原始宽度开始', async ({ page }) => {
  await openHost(page);
  const widths = await page.evaluate(() => {
    const host = document.querySelector('#host');
    host.style.cssText = 'width:270px;font:21px/1.8 "Times New Roman","Hiragino Mincho ProN",serif';
    host.innerHTML = '<p>空白は字間に無造作に入れず、読み手の視線を静かに導く。</p>';
    const p = host.firstChild;
    Katsuji.apply(host);
    const source = p.cloneNode(true);
    const widths = [];
    const measure = (options, stepped = false) => {
      const settings = { hangingPunctuation: true, hanFallback: false, ...options };
      if (stepped) {
        for (let i = 0; Katsuji.stepHangAvoidance(host, settings); i++) {
          if (i > 12) throw Error('单步没有结束');
        }
      } else Katsuji.applyHangAvoidance(host, settings);
      const rail = alignment.rails(p);
      const range = document.createRange();
      range.selectNodeContents(p.firstChild);
      const [r] = range.getClientRects();
      alignment.requireEdge(rail.leading(r), '首行起边');
      widths.push([rail.width, rail.size(r), rail.trailing(r)]);
    };
    measure();
    measure({ snapToEm: false });
    measure({ hang: { snapToEm: false } });
    measure({ hang: { snapToEm: false }, snapToEm: true }, true);
    Katsuji.setHangConfig({ snapToEm: false });
    measure();
    measure({ snapToEm: true });
    measure();
    Katsuji.setHangConfig({ snapToEm: true });
    measure();
    host.style.width = '288px';
    Katsuji.applyHangAvoidance(host);
    widths.push([alignment.rails(p).width, p.offsetWidth]);
    Katsuji.resetHangAdjustments(host);
    if (!p.isEqualNode(source)) throw Error('作者内边距未复位');
    return widths;
  });
  expect(widths).toEqual([[252, 252, 0], [249, 231, 18], [249, 231, 18], [252, 252, 0],
    [249, 231, 18], [252, 252, 0], [249, 231, 18], [252, 252, 0], [273, 288]]);
});

test('无法留沟的极窄栏和作者限宽不被撑大或清零，下一段仍能悬挂', async ({ page }) => {
  await openHost(page);
  const count = await page.evaluate(modes => {
    const host = document.querySelector('#host');
    const { rails, requireEdge } = alignment;
    let count = 0;
    for (const mode of modes) for (const lineBreakStrategy of ['auto', 'optimal']) {
      host.style.cssText = 'writing-mode:' + mode + ';width:auto;font:20px/1.6 "Songti SC",serif';
      host.innerHTML = '<p style="box-sizing:border-box;inline-size:18px">春</p>' +
        '<p style="box-sizing:content-box;inline-size:28px">春。</p>' +
        '<p style="box-sizing:content-box;inline-size:103px;min-inline-size:103px!important">天地玄黃。</p>' +
        '<p style="box-sizing:border-box;inline-size:100px">天地玄黃。</p>';
      Katsuji.apply(host);
      Katsuji.relaxBuiltinLineBreak(host);
      const original = host.cloneNode(true);
      const paragraphs = [...host.children];
      const outer = paragraphs.map(p => rails(p).size(p.getBoundingClientRect()));
      const hangingPunctuation = { hangRight: 'all', hangLeft: true };
      Katsuji.applyHangAvoidance(host, { lineBreakStrategy, hangingPunctuation, hanFallback: false });
      for (const [i, p] of paragraphs.entries()) {
        const id = [mode, lineBreakStrategy, i].join(' ');
        const rail = rails(p);
        requireEdge(rail.size(p.getBoundingClientRect()), id + ' 外框', outer[i]);
        requireEdge(rail.width, id + ' 正文框', [18, 28, 103, 80][i]);
        if (i >= 2) {
          const range = document.createRange();
          const stop = p.querySelector('.ts-half-punct,[data-ts-plan-punct]');
          if (Katsuji.measureBlockVisualLines(p).lines.length !== 1) throw Error(id + ' 误断行');
          range.setStart(p.firstChild, 0);
          range.setEnd(p.firstChild, 4);
          const target = i === 3 ? 0 : 23;
          requireEdge(rail.trailing(range.getBoundingClientRect()), id + ' 正文末字', target);
          if (stop) range.selectNode(stop);
          else {
            range.setEnd(p.firstChild, 5);
            range.setStart(p.firstChild, 4);
          }
          requireEdge(rail.hanging(range.getClientRects()[0]), id + ' 句号起边', target);
        }
        count++;
      }
      Katsuji.resetHangAdjustments(host);
      if (!host.isEqualNode(original)) throw Error(mode + ' 复位改变作者样式');
    }
    return count;
  }, cjkModes);
  expect(count).toBe(40);
});

test('初排跨行的代码片段按不折行的实宽留沟，不能用两行的外接框取消悬挂', async ({ page }) => {
  await openHost(page);
  const checks = await page.evaluate(async modes => {
    const host = document.querySelector('#host');
    const { rails, requireEdge } = alignment;
    const seen = [];
    for (const mode of modes) for (const tag of ['code', 'kbd', 'samp']) {
      const name = mode + ' ' + tag;
      host.style.cssText = 'writing-mode:' + mode + ';width:auto;font:20px/1.6 "Songti SC",serif';
      const p = document.createElement('p');
      p.style.cssText = 'margin:0;line-break:anywhere;inline-size:205px';
      p.innerHTML = '甲乙丙丁戊己庚辛壬<' + tag + ' style="font:inherit">天地玄黃</' + tag + '>宇宙洪荒春。秋冬';
      host.replaceChildren(p);
      await document.fonts.ready;
      Katsuji.apply(host);
      const code = p.querySelector(tag);
      const original = p.cloneNode(true);
      const union = rails(p).size(code.getBoundingClientRect());
      if (code.getClientRects().length < 2 || union <= 195) throw Error(name + ' 缺少跨行的初排 ' + union);
      Katsuji.applyHangAvoidance(host, {
        hangingPunctuation: { hangRight: 'stops' }, hanFallback: false, lineBreakStrategy: 'optimal',
      });
      const rail = rails(p);
      requireEdge(rail.size(p.getBoundingClientRect()), name + ' 外框', 205);
      requireEdge(rail.width, name + ' 正文框', 180);
      const lines = Katsuji.measurePlannedLines(p);
      const rows = alignment.plannedEdges(p, lines, { hangStops: true, flush: true, tightContents: true });
      if (code.getClientRects().length !== 1 || !rows[1]?.hang || rows[1].text !== '天地玄黃宇宙洪荒春。') {
        throw Error(name + ' 字组或悬挂不符 ' + JSON.stringify(rows));
      }
      Katsuji.resetHangAdjustments(host);
      if (code !== p.querySelector(tag) || !p.isEqualNode(original)) throw Error(name + ' 未还原原文');
      seen.push(name);
    }
    return seen;
  }, cjkModes);
  expect(checks).toHaveLength(3 * cjkModes.length);
});

test('组内重新启用折行也不能拆字组，contents 没有外盒仍要按内容取回余量', async ({ page }) => {
  await openHost(page);
  const count = await page.evaluate(async modes => {
    const host = document.querySelector('#host');
    const { rails, requireEdge } = alignment;
    let count = 0;
    for (const mode of modes) for (const lineBreakStrategy of ['auto', 'optimal']) {
      host.style.cssText = 'writing-mode:' + mode + ';width:auto;font:20px/1.6 "Songti SC",serif';
      for (const [tag, style, text, target] of [
        ['code', '', '天地玄黃', 180],
        ['span', 'white-space:nowrap', '天地玄黃', 180],
        ['samp', 'display:contents;font-size:21px', '天地玄黃宇宙雨露春', 189],
      ]) {
        const name = [mode, lineBreakStrategy, tag].join(' ');
        const p = document.createElement('p');
        p.style.cssText = 'margin:0;line-break:anywhere;inline-size:205px';
        p.innerHTML = '甲乙丙丁戊己庚辛壬<' + tag + ' style="font:inherit;' + style + '">' +
          '<i style="font-style:normal;white-space:normal!important">' + text + '</i></' + tag + '>宇宙洪荒春。秋冬';
        host.replaceChildren(p);
        await document.fonts.ready;
        Katsuji.apply(host);
        const node = p.querySelector('i');
        const saved = p.cloneNode(true);
        Katsuji.applyHangAvoidance(host, {
          hangingPunctuation: { hangRight: 'stops' }, lineBreakStrategy, hanFallback: false,
        });
        requireEdge(rails(p).width, name + ' 正文框', target);
        if (node.getClientRects().length !== 1) throw Error(name + ' 不可拆分组跨行');
        const lines = Katsuji.measurePlannedLines(p);
        const visual = Katsuji.measureBlockVisualLines(p).lines;
        const rows = lines.length ? alignment.plannedEdges(p, lines, { hangStops: true, tightContents: true }) :
          alignment.liveEdges(p, visual);
        if (!visual[1]?.text.startsWith(text)) throw Error(name + ' 实排拆开了原文');
        const row = rows[1];
        if (target === 180 && !row.hang) throw Error(name + ' 句号留在正文框内');
        requireEdge(row.start, name + ' 字组起边');
        requireEdge(lines.length ? row.actual : row.edge, name + ' 字组所在行末边');
        Katsuji.resetHangAdjustments(host);
        if (node !== p.querySelector('i') || !p.isEqualNode(saved)) throw Error(name + ' 未还原子节点样式');
        count++;
      }
    }
    return count;
  }, cjkModes);
  expect(count).toBe(6 * cjkModes.length);
});

test('单个大字、不可拆分的连续文字和行内盒都按原文实宽取回余量', async ({ page }) => {
  await openHost(page);
  const count = await page.evaluate(modes => {
    const host = document.querySelector('#host');
    const { rails, requireEdge } = alignment;
    let count = 0;
    for (const mode of modes) for (const lineBreakStrategy of ['auto', 'optimal']) {
      host.style.cssText = 'writing-mode:' + mode + ';width:auto;font:16px/1.5 "Songti SC",serif';
      for (const html of [
        '<span style="font-size:84px">春</span>',
        '<span style="font-size:42px;white-space:nowrap">春<i style="font-style:normal">日</i></span>',
        '<span style="display:inline-block;inline-size:84px">日</span>',
      ]) {
        const name = [mode, lineBreakStrategy, html].join(' ');
        const p = document.createElement('p');
        p.style.cssText = 'inline-size:98.5px;box-sizing:content-box;margin:0';
        p.innerHTML = html;
        host.replaceChildren(p);
        Katsuji.apply(host);
        const node = p.firstElementChild;
        const original = p.cloneNode(true);
        const natural = rails(p).size(node.getBoundingClientRect());
        if (!(natural > 80 && natural < 90.5)) throw Error(name + ' 需要原框可容纳的大字');
        const options = { hangingPunctuation: true, hanFallback: false, lineBreakStrategy };
        Katsuji.applyHangAvoidance(host, options);
        const rail = rails(p);
        requireEdge(rail.size(p.getBoundingClientRect()), name + ' 外框', 98.5);
        requireEdge(rail.width, name + ' 需要的实际行长', natural);
        const box = node.getBoundingClientRect();
        requireEdge(rail.leading(box), name + ' 首边');
        requireEdge(rail.trailing(box), name + ' 末边');
        if (Katsuji.measureBlockVisualLines(p).lines.length !== 1) throw Error(name + ' 分开了不可拆分组');
        Katsuji.resetHangAdjustments(host);
        if (!p.isEqualNode(original) || p.firstElementChild !== node) throw Error(name + ' 复位改变了原文');
        count++;
      }
    }
    return count;
  }, cjkModes);
  expect(count).toBe(30);
});

test('作者在排版后改动行长、内边距和无关样式，重排和复位都以新声明为准', async ({ page }) => {
  await openHost(page);
  const result = await page.evaluate(() => {
    const host = document.querySelector('#host');
    host.innerHTML = '<p style="font:20px/1.5 serif;inline-size:177px!important;padding-inline:4px 3px">春风与文字，AV To 秋月。</p>';
    const p = host.querySelector('p');
    Katsuji.apply(host);
    const options = { hangingPunctuation: true, hanFallback: false };
    const values = [];
    for (const width of [177, 221, 183]) {
      if (width !== 177) {
        p.style.setProperty('inline-size', width + 'px', 'important');
        p.style.paddingInlineStart = '5px';
        p.style.color = 'green';
      }
      Katsuji.applyHangAvoidance(host, options);
      values.push([alignment.rails(p).width, p.getBoundingClientRect().width]);
    }
    Katsuji.resetHangAdjustments(host);
    return {
      values, size: p.style.inlineSize, priority: p.style.getPropertyPriority('inline-size'),
      start: p.style.paddingInlineStart, end: p.style.paddingInlineEnd, color: p.style.color,
    };
  });
  expect(result).toEqual({
    values: [[160, 184], [200, 229], [160, 191]], size: '183px', priority: 'important',
    start: '5px', end: '3px', color: 'green',
  });
});
