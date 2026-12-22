import { requireEdge } from '../support/alignment.js';
import { test, expect } from '@playwright/test';
import { openExactHost, openHost } from '../support/host.js';

test('竖排不挂句号时，能收进句号就不把前面的宽注音整组推走', async ({ page }) => {
  await openExactHost(page);
  const observed = await page.evaluate(async () => {
    const host = document.querySelector('#host');
    host.removeAttribute('id');
    const p = document.createElement('p');
    host.replaceChildren(p);
    Katsuji.setPunctConfig({ punctAlign: 'corner' });
    p.style.cssText = 'margin:0;box-sizing:border-box;inline-size:123.75px;text-indent:1em';
    p.innerHTML = '今日<ruby jukugo>承<rt>うけたまわ</rt>知<rt>し</rt></ruby>。前人如此記載：「和歌のこと。」次の一行。';
    const ruby = p.querySelector('ruby');
    const first = [];
    for (const mode of ['vertical-rl', 'vertical-lr']) {
      host.style.cssText = 'font:18.5px/1.5 "PingFang SC",sans-serif;writing-mode:' + mode;
      await document.fonts.ready;
      Katsuji.apply(host);
      const saved = p.cloneNode(true);
      Katsuji.applyHangAvoidance(host, {
        lineBreakStrategy: 'optimal', hangingPunctuation: false, hanFallback: false,
      });
      const visual = Katsuji.measureBlockVisualLines(p).lines;
      const plan = Katsuji.measurePlannedLines(p);
      const physical = alignment.physicalRows(p, visual);
      const edges = alignment.plannedEdges(p, plan, { label: mode, tightContents: true });
      if (plan.length !== physical.length || physical.some((row, i) => row.text !== plan[i].text)) {
        throw Error(mode + ' 宽注音意外换行');
      }
      first.push(physical[0].text);
      alignment.requireEdge(edges[0].actual, mode + ' 句号外沿');
      const cell = p.querySelector('[data-ts-plan-punct]');
      const box = cell.getBoundingClientRect(), full = cell.firstElementChild.getBoundingClientRect();
      if (box.height >= full.height || box.height < full.height / 2 - 0.05) throw Error(mode + ' 句号收窄量错误');
      alignment.requireEdge(alignment.rails(p).trailing(box), mode + ' 句号须留在正文框内');
      Katsuji.resetHangAdjustments(host);
      if (p.querySelector('ruby') !== ruby || !p.isEqualNode(saved)) throw Error('注音或底字未复位');
    }
    return first;
  });
  expect(observed).toEqual(['今日承知。', '今日承知。']);
});

test('固定断点时宽注音不能借两侧空隙后又在底字前另起一行', async ({ page }) => {
  await openExactHost(page);
  const count = await page.evaluate(async () => {
    const host = document.querySelector('#host');
    const p = document.createElement('p');
    host.replaceChildren(p);
    Katsuji.setPunctConfig({ punctAlign: 'center', rotateColon: true });
    let checked = 0;
    for (const mode of ['horizontal-tb', 'vertical-rl', 'vertical-lr', 'sideways-rl', 'sideways-lr']) {
      host.style.cssText = 'font:18.5px/1.5 "PingFang SC",sans-serif;writing-mode:' + mode;
      p.style.cssText = 'margin:0;box-sizing:border-box;text-indent:1em';
      p.innerHTML = '今日<ruby jukugo>承<rt>うけたまわ</rt>知<rt>し</rt></ruby>。前人如此記載：「和歌のこと。」次の一行。';
      const original = [...p.querySelectorAll('ruby, rt')];
      await document.fonts.ready;
      Katsuji.apply(host);
      for (const width of [123.75, 125.25, 129.5, 168.25]) {
        p.style.inlineSize = width + 'px';
        const saved = p.cloneNode(true);
        const key = mode + ' ' + width;
        Katsuji.applyHangAvoidance(host, {
          lineBreakStrategy: 'optimal', hangingPunctuation: { hangRight: 'stops' }, hanFallback: false,
        });
        const planned = Katsuji.measurePlannedLines(p);
        const visual = Katsuji.measureBlockVisualLines(p).lines;
        const physical = alignment.physicalRows(p, visual);
        if (planned.length < 2 || physical.length !== planned.length ||
            physical.some((row, i) => row.text !== planned[i].text)) {
          throw Error(key + ' ' + planned.map(r => r.text).join('/') + ' 实际 ' + physical.map(r => r.text).join('/'));
        }
        alignment.plannedEdges(p, planned, { tightContents: true, label: key });
        if (p.querySelector('[data-ts-plan-gap-kind="han"]')) throw Error(key + ' 汉字间补白');
        Katsuji.resetHangAdjustments(host);
        if (!p.isEqualNode(saved) || original.some((node, i) => p.querySelectorAll('ruby,rt')[i] !== node)) {
          throw Error(key + ' 复位没有还原原始注音');
        }
        checked++;
      }
    }
    return checked;
  });
  expect(count).toBe(20);
});

