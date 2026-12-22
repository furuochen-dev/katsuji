import { expect, test } from '@playwright/test';
import { openExactHost, openHost } from '../support/host.js';

const modes = ['horizontal-tb', 'vertical-rl', 'vertical-lr', 'sideways-rl', 'sideways-lr'];

test('小数 em 的内边距量尺与原节点内撑满的方块同宽，不能丢掉排版步长', async ({ page }) => {
  await openExactHost(page);
  await page.evaluate(modes => {
    const host = document.querySelector('#host');
    for (const mode of modes) {
      const p = document.createElement('p');
      p.style.cssText = 'font-size:18.5px;inline-size:142px;margin:0;writing-mode:' + mode;
      // Asymmetric padding plus one half-em on each side. Both lengths
      // land exactly on a layout tick before any decimal serialization.
      p.style.paddingInlineStart = (2.0625 / 18.5 + 0.5) + 'em';
      p.style.paddingInlineEnd = (3.875 / 18.5 + 0.5) + 'em';
      const fill = document.createElement('span');
      fill.style.cssText = 'display:block;inline-size:auto;block-size:1em';
      p.append(fill);
      host.replaceChildren(p);
      const rail = alignment.rails(p);
      const rect = fill.getBoundingClientRect();
      alignment.requireEdge(rail.width, mode + ' 行长', rail.size(rect), 0.001);
      alignment.requireEdge(rail.leading(rect), mode + ' 起边', 0, 0.001);
      alignment.requireEdge(rail.trailing(rect), mode + ' 末边', 0, 0.001);
    }
  }, modes);
});

test('西文末标点挂出后才放得下时，正文齐边并报告硬断前和段末的真实余量', async ({ page }) => {
  await openExactHost(page);
  const count = await page.evaluate(modes => {
    const host = document.querySelector('#host');
    let count = 0;
    for (const mode of modes) for (const [mark, zoom, extra, strategy] of [
      ['.', 1, 0, 'optimal'], [',', 1.125, 2, 'local'], ['?', 0.875, 1, 'optimal'],
    ]) for (const kind of ['fit', 'near', 'exact', 'short', 'rigid']) {
      const key = [mode, mark, zoom, kind].join(' ');
      const p = document.createElement('p');
      p.style.cssText = 'font:20px/1.5 Georgia,serif;writing-mode:' + mode +
        ';box-sizing:content-box;inline-size:max-content;white-space:nowrap;text-align:start;text-autospace:no-autospace';
      const row = (kind === 'rigid' ? '' : 'Good ') + '<a href="#day" style="zoom:' + zoom +
        ';padding-inline-end:' + extra + 'px">day' + mark + '</a>';
      p.innerHTML = row + '<br>' + row;
      host.replaceChildren(p);
      const links = [...p.querySelectorAll('a')];
      const full = alignment.rails(p).width;
      const inline = alignment.rails(p).size(links[0].getBoundingClientRect());
      for (const link of links) link.textContent = 'day';
      const body = alignment.rails(p).width;
      for (const link of links) link.textContent = 'day' + mark;
      const advance = Math.min(10, full - body);
      if (!(advance > 2)) throw Error(key + ' 缺少标点宽度');
      const natural = kind === 'short' || kind === 'exact';
      const delta = { fit: -advance / 2, near: -0.125, exact: 0, short: 2, rigid: -advance / 2 };
      p.style.inlineSize = full + delta[kind] + 'px';
      p.style.removeProperty('white-space');
      Katsuji.apply(host);
      const saved = p.cloneNode(true);
      Katsuji.applyHangAvoidance(host, {
        hanFallback: false, hyphenate: false, lineBreakStrategy: strategy, hangingPunctuation: { hangRight: 'all' },
      });
      const rail = alignment.rails(p);
      const plan = Katsuji.measurePlannedLines(p);
      const visual = Katsuji.measureBlockVisualLines(p).lines;
      if (plan.length !== 2 || visual.length !== 2 || plan[0].breakType !== 'hard' || plan[1].breakType !== 'end') {
        throw Error(key + ' 原始换行改变');
      }
      const expected = natural || kind === 'rigid' ? rail.width - full + advance : 0;
      for (const [i, link] of links.entries()) {
        const box = link.getBoundingClientRect();
        alignment.requireEdge(rail.trailing(box), key + ' 链接末端', expected);
        alignment.requireEdge(rail.size(box), key + ' 标点悬挂后的链接宽', inline - advance);
        if (natural) {
          if (plan[i].renderedResidual !== null || visual[i].renderedResidual !== null) throw Error(key + ' 自然短行');
          alignment.requireEdge(plan[i].adjustment, key + ' 自然词距');
        } else {
          alignment.requireEdge(plan[i].renderedResidual, key + ' 断点余量', expected);
          alignment.requireEdge(visual[i].renderedResidual, key + ' 实排余量', expected);
        }
        count++;
      }
      alignment.plannedEdges(p, plan, { label: key, allowShort: natural });
      Katsuji.resetHangAdjustments(host);
      if (!p.isEqualNode(saved) || !links.every(el => p.contains(el))) throw Error(key + ' 原始链接丢失');
      Katsuji.unrelaxBuiltinLineBreak(host);
    }
    return count;
  }, modes);
  expect(count).toBe(150);
});