test('熟语合注变宽时从合法边界退行，悬挂句号不能掩盖底字越线', async ({ page }) => {
  await openHost(page);
  const failures = await page.evaluate(async () => {
    const host = document.querySelector('#host');
    host.removeAttribute('id');
    const style = document.createElement('style');
    style.textContent = '.enlarge jukugo ruby[jukugo] { font-size: 1.4em }';
    document.head.append(style);
    const errors = [];
    const bases = '一期一会';
    const readings = ['いち', 'ご', 'いち', 'え'];
    const original = [...bases].map((ch, i) => '<ruby>' + ch + '<rt>' + readings[i] + '</rt></ruby>').join('');
    Katsuji.setPunctConfig({ punctAlign: 'center', rotateColon: true });
    for (const mode of ['horizontal-tb', 'vertical-rl', 'vertical-lr', 'sideways-rl', 'sideways-lr']) {
      for (const [size, enlarge, align = 'start'] of [
        [18.5, false], [20, false], [20, true], [20, true, 'center'], [20, true, 'end'],
      ]) {
        host.style.cssText = 'font:' + size + 'px/1.5 PingFang SC,sans-serif;writing-mode:' + mode;
        host.classList.toggle('enlarge', enlarge);
        const p = document.createElement('p');
        p.style.cssText = 'margin:0;inline-size:5em;box-sizing:border-box';
        p.style.textAlign = align;
        p.innerHTML = '<jukugo>' + original + '</jukugo>。相會之後又見故人。';
        host.replaceChildren(p);
        await document.fonts.ready;
        Katsuji.apply(host);
        const before = p.cloneNode(true);
        const authored = alignment.authoredAlignment(p);
        const nodes = [...p.querySelectorAll('ruby')];
        // Independently shape every candidate prefix in the same author styles.
        const probe = p.cloneNode(false);
        probe.style.cssText = 'position:absolute;visibility:hidden;white-space:nowrap;inline-size:20em';
        p.after(probe);
        const advances = (separate) => [...bases].map((_, i) => {
          const text = bases.slice(0, i + 1);
          const base = separate && i ? [...text].map(c => '<ruby style="display:inline">' + c + '</ruby>').join('') : text;
          probe.innerHTML = '<jukugo><ruby' + (i ? ' jukugo' : '') + '>' + base +
            '<rt>' + readings.slice(0, i + 1).join('') + '</rt></ruby></jukugo>';
          return alignment.rails(probe).size(probe.querySelector('ruby').getBoundingClientRect());
        });
        const flat = advances(false);
        const retained = advances(true);
        probe.remove();
        for (const [snapToEm, step, lineBreakStrategy] of [[true, false, 'auto'], [false, true, 'local'], [true, false, 'optimal']]) {
          const key = [mode, size, enlarge, align, snapToEm, lineBreakStrategy].join(' ');
          const options = { snapToEm, lineBreakStrategy, hanFallback: false, hangingPunctuation: { hangRight: 'stops' } };
          if (step) {
            let n = 0;
            while (Katsuji.stepHangAvoidance(host, options)) if (++n > 15) throw Error('逐行排版没有结束');
          } else Katsuji.applyHangAvoidance(host, options);
          const rail = alignment.rails(p);
          const plan = Katsuji.measurePlannedLines(p);
          const visual = Katsuji.measureBlockVisualLines(p).lines;
          if (plan.length) alignment.plannedEdges(p, plan, { tightContents: true, label: key, ...authored });
          else alignment.liveEdges(p, visual);
          const widths = flat.map((width, i) => plan.length || width > rail.width + 0.01 ? retained[i] : width);
          const expected = widths.findLastIndex(width => width <= rail.width + 0.01) + 1;
          const first = p.querySelector('jukugo ruby');
          const rect = first.getBoundingClientRect();
          const text = visual.map(row => row.text);
          const count = text[0].replace(/。$/, '').length;
          const start = (rail.width - widths[count - 1]) * (align === 'end' ? 1 : align === 'center' ? 0.5 : 0);
          for (const ruby of p.querySelectorAll('ruby[data-ts-jukugo-merged]')) {
            if (ruby.getClientRects().length !== 1) throw Error(key + ' 合注被折到多行');
          }
          if (count === text[0].length) alignment.requireEdge(visual[0].charWidthPx, key + ' 合注宽', rail.size(rect));
          if (count > expected || (!plan.length && count !== expected) ||
              text.join('') !== bases + '。相會之後又見故人。' || text.some(row => row.startsWith('。')) ||
              visual.some((row, i) => (row.renderedResidual != null || i + 1 < visual.length) &&
                !(Number.isFinite(row.renderedResidual) && row.renderedResidual > -0.05)) ||
              !(Math.abs(rail.leading(rect) - start) < 0.05) || !(rail.leading(rect) > -0.05 && rail.trailing(rect) > -0.05) ||
              !(Math.abs(rail.size(rect) - widths[count - 1]) < 0.05)) {
            errors.push({ key, text, expected, widths, rail: rail.width, gap: rail.trailing(rect) });
          }
          Katsuji.resetHangAdjustments(host);
          if (!p.isEqualNode(before) || nodes.some((node, i) => p.querySelectorAll('ruby')[i] !== node)) {
            throw Error(key + ' 复位未能还原原节点');
          }
        }
      }
    }
    return errors;
  });
  expect(failures).toEqual([]);
});

test('合注整盒掉进下一行不能算作原行装得下，保留能容纳的底字', async ({ page }) => {
  await openHost(page);
  const failures = await page.evaluate(async () => {
    const host = document.querySelector('#host');
    host.removeAttribute('id');
    const style = document.createElement('style');
    style.textContent = '.enlarge jukugo > ruby[jukugo] { font-size: 1.4em }';
    document.head.append(style);
    const errors = [];
    const readings = ['いち', 'ご', 'いち', 'え'];
    const original = [...'一期一会'].map((c, i) => '<ruby>' + c + '<rt>' + readings[i] + '</rt></ruby>').join('');
    for (const mode of ['vertical-rl', 'vertical-lr', 'horizontal-tb', 'sideways-rl', 'sideways-lr']) {
      for (const [size, width, enlarge] of [[17.5, 130.75, false], [21.6, 156.25, false], [20, 144, true]]) {
        host.classList.toggle('enlarge', enlarge);
        host.style.cssText = 'font:' + size + 'px/1.5 "PingFang SC",sans-serif;writing-mode:' + mode;
        const p = document.createElement('p');
        p.style.cssText = 'margin:0;box-sizing:border-box;inline-size:' + width + 'px;text-indent:' + (enlarge ? 0 : '1em');
        p.innerHTML = (enlarge ? '' : '序<ruby>漢<rt>かんかんかん</rt></ruby>') +
          '字，<jukugo>' + original + '</jukugo>。相會之後又見故人。';
        host.replaceChildren(p);
        await document.fonts.ready;
        Katsuji.apply(host);
        const saved = p.cloneNode(true);
        const nodes = [...p.querySelectorAll('ruby')];
        for (const step of [false, true]) {
          const key = [mode, size, enlarge, step].join(' ');
          const options = { hanFallback: false, hangingPunctuation: { hangLeft: true, hangRight: 'all' } };
          if (step) {
            let n = 0;
            while (Katsuji.stepHangAvoidance(host, options)) if (++n > 12) throw Error(key + ' 逐步排版未结束');
          } else Katsuji.applyHangAvoidance(host, options);
          const lines = Katsuji.measureBlockVisualLines(p).lines;
          const rows = alignment.physicalRows(p, lines);
          const i = rows.findIndex(row => row.text.includes('字，'));
          const row = rows[i];
          if (!row) throw Error(key + ' 遗失正文');
          if (row.text.startsWith('字，')) {
            // The enlarged group fits by itself but not after the comma.
            // Even in that case at least two bases fit beside the prefix.
            if (!row.text.startsWith('字，一期') || (enlarge && row.text.includes('一期一会'))) {
              errors.push([key, rows.map(r => r.text), row.gap]);
            } else {
              alignment.requireEdge(row.gap, key + ' 末字');
              alignment.requireEdge(lines[i].renderedResidual, key + ' 合注行尾');
            }
          } else if (enlarge) throw Error(key + ' 缺少指定行首');
          Katsuji.resetHangAdjustments(host);
          if (!p.isEqualNode(saved) || nodes.some((node, i) => p.querySelectorAll('ruby')[i] !== node)) {
            throw Error(key + ' 原始注音未复位');
          }
        }
      }
    }
    return errors;
  });
  expect(failures).toEqual([]);
});

test('注音隔离盒保留作者给直接子元素指定的排字和颜色，复位后无额外内联样式', async ({ page }) => {
  await openHost(page);
  const faults = await page.evaluate(async () => {
    const host = document.querySelector('#host');
    const sheet = document.createElement('style');
    sheet.textContent = `
      .direct > ruby { font:italic 28px/1.4 "Songti SC",serif; color:#383658; font-kerning:none }
      .direct > ruby > rt { font-size:11px; color:#6e412f; letter-spacing:.25px; text-decoration:underline }
    `;
    document.head.append(sheet);
    const properties = ['font-family', 'font-size', 'font-style', 'font-kerning', 'color', 'letter-spacing', 'text-decoration-line'];
    function read(node) {
      const css = getComputedStyle(node);
      return properties.map(key => css.getPropertyValue(key));
    }
    const errors = [];
    for (const mode of ['horizontal-tb', 'vertical-rl', 'vertical-lr', 'sideways-rl', 'sideways-lr']) {
      host.style.cssText = 'width:auto;font:20px/2 serif;writing-mode:' + mode;
      const p = document.createElement('p');
      p.className = 'direct';
      p.style.cssText = 'inline-size:61px;text-indent:0;margin:0';
      p.innerHTML = [...'甲乙丙丁戊己'].map(c => '<ruby>' + c + '<rt>かな</rt></ruby>').join('');
      host.replaceChildren(p);
      await document.fonts.ready;
      Katsuji.apply(host);
      const saved = p.cloneNode(true);
      const nodes = [...p.querySelectorAll('ruby,rt')];
      const before = nodes.map(read);
      if (before[0][1] !== '28px' || before[1][1] !== '11px') throw Error('作者样式未生效');
      Katsuji.applyHangAvoidance(host, {
        lineBreakStrategy: 'optimal', snapToEm: false, hanFallback: false, hangingPunctuation: false,
      });
      if (!p.querySelector('[data-ts-plan-ruby]')) throw Error(mode + ' 未覆盖行尾隔离');
      const actual = nodes.map(read);
      const wrong = before.findIndex((v, i) => JSON.stringify(v) !== JSON.stringify(actual[i]));
      if (wrong >= 0) errors.push([mode, nodes[wrong].localName, before[wrong], actual[wrong]]);
      const plan = Katsuji.measurePlannedLines(p);
      if (wrong < 0) {
        alignment.plannedEdges(p, plan, { tightContents: true, label: mode });
        const rows = alignment.physicalRows(p, Katsuji.measureBlockVisualLines(p).lines);
        if (rows.map(r => r.text).join('/') !== '甲乙/丙丁/戊己') throw Error(mode + ' 注音排入个数不符');
      }
      Katsuji.resetHangAdjustments(host);
      if (!p.isEqualNode(saved) || nodes.some((n, i) => p.querySelectorAll('ruby,rt')[i] !== n)) {
        throw Error(mode + ' 原始子节点和属性未复位');
      }
    }
    return errors;
  });
  expect(faults).toEqual([]);
});

test('合注越线时先查同行注音借位，能容下两字就不能多撑一格再退行', async ({ page }) => {
  await openExactHost(page);
  const results = await page.evaluate(async () => {
    const host = document.querySelector('#host');
    host.removeAttribute('id');
    const rows = [];
    const prefix = '序<ruby style="ruby-overhang:auto!important">漢<rt>かんかんかん</rt></ruby>字，';
    const pairs = [['一', 'いち'], ['期', 'ご'], ['一', 'いち'], ['会', 'え']];
    for (const mode of ['horizontal-tb', 'vertical-rl', 'vertical-lr', 'sideways-rl', 'sideways-lr']) {
      host.style.cssText = 'font:18.5px/1.5 PingFang SC,sans-serif;writing-mode:' + mode;
      const p = document.createElement('p');
      p.style.cssText = 'margin:0;inline-size:159.25px;box-sizing:border-box;text-indent:1em';
      p.innerHTML = prefix + '<jukugo>' + pairs.map(([base, rt]) =>
        '<ruby>' + base + '<rt>' + rt + '</rt></ruby>').join('') + '</jukugo>。相會之後又見故人。';
      host.replaceChildren(p);
      await document.fonts.ready;
      Katsuji.apply(host);
      const before = p.cloneNode(true);
      const original = [...p.querySelectorAll('ruby')];
      // Shape the candidate independently, at the legal minimum comma gap.
      // A perfectly flush line can still have discarded an entire character.
      const probe = p.cloneNode(false);
      probe.style.cssText = 'position:absolute;visibility:hidden;white-space:nowrap;inline-size:20em;text-indent:1em';
      probe.innerHTML = prefix + '<span style="margin-inline-start:-.5em"></span>' +
        '<jukugo><ruby jukugo>一期<rt>いちご</rt></ruby></jukugo>';
      p.after(probe);
      for (const ruby of probe.querySelectorAll('ruby')) ruby.style.setProperty('ruby-overhang', 'none', 'important');
      const ruler = alignment.rails(probe);
      const width = ruler.width - ruler.trailing(probe.querySelector('jukugo ruby').getBoundingClientRect());
      probe.remove();
      const options = { hanFallback: false, hangingPunctuation: false };
      for (const step of [false, true]) {
        if (step) {
          let n = 0;
          while (Katsuji.stepHangAvoidance(host, options)) if (++n > 12) throw Error('逐行排版没有结束');
        } else Katsuji.applyHangAvoidance(host, options);
        const [first] = alignment.liveEdges(p);
        const available = alignment.rails(p).width;
        alignment.requireEdge(first.edge, mode + ' 合注行尾');
        if (!Number.isFinite(width) || width < 6 * 18.5) throw Error(mode + ' 对照组测量失败');
        rows.push({ mode, step, width, available, text: first.text });
        Katsuji.resetHangAdjustments(host);
        if (!p.isEqualNode(before) || original.some((node, i) => p.querySelectorAll('ruby')[i] !== node)) {
          throw Error(mode + ' 复位改变了原节点或借位样式');
        }
      }
    }
    return rows;
  });
  const fitting = results.filter(row => row.width <= row.available);
  expect(fitting.length).toBeGreaterThan(0);
  expect(fitting.filter(row => row.text !== '序漢字，一期')).toEqual([]);
});

test('反向侧排密排时按独立原文量宽，宽注音不能把半角行尾推出正文', async ({ page }) => {
  // 123.75px is the measured boundary for the final half-width stop.
  await openExactHost(page);
  const checked = await page.evaluate(() => {
    const host = document.querySelector('#host');
    host.style.cssText = 'font:18.5px/1.5 PingFang SC,sans-serif;writing-mode:sideways-lr';
    const cases = [
      ['序<ruby>漢<rt>かんかんかん</rt></ruby>字', '，', '一期一会。相會之後又見故人。'],
      ['今日<ruby jukugo>承<rt>うけたまわ</rt>知<rt>し</rt></ruby>', '。', '前人如此記載：「和歌のこと。」次の一行。'],
    ];
    for (const [prefix, stop, tail] of cases) {
      const p = document.createElement('p');
      p.style.cssText = 'inline-size:123.75px;text-indent:1em';
      p.innerHTML = prefix + stop + tail;
      host.replaceChildren(p);
      Katsuji.apply(host);
      const before = p.cloneNode(true);
      const original = p.querySelector('ruby');
      Katsuji.applyHangAvoidance(host, { hangingPunctuation: false, hanFallback: false });
      const [first] = alignment.liveEdges(p);
      if (!first.checked || first.adjustable || first.hang || first.text !== (stop === '，' ? '序漢字，' : '今日承知。')) {
        throw Error('需要没有可调缝的半角收尾行 ' + first.text);
      }

      // The block's max-content size can disagree with the painted box.
      // Place a half-em neighbour independently and read its actual end.
      const control = document.createElement('p');
      control.style.cssText = 'inline-size:max-content;text-indent:0;white-space:nowrap;visibility:hidden';
      control.innerHTML = stop === '，' ? prefix : '今日<ruby>承知<rt>うけたまわし</rt></ruby>';
      const half = document.createElement('span');
      half.style.cssText = 'display:inline-block;inline-size:0.5em;text-indent:0';
      half.textContent = stop;
      control.append(half);
      p.after(control);
      const available = alignment.rails(p).width - parseFloat(getComputedStyle(p).textIndent);
      function residual(overhang) {
        control.querySelector('ruby').style.setProperty('ruby-overhang', overhang);
        const rail = alignment.rails(control);
        return available - (rail.width - rail.trailing(half.getBoundingClientRect()));
      }
      const normal = residual('auto');
      const expected = normal <= -0.05 ? residual('none') : normal;
      control.remove();
      if (!(expected > 0 && expected < parseFloat(getComputedStyle(p).fontSize))) {
        throw Error('需要不足一字的真实余量 ' + expected);
      }
      alignment.requireEdge(first.edge, first.text + ' 行尾', expected);
      alignment.requireEdge(first.gap, first.text + ' 正文', expected);
      Katsuji.resetHangAdjustments(host);
      if (!p.isEqualNode(before) || p.querySelector('ruby') !== original) throw Error('复位改变了注音');
    }
    return cases.length;
  });
  expect(checked).toBe(2);
});