for (const mode of modes) {
  test('局部缩放只算一次，词距和标点按完整字幅计量 · ' + mode, async ({ page }) => {
    await openHost(page);
    const counts = await page.evaluate(async mode => {
      const { paragraphFor } = await import('/src/katsuji/modules/core/paragraph-state.js');
      const host = document.querySelector('#host');
      const counts = { paragraphs: 0, spaces: 0, seams: 0, marks: 0 };
      const html = [
        ['<span>甲<em>AV To VA</em>乙，夕阳。</span>', true],
        ['甲<em>AV To   VA</em>乙，夕阳。', false],
        ['甲<span>乙</span>AV To <b> </b> VA<span>丙，夕阳。</span>', true],
      ];
      for (const [font, zoom] of [[16, 1], [18.5, 1.125], [19.375, 1]]) {
        for (const inner of [1, 0.8, 1.25]) for (const [markup, zoomHan] of html) {
          const key = [mode, font, zoom, inner, markup].join(' ');
          const p = document.createElement('p');
          host.replaceChildren(p);
          p.style.cssText = 'font:' + font + 'px/1.6 Georgia,serif;writing-mode:' + mode +
            ';padding-inline:2.0625px 3.875px;zoom:' + zoom + ';inline-size:840.375px';
          p.innerHTML = markup;
          for (const el of p.children) if (el.localName !== 'b') el.style.zoom = inner;
          Katsuji.apply(host);
          const saved = p.cloneNode(true);
          Katsuji.applyHangAvoidance(host, { hanFallback: false, hyphenate: false });
          // The natural terminal line has no justification. Compare the
          // planning inputs with the widths of the unadjusted fragments.
          const plan = Katsuji.measurePlannedLines(p);
          if (plan.length !== 1 || plan[0].adjustment) throw Error(key + ' 需要一行原宽文字');
          alignment.plannedEdges(p, plan, { label: key, allowShort: true });
          const rail = alignment.rails(p);
          const { boxes } = paragraphFor(p);
          const size = el => rail.size(el.getBoundingClientRect());
          for (const gap of boxes.gaps.values()) {
            if (gap.type !== 'script' && gap.type !== 'word') continue;
            const actual = gap.boxes.reduce((sum, el) => sum + size(el), 0);
            const expected = gap.type === 'script' ? font * (zoomHan ? inner : 1) / 6 : actual;
            if (!(actual > 0)) throw Error(key + ' 缺少可见空格');
            alignment.requireEdge(gap.width, key + ' 自然宽', expected);
            alignment.requireEdge(gap.spaceWeight, key + ' 伸展权重', expected);
            alignment.requireEdge(actual, key + ' 实际宽', expected);
            if (gap.type === 'word') counts.spaces++;
            else counts.seams++;
          }
          for (const { el } of boxes.punctuation.values()) {
            alignment.requireEdge(size(el), key + ' 标点盒 ' + el.textContent, size(el.firstElementChild));
            counts.marks++;
          }
          Katsuji.resetHangAdjustments(host);
          if (!saved.isEqualNode(p)) throw Error(key + ' 复位后 DOM 改变');
          counts.paragraphs++;
        }
      }
      return counts;
    }, mode);
    expect(counts).toEqual({ paragraphs: 27, spaces: 54, seams: 54, marks: 54 });
  });
}