async function setHtml(page, html) {
  await page.evaluate((h) => {
    var host = document.getElementById('host');
    host.innerHTML = '';
    var p = document.createElement('p');
    p.innerHTML = h;
    host.appendChild(p);
  }, html);
}

var JUKUGO_DEMO_P =
  '会上先把本日议程念完，后排才轮到注音。有人摊开茶书，说座上不是把四个字当口号，而是「今日之会，<jukugo><ruby>一<rt>いち</rt></ruby><ruby>期<rt>ご</rt></ruby><ruby>一<rt>いち</rt></ruby><ruby>会<rt>え</rt></ruby></jukugo>，再无来日。」书记照录，又从佛典抄了<jukugo><ruby>諸<rt>しょ</rt></ruby><ruby>行<rt>ぎょう</rt></ruby><ruby>無<rt>む</rt></ruby><ruby>常<rt>じょう</rt></ruby></jukugo>，嘱咐四字按一字一音标、走到行尾仍可从字间折开。主席听完：「<jukugo><ruby>承<rt>うけたまわ</rt></ruby><ruby>知<rt>し</rt></ruby></jukugo>了，按这个进纪要。」后排有人反问：手写的<ruby jukugo>自<rt>じ</rt>画<rt>が</rt>自<rt>じ</rt>賛<rt>さん</rt></ruby>怎么收？旁边那颗<ruby jukugo>一<rt>いっ</rt>石<rt>せき</rt>二<rt>に</rt>鳥<rt>ちょう</rt></ruby>呢？争论未决，走廊里还能听见：「<jukugo><ruby>四<rt>し</rt></ruby><ruby>面<rt>めん</rt></ruby><ruby>楚<rt>そ</rt></ruby><ruby>歌<rt>か</rt></ruby></jukugo>……不是四个口号。」散会时已近黄昏，有人把这几条又默了一遍，生怕窄栏从熟语中间劈开时注音对不上底。';

function jukugoLines(page) {
  return page.evaluate(() => {
    var host = document.getElementById('host');
    var p = host.querySelector('p');
    window.Katsuji.apply(host);
    window.Katsuji.applyHangAvoidance(host);
    var layout = window.Katsuji.buildBlockLayout(p);
    var m = window.Katsuji.measureBlockVisualLines(p);
    var lines = [];
    for (var L = 0; L < layout.heads.length; L++) {
      var range = window.Katsuji.lineItemBounds(layout.items, layout.heads, L);
      var rubies = [];
      var seen = [];
      for (var i = range.startIndex; i <= range.endIndex && i < layout.items.length; i++) {
        var it = layout.items[i];
        if (it.type !== 'char' || !it.node || !it.node.parentElement) continue;
        var ruby = it.node.parentElement.closest ? it.node.parentElement.closest('ruby') : null;
        if (!ruby || seen.indexOf(ruby) >= 0) continue;
        seen.push(ruby);
        var rt = ruby.querySelector('rt');
        rubies.push({
          merged: ruby.getAttribute('data-ts-jukugo-merged') === '1',
          base: ruby.childNodes[0] ? ruby.childNodes[0].textContent : '',
          reading: rt ? rt.textContent : '',
          align: getComputedStyle(ruby).rubyAlign,
        });
      }
      lines.push({
        last: L === layout.heads.length - 1,
        text: ((m.lines[L] && m.lines[L].text) || '').replace(/\s+/g, ''),
        rubies: rubies,
        bases: rubies
          .map(function (r) {
            return r.base;
          })
          .join(''),
        readings: rubies
          .map(function (r) {
            return r.reading;
          })
          .join(''),
      });
    }
    return lines;
  });
}

function measureRubySample(page) {
  return page.evaluate(() => {
    var p = document.querySelector('#host p');
    var ruby = p.querySelector('ruby');
    var layout = window.Katsuji.buildBlockLayout(p);
    function charW(item) {
      var range = document.createRange();
      range.setStart(item.node, item.offset);
      range.setEnd(item.node, item.offset + 1);
      return range.getBoundingClientRect().width;
    }
    var baseW = 0;
    var baseChars = '';
    if (layout && ruby) {
      for (var i = 0; i < layout.items.length; i++) {
        var item = layout.items[i];
        if (item.type !== 'char' || !ruby.contains(item.node)) continue;
        baseChars += item.ch;
        baseW += charW(item);
      }
    }
    var r0 = layout && window.Katsuji.lineItemBounds(layout.items, layout.heads, 0);
    var m0 =
      r0 && window.Katsuji.measureLineVisualMetricsPx(p, layout.items, r0.startIndex, r0.endIndex);
    var range = new Range();
    var outerPx = [p.firstChild, p.lastChild].reduce(function (width, text) {
      range.selectNodeContents(text);
      return width + range.getBoundingClientRect().width;
    }, 0);
    var rubyPx = ruby ? ruby.getBoundingClientRect().width : 0;
    var bare = document.createElement('span');
    bare.style.position = 'absolute';
    bare.textContent = baseChars;
    p.appendChild(bare);
    var barePx = bare.getBoundingClientRect().width;
    bare.remove();
    return {
      baseChars: baseChars,
      rubyPx: rubyPx,
      basePx: baseW,
      barePx: barePx,
      linePx: m0 ? m0.lineWidthPx : 0,
      expectedPx: outerPx + rubyPx,
    };
  });
}

test.describe('Ruby 量宽和撑行', function () {
  test('短振り：かん 挤进 漢，合和 ruby 盒一样宽', async function ({ page }) {
    await openExactHost(page, 24);
    await setHtml(page, '甲<ruby>漢<rt style="font-size:.45em">かん</rt></ruby>乙');
    await page.evaluate(() => window.Katsuji.apply(document.getElementById('host')));
    var info = await measureRubySample(page);
    expect(info.baseChars).toBe('漢');
    expect(Math.abs(info.rubyPx - info.barePx)).toBeLessThan(0.1);
    expect(Math.abs(info.basePx - info.rubyPx)).toBeLessThan(0.1);
    expect(Math.abs(info.linePx - info.expectedPx)).toBeLessThan(0.1);
  });

  test('长注音撑开 Ruby，整行按 Ruby 盒量', async function ({ page }) {
    await openExactHost(page, 24);
    await setHtml(page, '甲<ruby>漢<rt>かんかんかん</rt></ruby>乙');
    await page.evaluate(() => window.Katsuji.apply(document.getElementById('host')));
    var info = await measureRubySample(page);
    expect(info.baseChars).toBe('漢');
    expect(info.rubyPx).toBeGreaterThan(1.2 * info.barePx);
    // Engines report different base-text Range boxes for overhanging ruby.
    expect(Math.abs(info.linePx - info.expectedPx)).toBeLessThan(0.1);
  });

  test('按簇量宽：五个正文汉字和 Ruby 盒后剩约半格', async function ({ page }) {
    await openHost(page);
    await setHtml(
      page,
      '一二三四五<ruby>漢<rt>かんかんかん</rt></ruby>六七八九十abcdefghijabcdefghij',
    );
    var info = await page.evaluate(() => {
      var host = document.getElementById('host');
      var p = host.querySelector('p');
      var ruby = p.querySelector('ruby');
      var fs = parseFloat(getComputedStyle(p).fontSize);
      p.style.whiteSpace = 'nowrap';
      var prefix = new Range();
      prefix.selectNodeContents(p.firstChild);
      var expectedPx = prefix.getBoundingClientRect().width + ruby.getBoundingClientRect().width;
      p.style.inlineSize = Math.ceil(expectedPx + 0.5 * fs + 2) + 'px';
      p.style.removeProperty('white-space');
      window.Katsuji.apply(host);
      void host.offsetHeight;
      var layout = window.Katsuji.buildBlockLayout(p);
      var r0 = window.Katsuji.lineItemBounds(layout.items, layout.heads, 0);
      var m0 = window.Katsuji.measureLineVisualMetricsPx(p, layout.items, r0.startIndex, r0.endIndex);
      var t0 = (m0.text || '').replace(/\s+/g, '');
      var t1 = window.Katsuji.lineCharsFromItems(
        layout.items,
        layout.heads[1],
        (layout.heads[2] != null ? layout.heads[2] : layout.items.length) - 1,
      ).text.replace(/\s+/g, '');
      return {
        t0: t0,
        next: t1.charAt(0),
        leftoverHe: +(window.Katsuji.blockLineMaxEm(layout, 0) - m0.lineWidthPx / layout.emPx).toFixed(3),
        linePx: m0.lineWidthPx,
        expectedPx: expectedPx,
      };
    });
    expect(info.t0).toBe('一二三四五漢');
    expect(info.next).toBe('六');
    expect(Math.abs(info.linePx - info.expectedPx)).toBeLessThan(0.1);
    expect(info.leftoverHe).toBeGreaterThan(0.35);
    expect(info.leftoverHe).toBeLessThan(0.65);
  });

  test('宽注音留在下行，分别核对密排缺口和可调行的句号起边', async ({ page }) => {
    await openExactHost(page, 10);
    for (const prefix of ['一二三四五六七八', '一，三四五六七八']) {
      await setHtml(page, prefix + '。<ruby>漢<rt>かんかんかん</rt></ruby>后续文字填满二三四五六七八九十');
      const info = await page.evaluate(prefix => {
        const host = document.getElementById('host');
        const p = host.querySelector('p');
        const width = alignment.plainAdvance(p, prefix);
        Katsuji.apply(host);
        Katsuji.applyHangAvoidance(host, {
          hangingPunctuation: { hangRight: 'stops', hangLeftIndent: true, hangLeft: false }, hanFallback: false,
        });
        const rows = alignment.liveEdges(p);
        const hung = p.querySelector('[data-ts-hang-end]');
        return { first: rows[0], next: rows[1].text[0], margin: hung.style.marginInlineEnd,
          unfilled: alignment.rails(p).width - width };
      }, prefix);
      expect(info.first).toMatchObject({ text: prefix + '。', checked: true, hang: true });
      expect(info.next).toBe('漢');
      expect(info.margin).toBe('-0.5em');
      expect(info.unfilled).toBeGreaterThan(1);
      const target = prefix.includes('，') ? 0 : info.unfilled;
      requireEdge(info.first.gap, prefix + ' 正文', target);
      requireEdge(info.first.edge, prefix + ' 句号起边', target);
    }
  });

  test('分行：一字一 ruby 可从字间折，各行只合成本行那截', async function ({ page }) {
    await openExactHost(page, 6);
    await setHtml(
      page,
      '甲乙丙<jukugo><ruby>諸<rt>しょ</rt></ruby><ruby>行<rt>ぎょう</rt></ruby><ruby>無<rt>む</rt></ruby><ruby>常<rt>じょう</rt></ruby></jukugo>丁戊己庚辛壬癸子丑寅卯',
    );
    var lines = await jukugoLines(page);
    var hit = lines.filter(function (l) {
      return l.bases;
    });
    expect(hit.length).toBeGreaterThanOrEqual(2);
    expect(
      hit
        .map(function (l) {
          return l.bases;
        })
        .join(''),
    ).toBe('諸行無常');
    expect(
      hit
        .map(function (l) {
          return l.readings;
        })
        .join(''),
    ).toBe('しょぎょうむじょう');
    var lineOf = function (ch) {
      return hit.findIndex(function (l) {
        return l.bases.indexOf(ch) >= 0;
      });
    };
    expect(lineOf('諸')).toBeGreaterThanOrEqual(0);
    expect(lineOf('常')).toBeGreaterThanOrEqual(0);
    expect(lineOf('諸')).not.toBe(lineOf('常'));
    hit.forEach(function (l) {
      if (l.last) return;
      l.rubies.forEach(function (r) {
        if (r.base.length < 2) return;
        expect(r.merged).toBe(true);
        expect(r.reading.length).toBeGreaterThan(1);
        expect(r.align).toBe('space-around');
      });
    });
  });

  test('分行：手写 B 不能拆成多颗 ruby', async function ({ page }) {
    await openExactHost(page, 6);
    await setHtml(
      page,
      '甲乙丙<ruby jukugo>諸<rt>しょ</rt>行<rt>ぎょう</rt>無<rt>む</rt>常<rt>じょう</rt></ruby>丁戊己庚辛壬癸子丑寅卯',
    );
    var info = await page.evaluate(() => {
      var host = document.getElementById('host');
      var p = host.querySelector('p');
      window.Katsuji.apply(host);
      window.Katsuji.applyHangAvoidance(host);
      return p.querySelectorAll('ruby').length;
    });
    expect(info).toBe(1);
  });

  test('jukugo 里一字一 ruby：合成 C，底合一音合一，盒小于两颗之和', async function ({ page }) {
    await openExactHost(page, 24);
    await setHtml(
      page,
      '甲<jukugo><ruby>承<rt>うけたまわ</rt></ruby><ruby>知<rt>し</rt></ruby></jukugo>乙后面再写许多汉字用来折到下一行，保证熟语不在段末行。后面还有字字字字字字字字字字。',
    );
    var info = await page.evaluate(() => {
      var host = document.getElementById('host');
      var p = host.querySelector('p');
      window.Katsuji.apply(host);
      var rubies = p.querySelectorAll('ruby');
      var em = parseFloat(getComputedStyle(p).fontSize) || 16;
      var liveSum = 0;
      for (var i = 0; i < rubies.length; i++) liveSum += rubies[i].getBoundingClientRect().width;
      var probe = window.Katsuji.probeJukugoRunWidthPx(Array.prototype.slice.call(rubies));
      window.Katsuji.applyHangAvoidance(host);
      window.Katsuji.applyHangAvoidance(host);
      var afterReset = 0;
      window.Katsuji.resetHangAdjustments(host);
      afterReset = p.querySelectorAll('ruby').length;
      window.Katsuji.applyHangAvoidance(host);
      var merged = p.querySelector('ruby[jukugo], ruby[data-ts-jukugo-merged]');
      var layout = window.Katsuji.buildBlockLayout(p);
      var r0 = window.Katsuji.lineItemBounds(layout.items, layout.heads, 0);
      var m0 = window.Katsuji.measureLineVisualMetricsPx(p, layout.items, r0.startIndex, r0.endIndex);
      var plainPx = 0;
      for (var k = r0.startIndex; k <= r0.endIndex && k < layout.items.length; k++) {
        var it = layout.items[k];
        if (it.type !== 'char' || !it.node) continue;
        if (merged && merged.contains(it.node)) continue;
        var range = document.createRange();
        range.setStart(it.node, it.offset);
        range.setEnd(it.node, it.offset + 1);
        plainPx += range.getBoundingClientRect().width;
      }
      var rt = merged && merged.querySelector('rt');
      return {
        rubyCount: p.querySelectorAll('ruby').length,
        afterReset: afterReset,
        merged: !!(merged && merged.getAttribute('data-ts-jukugo-merged') === '1'),
        rts: merged ? merged.querySelectorAll('rt').length : 0,
        base: merged ? merged.childNodes[0] && merged.childNodes[0].textContent : '',
        reading: rt ? rt.textContent : '',
        liveSumEm: +(liveSum / em).toFixed(3),
        probeEm: +(probe / em).toFixed(3),
        heEm: +(m0.lineWidthPx / layout.emPx).toFixed(3),
        boxEm: merged ? +(merged.getBoundingClientRect().width / em).toFixed(3) : 0,
        plainEm: +(plainPx / em).toFixed(3),
      };
    });
    expect(info.rubyCount).toBe(1);
    expect(info.afterReset).toBe(2);
    expect(info.merged).toBe(true);
    expect(info.rts).toBe(1);
    expect(info.base).toBe('承知');
    expect(info.reading).toBe('うけたまわし');
    expect(info.probeEm).toBeCloseTo(info.boxEm, 1);
    expect(info.boxEm).toBeLessThan(info.liveSumEm);
  });

  test('熟语把 UTF-16 代理对当作一字一 ruby 的底字', async function ({ page }) {
    await openExactHost(page, 8);
    await setHtml(page, '甲<jukugo><ruby>𠮷<rt>よし</rt></ruby><ruby>𠮟<rt>しか</rt></ruby></jukugo>' + '后'.repeat(24));
    var info = await page.evaluate(() => {
      var host = document.getElementById('host');
      var katsuji = window.Katsuji;
      katsuji.apply(host);
      katsuji.applyHangAvoidance(host);
      var merged = host.querySelector('ruby[data-ts-jukugo-merged]');
      var base = merged?.firstChild?.textContent;
      katsuji.resetHangAdjustments(host);
      var restored = Array.from(host.querySelectorAll('jukugo ruby'), ruby => ruby.firstChild.textContent);
      return { base: base, restored: restored };
    });
    expect(info).toEqual({ base: '𠮷𠮟', restored: ['𠮷', '𠮟'] });
  });

  test('手写 ruby jukugo：也收成一条底、一条 rt', async function ({ page }) {
    await openExactHost(page, 24);
    await setHtml(
      page,
      '甲<ruby jukugo>承<rt>うけたまわ</rt>知<rt>し</rt></ruby>乙后面再写许多汉字用来折到下一行，保证熟语不在段末行。后面还有字字字字字字字字字字。',
    );
    var info = await page.evaluate(() => {
      var host = document.getElementById('host');
      var p = host.querySelector('p');
      window.Katsuji.apply(host);
      window.Katsuji.applyHangAvoidance(host);
      var ruby = p.querySelector('ruby');
      var rt = ruby && ruby.querySelector('rt');
      return {
        count: p.querySelectorAll('ruby').length,
        merged: ruby && ruby.getAttribute('data-ts-jukugo-merged') === '1',
        rts: ruby ? ruby.querySelectorAll('rt').length : 0,
        base: ruby && ruby.childNodes[0] ? ruby.childNodes[0].textContent : '',
        reading: rt ? rt.textContent : '',
        hasAttr: ruby ? ruby.hasAttribute('jukugo') : false,
      };
    });
    expect(info.count).toBe(1);
    expect(info.merged).toBe(true);
    expect(info.rts).toBe(1);
    expect(info.base).toBe('承知');
    expect(info.reading).toBe('うけたまわし');
    expect(info.hasAttr).toBe(true);
  });

  test('抽下一颗同段 A：基数是增量，不是下一颗自己的盒', async function ({ page }) {
    await openExactHost(page, 24);
    await setHtml(
      page,
      '<jukugo><ruby>漢<rt>かんかんかん</rt></ruby><ruby>字<rt>じ</rt></ruby></jukugo>',
    );
    var info = await page.evaluate(() => {
      var host = document.getElementById('host');
      var p = host.querySelector('p');
      window.Katsuji.apply(host);
      var rubies = Array.prototype.slice.call(p.querySelectorAll('ruby'));
      var em = parseFloat(getComputedStyle(p).fontSize) || 16;
      var w0 = window.Katsuji.probeJukugoRunWidthPx([rubies[0]]);
      var w1 = rubies[1].getBoundingClientRect().width;
      var wAll = window.Katsuji.probeJukugoRunWidthPx(rubies);
      var layout = window.Katsuji.buildBlockLayout(p);
      var r0 = window.Katsuji.lineItemBounds(layout.items, layout.heads, 0);
      var m0 = window.Katsuji.measureLineVisualMetricsPx(p, layout.items, r0.startIndex, r0.endIndex);
      return {
        deltaEm: +((wAll - w0) / em).toFixed(3),
        ownEm: +(w1 / em).toFixed(3),
        allEm: +(wAll / em).toFixed(3),
        prefixEm: +(w0 / em).toFixed(3),
        liveSumEm: +((w0 + w1) / em).toFixed(3),
        heEm: +(m0.lineWidthPx / layout.emPx).toFixed(3),
      };
    });
    expect(info.deltaEm).toBeGreaterThan(0);
    expect(info.allEm).toBeCloseTo(info.prefixEm + info.deltaEm, 1);
    expect(info.heEm).toBeCloseTo(info.allEm, 1);
    expect(info.heEm).toBeLessThan(info.liveSumEm);
    expect(Math.abs(info.deltaEm - info.ownEm)).toBeGreaterThan(0.05);
  });

  test('探针量合成盒时不改正文 ruby', async function ({ page }) {
    await openExactHost(page, 24);
    await setHtml(
      page,
      '甲<jukugo><ruby>承<rt>うけたまわ</rt></ruby><ruby>知<rt>し</rt></ruby></jukugo>乙',
    );
    var info = await page.evaluate(() => {
      var host = document.getElementById('host');
      var p = host.querySelector('p');
      window.Katsuji.apply(host);
      var before = p.querySelectorAll('ruby').length;
      var html = p.innerHTML;
      var rubies = Array.prototype.slice.call(p.querySelectorAll('ruby'));
      var w = window.Katsuji.probeJukugoRunWidthPx(rubies);
      return {
        before: before,
        after: p.querySelectorAll('ruby').length,
        sameHtml: p.innerHTML === html,
        probe: w,
        merged: p.querySelectorAll('ruby[data-ts-jukugo-merged]').length,
      };
    });
    expect(info.after).toBe(info.before);
    expect(info.sameHtml).toBe(true);
    expect(info.merged).toBe(0);
    expect(info.probe).toBeGreaterThan(0);
  });

  test('单行段是段末行：四字不合成', async function ({ page }) {
    await openExactHost(page, 40);
    await setHtml(
      page,
      '<jukugo><ruby>一<rt>いち</rt></ruby><ruby>期<rt>ご</rt></ruby><ruby>一<rt>いち</rt></ruby><ruby>会<rt>え</rt></ruby></jukugo>',
    );
    var info = await page.evaluate(() => {
      var host = document.getElementById('host');
      var p = host.querySelector('p');
      window.Katsuji.apply(host);
      window.Katsuji.applyHangAvoidance(host);
      var rubies = p.querySelectorAll('ruby');
      return {
        count: rubies.length,
        merged: p.querySelectorAll('ruby[data-ts-jukugo-merged]').length,
      };
    });
    expect(info.count).toBe(4);
    expect(info.merged).toBe(0);
  });

  for (const width of [18, 27, 29]) {
    test(width + 'em 熟语合成后逐行贴边，注音保留行高，段末保留短行', async ({ page }) => {
      await openExactHost(page, width);
      await setHtml(page, JUKUGO_DEMO_P);
      const result = await page.evaluate(async () => {
        const host = document.getElementById('host');
        const p = host.querySelector('p');
        await alignment.afterPaint();
        Katsuji.apply(host);
        const author = p.outerHTML;
        const rubies = [...p.querySelectorAll('ruby, rt')];
        const options = {
          hangingPunctuation: { hangRight: 'stops', hangLeftIndent: true, hangLeft: false },
          hanFallback: false,
        };
        Katsuji.applyHangAvoidance(host, options);
        await alignment.afterPaint();
        const rows = alignment.liveEdges(p);
        const font = parseFloat(getComputedStyle(p).fontSize);
        // A fresh layout of the same DOM must reserve the same space for each
        // reading. An incremental reflow can lose ruby height without rewrapping.
        const snapshot = block => {
          const bounds = block.getBoundingClientRect();
          const top = el => el.getBoundingClientRect().top - bounds.top;
          return [bounds.height, ...[...block.querySelectorAll('rt')].flatMap(rt => [top(rt), top(rt.parentElement)])];
        };
        const actual = snapshot(p);
        const reference = p.cloneNode(true);
        p.after(reference);
        const fresh = snapshot(reference);
        reference.remove();
        const merged = p.querySelectorAll('ruby[data-ts-jukugo-merged]').length;
        Katsuji.applyHangAvoidance(host, options);
        const again = alignment.liveEdges(p);
        Katsuji.resetHangAdjustments(host);
        const restored = p.outerHTML === author && rubies.every(el => p.contains(el));
        return { rows, again, actual, fresh, merged, font, restored };
      });
      const { rows, actual, fresh, merged, font, restored } = result;
      expect(restored).toBe(true);
      expect(result.again).toEqual(rows);
      expect(merged).toBeGreaterThan(0);
      expect(rows.length).toBeGreaterThan(2);
      for (const [i, row] of rows.entries()) {
        const key = width + 'em 第 ' + (i + 1) + ' 行「' + row.text + '」';
        expect(row.checked, key).toBe(i < rows.length - 1);
        if (row.checked) {
          requireEdge(row.gap, key + ' 正文');
          requireEdge(row.edge, key + ' 行尾');
        } else {
          expect(row.gap, key).toBeGreaterThan(2 * font);
        }
      }
      expect(actual.length).toBeGreaterThan(1);
      expect(actual).toHaveLength(fresh.length);
      actual.forEach((v, i) => requireEdge(v, '熟语行高和注音位置 ' + i, fresh[i]));
    });
  }
});