test('西文行边按整词增量悬挂，保留 kerning、缩放和嵌套引号', async ({ page }) => {
  await openHost(page);
  const count = await page.evaluate(modes => {
    const host = document.querySelector('#host');
    const words = ['AV,', 'To.', 'word,', 'V,', 'T.', 'working?', 'Office)', '(AV', '“Awake', '“(Time)”', '(fine)'];
    let count = 0;
    for (const mode of modes) for (const [em, font, zoom] of [[22, 'Times', 0.875], [19.375, 'Georgia', 1.25]]) {
      const p = document.createElement('p');
      host.replaceChildren(p);
      p.style.cssText = 'font:' + em + 'px/1.5 ' + font + ';font-kerning:normal;writing-mode:' +
        mode + ';padding-inline:2.125px;inline-size:440px';
      p.innerHTML = words.map(word => '<a style="zoom:' + zoom + '">' + word + '</a>').join('<br>');
      const links = [...p.querySelectorAll('a')];
      const width = el => alignment.rails(p).size(el.getBoundingClientRect());
      const sample = strings => {
        for (const [i, el] of links.entries()) el.textContent = strings[i];
        return links.map(width);
      };
      const withoutFirst = sample(words.map(word => word.replace(/^[(“]/u, '')));
      const withoutLast = sample(words.map(word => word.replace(/[,?.)”]$/u, '')));
      const full = sample(words);
      Katsuji.apply(host);
      const saved = p.cloneNode(true);
      Katsuji.applyHangAvoidance(host, {
        hanFallback: false, hyphenate: false, hangingPunctuation: { hangLeft: true, hangRight: 'all' },
      });
      const plan = Katsuji.measurePlannedLines(p);
      if (plan.length !== words.length) throw Error(mode + ' 作者断点丢失');
      const rail = alignment.rails(p);
      for (const [i, word] of words.entries()) {
        const link = links[i];
        const key = [mode, font, zoom, word].join(' ');
        const hang = width => Math.min(em / 2, Math.max(0, full[i] - width));
        const start = hang(withoutFirst[i]);
        const end = hang(withoutLast[i]);
        const run = new Range();
        const text = [...link.childNodes].filter(node => node.nodeType === 3);
        run.setStart(text[0], 0);
        run.setEnd(text.at(-1), text.at(-1).length);
        const rect = run.getBoundingClientRect();
        alignment.requireEdge(rail.size(rect), key + ' 原词宽度', full[i]);
        alignment.requireEdge(rail.leading(rect), key + ' 行首挂出', -start);
        alignment.requireEdge(rail.trailing(link.getBoundingClientRect()) - rail.trailing(rect), key + ' 行末挂出', end);
        alignment.requireEdge(width(link), key + ' 链接占宽', full[i] - start - end);
        alignment.requireEdge(plan[i].width, key + ' 候选宽', full[i] - start - end);
        count++;
      }
      Katsuji.resetHangAdjustments(host);
      if (!p.isEqualNode(saved) || !links.every(el => p.contains(el))) throw Error(mode + ' 链接未还原');
    }
    return count;
  }, modes);
  expect(count).toBe(110);
});