test('句号前有宽注音时，用自然排出的圈点起边区分注音探出和行尾空白', async ({ page }) => {
  await openHost(page);
  const results = await page.evaluate(() => {
    const host = document.querySelector('#host');
    const results = [];
    for (const mode of ['horizontal-tb', 'vertical-rl', 'vertical-lr', 'sideways-rl']) {
      // The comma provides a usable gap in the second setting. Count a
      // half-em on each side of the snapped body for the hanging gutters.
      for (const [prefix, width, snapToEm] of [
        ['今日', 110, false], ['今，日', 116.5, false],
        ['今日', 6 * 18.5, true], ['今日', 7 * 18.5, true], ['今，日', 7 * 18.5, true],
      ]) {
        const p = document.createElement('p');
        p.style.cssText = 'font-size:18.5px;line-height:1.6;writing-mode:' + mode +
          ';padding-inline:2.0625px 3.875px;inline-size:' + width + 'px';
        p.innerHTML = prefix + '<ruby jukugo>承<rt>うけたまわ</rt>知<rt>し</rt></ruby>。前人如此記載：「和歌のこと。」次の一行。';
        host.replaceChildren(p);
        const ruby = p.querySelector('ruby');
        Katsuji.apply(host);
        const before = p.cloneNode(true);
        Katsuji.applyHangAvoidance(host, { snapToEm, hanFallback: false, hangingPunctuation: { hangRight: 'all', hangLeft: true } });
        alignment.requireEdge(alignment.rails(p).width, '注音所在的正文框', width - (snapToEm ? 18.5 : 0));
        const rows = alignment.liveEdges(p);

        // Set the already merged base and reading by hand. Let the browser
        // place an ordinary inline box immediately after them, without any
        // Katsuji marks, positioning, gap adjustment or hanging.
        const sample = p.cloneNode(false);
        sample.style.cssText += ';position:absolute;visibility:hidden;white-space:nowrap;inline-size:max-content!important;padding:0!important';
        sample.innerHTML = prefix + '<ruby>承知<rt>うけたまわし</rt></ruby><span style="display:inline-block">。</span>';
        p.after(sample);
        const reference = alignment.rails(sample);
        const advance = reference.leading(sample.lastElementChild.getBoundingClientRect());
        const overhang = reference.width - reference.trailing(sample.querySelector('ruby').getBoundingClientRect()) - advance;
        const shortfall = alignment.rails(p).width - advance;
        const beforeRuby = alignment.rails(p).width - alignment.plainAdvance(p, prefix);
        sample.remove();
        Katsuji.resetHangAdjustments(host);
        results.push({ mode, prefix, width, rows, shortfall, beforeRuby, overhang,
          restored: p.isEqualNode(before) && ruby === p.querySelector('ruby') });
      }
    }
    return results;
  });
  expect(results).toHaveLength(20);
  for (const { mode, prefix, width, rows, shortfall, beforeRuby, overhang, restored } of results) {
    const key = mode + ' ' + prefix + ' ' + width + 'px';
    const first = rows[0];
    expect(rows.map(row => row.text).join(''), key).toBe(prefix + '承知。前人如此記載：「和歌のこと。」次の一行。');
    expect(restored, key).toBe(true);
    if (prefix === '今日' && shortfall < -0.05) {
      // Some fonts need slightly more than five em. With no comma there
      // is nothing to compress. Measure both sides of this break too.
      expect(first, key).toMatchObject({ text: prefix, checked: true, hang: false });
      expect(rows[1].text, key).toMatch(/^承知。/);
      requireEdge(first.gap, key + ' 整颗换行', beforeRuby);
      requireEdge(first.edge, key + ' 整颗换行读数', beforeRuby);
      requireEdge(rows[1].start, key + ' 下行行首');
      continue;
    }
    expect(first, key).toMatchObject({ text: prefix + '承知。', checked: true, hang: true });
    if (prefix.includes('，')) {
      expect(shortfall, key).toBeGreaterThan(-18.5 / 2);
      requireEdge(first.gap, key + ' 已补齐的注音末边');
      requireEdge(first.edge, key + ' 已补齐的悬挂起边');
    } else {
      expect(shortfall, key).toBeGreaterThan(0);
      requireEdge(first.edge, key + ' 自然推进宽', shortfall);
      requireEdge(first.edge - first.gap, key + ' 注音探出', overhang);
    }
  }
});

test('反向竖排只借用注音可外伸的部分，保留作者限制和底字位置', async ({ page }) => {
  await openExactHost(page);
  const { needsBox, results } = await page.evaluate(() => {
    const host = document.querySelector('#host');
    const p = document.createElement('p');
    host.replaceChildren(p);
    p.style.cssText = 'font-size:18.5px;line-height:1.6;padding-inline:2.0625px 3.875px;' +
      'writing-mode:sideways-lr;inline-size:14em';
    // Independently reproduce the shift that makes an isolation box necessary.
    p.innerHTML = '<span style="display:inline-block">甲</span><ruby>字<rt>じ</rt></ruby>';
    const before = p.firstChild.getBoundingClientRect().bottom;
    p.lastChild.remove();
    const needsBox = Math.abs(before - p.firstChild.getBoundingClientRect().bottom) > 0.5;
    p.innerHTML = '今日<ruby jukugo>承<rt>うけたまわ</rt>知<rt>し</rt></ruby>。前人如此記載：「和歌のこと。」次の一行。';
    const original = p.querySelector('ruby');
    Katsuji.setPunctConfig({ punctAlign: 'center', rotateColon: true });
    Katsuji.apply(host);
    const results = [];
    for (const overhang of ['auto', 'none']) for (const less of [0, 0.0625, 1.25, 4, 5]) {
      original.style.setProperty('ruby-overhang', overhang);
      p.style.inlineSize = 'calc(14em - ' + less + 'px)';
      const saved = p.cloneNode(true);
      Katsuji.applyHangAvoidance(host, {
        lineBreakStrategy: 'optimal', hanFallback: false, hangingPunctuation: { hangRight: 'stops' },
      });
      alignment.requireEdge(alignment.rails(p).width, '外伸临界行长', 14 * 18.5 - less, 0.025);
      const plan = Katsuji.measurePlannedLines(p);
      const edges = alignment.plannedEdges(p, plan);
      const rail = alignment.rails(p);
      const rows = alignment.physicalRows(p, Katsuji.measureBlockVisualLines(p).lines);
      const box = original.closest('[data-ts-plan-ruby]');
      const merged = original.closest('[data-ts-jukugo-merged]');
      const range = new Range();
      range.selectNodeContents(p.firstChild);
      const prev = range.getBoundingClientRect();
      const reading = merged.querySelector('rt[data-ts-jukugo-reading]').getBoundingClientRect();
      const distance = rect => rail.leading(rect) + rail.trailing(prev) - rail.width;
      const base = merged.querySelector('[data-ts-jukugo-base]').getBoundingClientRect();
      Katsuji.resetHangAdjustments(host);
      results.push({ overhang, less, text: rows.map(r => r.text), planned: plan.map(r => r.text),
        gap: edges[0].actual, isolated: !!box, base: distance(base), reading: distance(reading),
        overlap: Math.min(prev.right, reading.right) - Math.max(prev.left, reading.left),
        restored: p.isEqualNode(saved) && original === p.querySelector('ruby') });
    }
    return { needsBox, results };
  });
  expect(results).toHaveLength(10);
  for (const sample of results) {
    const { overhang, less, text, planned, gap, isolated, base, reading, overlap, restored } = sample;
    const key = overhang + ' ' + less;
    expect(text, key).toEqual(planned);
    expect(restored, key).toBe(true);
    expect(isolated, key).toBe(needsBox);
    if (!needsBox) continue;
    // The six-kana annotation leaves a quarter em at either end. Only
    // the leading side is next to ordinary text. The other side is a stop.
    const fits = less === 0 || (overhang === 'auto' && less <= 18.5 / 4);
    requireEdge(reading, key + ' 注音', fits ? -less : 0);
    requireEdge(base - reading, key + ' 底字居中', 18.5 / 4);
    expect(base, key).toBeGreaterThan(-0.05);
    if (fits) {
      requireEdge(gap, key + ' 正文');
      expect(overlap, key).toBeLessThan(0.05);
    } else {
      expect(text[1].startsWith('「和'), key).toBe(true);
      expect(gap, key).toBeGreaterThan(0.05);
    }
  }
});