async function checkScaledSpacing(page, mode, zooms, sweep = false) {
  await openExactHost(page);
  const result = await page.evaluate(({ mode, zooms, sweep }) => {
    const host = document.querySelector('#host');
    const texts = [
      [189.5, '春风，AV To 字形，office work。乙，印刷，office work，To。春风又绿江南岸。'.repeat(2)],
      [441.67, '东，西，日，月，天，地，玄，黄，字，句，词，文，春，夏，秋，冬。'.repeat(sweep ? 4 : 3)],
      [263.35, '排版 ABC 中文 X y Z 语序 well known typographic examples, index 布局，横排，标点。'.repeat(sweep ? 2 : 1)],
    ];
    const samples = sweep ? [189.5, 263.35, 441.67].flatMap((width, i) =>
      texts.map(([, text]) => [width, text, i === 1 ? 'content-box' : 'border-box'])) : texts;
    let cases = 0;
    let checked = 0;
    for (const [parent, zoom] of zooms) {
      document.body.style.zoom = parent;
      for (const [width, text, model = 'border-box'] of samples) {
        const label = [mode, parent, zoom, width, model, text.slice(0, 8)].join(' ');
        const p = document.createElement('p');
        host.replaceChildren(p);
        p.style.cssText = 'font:18px/36px Georgia,serif;inline-size:' + width + 'px;writing-mode:' + mode +
          ';zoom:' + zoom + ';box-sizing:' + model + ';padding-inline:3.5px 3.875px;' +
          'border-inline:1px solid;border-inline-end-width:2.5px';
        p.textContent = text;
        Katsuji.apply(host);
        Katsuji.applyHangAvoidance(host, { lineBreakStrategy: 'optimal', hangingPunctuation: true, hanFallback: false });
        checked += alignment.checkContentBox(p, label);
        cases++;
      }
    }
    return { cases, checked };
  }, { mode, zooms, sweep });
  expect(result.cases).toBe(sweep ? 18 : 15);
  expect(result.checked).toBeGreaterThan(result.cases);
}

for (const mode of modes) test('小数缩放下多条标点缝和词距的误差不累积 · ' + mode, async ({ page }) => {
  await checkScaledSpacing(page, mode, [[0.8, 1], [1, 0.7], [1, 0.9], [1.125, 0.9], [1.5, 1.25]]);
});

if (process.env.KATSUJI_ZOOM_SWEEP === '1') {
  for (const scale of [1, 3]) test.describe('缩放扫描 · 屏幕倍率 ' + scale, () => {
    test.use({ deviceScaleFactor: scale });
    for (const mode of modes) for (const pair of [[0.7, 0.8], [0.9, 1.125], [1.25, 1.5]]) {
      test(mode + ' · ' + pair.join(' / '), async ({ page }) => {
        await checkScaledSpacing(page, mode, pair.map(zoom => [1, zoom]), true);
      });
    }
  });
}

for (const scale of [1, 1.25, 2.625]) test.describe('内边距与边框 · 屏幕倍率 ' + scale, () => {
  test.use({ deviceScaleFactor: scale });

  test('百分比和混合单位内边距按实际包含块计算，只取整一次', async ({ page }) => {
    await openExactHost(page);
    const cases = await page.evaluate(modes => {
      const host = document.querySelector('#host');
      let count = 0;
      for (const mode of modes) {
        host.style.cssText = 'inline-size:342.75px;block-size:311.625px;padding:3.025px 2px;writing-mode:' + mode;
        for (const zoom of [1, 0.75, 0.875, 1.1, 1.3, 1.625]) {
          for (const padding of ['2.5% 3.4%', 'calc(.25em + 1.2%) 4.45%', '2.75px 4.875px']) {
            const p = document.createElement('p');
            host.replaceChildren(p);
            p.style.cssText = 'font:18px/34px Georgia,serif;zoom:' + zoom + ';inline-size:256.5px;' +
              'box-sizing:border-box;border-inline:1.25px solid;padding-inline:' + padding;
            p.textContent = '印刷，古典，A little word，上中文和 kerning！杭州，古都风光，south west 排版。';
            Katsuji.apply(host);
            Katsuji.applyHangAvoidance(host, { hangingPunctuation: false, hanFallback: false });
            alignment.checkContentBox(p, [mode, zoom, padding].join(' '));
            count++;
          }
        }
      }
      return count;
    }, modes);
    expect(cases).toBe(90);
  });
});