test('反向侧排保留作者的对齐选择，重排和复位恢复原始节点及样式优先级', async ({ page }) => {
  await openHost(page);
  const result = await page.evaluate(() => {
    const host = document.querySelector('#host');
    const checks = [];
    for (const mode of ['sideways-lr', 'sideways-rl', 'vertical-lr', 'vertical-rl', 'horizontal-tb']) {
      const p = document.createElement('p');
      p.style.cssText = 'writing-mode:' + mode + ';font:18px/1.6 sans-serif;inline-size:320px;text-indent:0';
      p.innerHTML = ['start', 'center', 'space-around', 'space-between'].map(value => {
        const style = ' style="color:green;ruby-align:' + value + '!important"';
        return '<ruby' + style + '>山<rt' + style + '>やまやま</rt></ruby>';
      }).join('');
      host.replaceChildren(p);
      Katsuji.apply(host);
      const before = p.cloneNode(true);
      const authors = [...p.querySelectorAll('ruby,rt')];
      const original = authors.map(el => getComputedStyle(el).rubyAlign);
      for (const lineBreakStrategy of ['auto', 'optimal']) {
        const opts = { lineBreakStrategy, hanFallback: false, hangingPunctuation: false };
        for (let pass = 0; pass < 2; pass++) {
          Katsuji.applyHangAvoidance(host, opts);
          for (const [i, el] of authors.entries()) {
            if (mode === 'sideways-lr' && i >= 4) continue;
            if (getComputedStyle(el).rubyAlign !== original[i]) throw Error(mode + ' 作者指定的对齐被改变');
          }
        }
        Katsuji.resetHangAdjustments(host);
        checks.push(p.isEqualNode(before) && authors.every(el => p.contains(el)));
      }
    }
    return checks;
  });
  expect(result).toEqual(Array(10).fill(true));
});