for (const scale of [1, 2, 3]) test.describe('屏幕倍率 ' + scale, () => {
  test.use({ deviceScaleFactor: scale });

  test('带缩放边框的正文与撑满内容盒的空块同宽，读数与实排都贴边', async ({ page }) => {
    await openExactHost(page);
    const counts = await page.evaluate(modes => {
      const host = document.querySelector('#host');
      const count = { live: 0, planned: 0 };
      for (const mode of modes) for (const zoom of [0.8, 0.9, 1.125, 1.25, 1.5]) {
        for (const model of ['content-box', 'border-box']) for (const mixed of [false, true]) {
          const key = [mode, model, zoom, mixed ? '混排' : '方块字'].join(' ');
          const p = document.createElement('p');
          host.replaceChildren(p);
          p.style.cssText = 'font:18px/36px Georgia,serif;inline-size:189.5px;writing-mode:' + mode +
            ';zoom:' + zoom + ';box-sizing:' + model + ';border-inline:1px solid;padding-inline:3.5px 3.875px;' +
            (mixed ? 'border-inline-end-width:2.5px' : 'border-inline-start-width:2.5px');
          p.textContent = mixed ? '春风，AV To 字形，office work。乙，印刷，office work，To。春风又绿江南岸。' :
            '春风，江南，绿柳，花开。鸟儿鸣叫，风儿轻轻，花儿开了。绿柳，江南美景。今夜，举杯再会。';
          const control = p.cloneNode(false);
          const content = document.createElement('span');
          content.style.cssText = 'display:block;block-size:1em;inline-size:auto';
          control.append(content);
          Katsuji.apply(host);
          Katsuji.applyHangAvoidance(host, { hanFallback: false, hangingPunctuation: true });
          // Do not derive the expected edge from CSS border widths. Use
          // the actual content box of a second paragraph with the same CSS.
          const css = getComputedStyle(p);
          control.style.paddingInlineStart = css.paddingInlineStart;
          control.style.paddingInlineEnd = css.paddingInlineEnd;
          control.style.position = 'absolute';
          control.style.visibility = 'hidden';
          p.after(control);
          const rail = alignment.rails(p);
          const box = control.getBoundingClientRect();
          const inside = content.getBoundingClientRect();
          const start = rail.leading(inside) - rail.leading(box);
          const end = rail.trailing(inside) - rail.trailing(box);
          const width = rail.size(inside);
          const outer = p.getBoundingClientRect();
          alignment.requireEdge(rail.leading(outer) + start, key + ' 起边');
          alignment.requireEdge(rail.trailing(outer) + end, key + ' 末边');
          alignment.requireEdge(rail.width, key + ' 栏宽', width);
          const visual = Katsuji.measureBlockVisualLines(p).lines;
          const plan = Katsuji.measurePlannedLines(p);
          if (mixed) {
            for (const line of plan) alignment.requireEdge(line.target, key + ' 目标宽度', width);
            const edges = alignment.plannedEdges(p, plan, { label: key });
            for (const row of edges) {
              alignment.requireEdge(visual[row.i].renderedResidual, key + ' 余量读数', row.actual);
            }
            count.planned++;
          } else {
            if (plan.length) throw Error(key + ' 应检查浏览器初排');
            const rows = alignment.liveEdges(p, visual);
            const adjustable = rows.filter(row => row.checked && row.adjustable);
            if (!adjustable.length) throw Error(key + ' 没有可调整的行');
            for (const row of adjustable) {
              alignment.requireEdge(row.gap, key + ' 末字');
              alignment.requireEdge(row.edge, key + ' 行尾');
            }
            count.live++;
          }
          control.remove();
        }
      }
      return count;
    }, modes);
    expect(counts).toEqual({ live: 50, planned: 50 });
  });
});
