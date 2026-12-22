import { test, expect } from '@playwright/test';
import { cjkCases, cjkModes as modes } from '../support/cjk-samples.js';
import { openExactHost, openHost } from '../support/host.js';

const samples = [
  '甲乙，丙丁，戊己，庚辛。壬癸甲乙，丙丁戊己庚辛壬癸。甲乙。丙丁',
  '「春江花月夜」张若虚。花间一壶酒，独酌无相亲。举杯邀明月，对影成三人。',
  '在做网页排版时，常规会在屏幕左右放下甚至达到接近正文框两倍大小的剩余空间。说明了，横排与现代的横向显示器其实是不兼容的。',
  '时雨将临。「春」来访后，门口<span>「</span>秋」还笑，犹有余味。风声，雨声，读书声。',
  '山边，<b>树下</b>，几只喜鹊在打<span>架</span>。蟋蟀唧唧，晚风徐徐。<i>青草池塘</i>处处蛙。',
  '天地玄黄，宇宙洪荒。<br>日月盈昃，辰宿列张。<br>寒来暑往，秋收冬藏。余下末行。',
  '往外走……会不会很冷？我又问道：「你在做什么？」她說：「我在等你。」',
  '且战且走，又行十余里。〔甲〕第一场《春雨》：「这个说法对吗？」〔乙〕好。',
  '父曰：「夕阳西下的时候，太阳「沉」下去了。」子答：「可是，明天还会再来的。」',
  '春，夏，秋，冬。书、画、剑，诗、酒、花；古人云：「行千里路，读万卷书。」',
  '读<ruby>书<rt>しょ</rt></ruby>，学而时习之，不亦说乎？知之为知之，不知为不知，是知也。',
  '纵排下，<ruby>你<rt>にんきもの</rt></ruby>在看<ruby>山<rt>やま</rt></ruby>，山上的<ruby>树<rt>き</rt></ruby>也在看你。好久不见。',
  '今日<ruby jukugo>承<rt>うけたまわ</rt>知<rt>し</rt></ruby>。前人如此記載：「和歌のこと。」次の一行。',
  '《古籍》「甲」　「乙」──第三章、……短句。<br><br>天地玄黃……——宇宙洪荒。',
  ' <span>风起</span>，\n <em>云涌</em>，\n <span>风雨</span>，果如其言。\n 疾风劲草，何其壮哉。',
  '东风夜放花千树，<a href="#">更吹落，星如雨。</a>宝马雕车香满路。凤箫声动，玉壶光转。',
  '对比发生在「旧」和「新」之间，研究者认为：<u>工具不等于目的</u>。所谓「新」是相对的。',
  '<span>「</span><i>新闻内容</i>」和「图画」应该相配。甲乙丙丁戊己庚辛壬癸。',
];
const widths = [
  97.25, 98.5, 101.75, 110, 116.5, 128.125, 129.5, 138.75, 142, 148,
  150.25, 157.25, 166.5, 185, 196.125, 240, 258.95, 270, 321.75,
];

test('试压入要量完整个不可拆分组，并按新行尾判断原标点后缝能不能收', async ({ page }) => {
  await openHost(page);
  const result = await page.evaluate(async modes => {
    const host = document.querySelector('#host');
    host.removeAttribute('id');
    const samples = [
      ['甲乙丙丁戊，', '己'],
      ['甲乙、', '<span style="white-space:nowrap">丙丁戊己</span>'],
      ['甲乙，', '<span style="white-space:nowrap">丙<u>丁戊</u>己</span>'],
    ];
    const errors = [];
    for (const mode of modes) for (const [before, group] of samples) {
      host.style.cssText = 'font:20px/1.6 "Songti SC",serif;writing-mode:' + mode;
      const p = document.createElement('p');
      p.style.cssText = 'margin:0;text-indent:0';
      p.innerHTML = before + group + '庚辛壬癸';
      host.replaceChildren(p);
      await document.fonts.ready;
      const full = p.textContent.slice(0, -4);
      const natural = alignment.plainAdvance(p, full);
      const throughBody = alignment.plainAdvance(p, before.slice(0, -1));
      const original = p.querySelector('span');
      Katsuji.apply(host);
      for (const strategy of ['auto', 'local']) for (const reduction of [4, 14]) {
        const fits = reduction < 10;
        // A single full-weight gap can shrink by half an em.
        if (!fits && !original) continue;
        p.style.inlineSize = natural - reduction + 'px';
        const saved = p.cloneNode(true);
        Katsuji.applyHangAvoidance(host, {
          lineBreakStrategy: strategy, hanFallback: false, snapToEm: false, hangingPunctuation: false,
        });
        const key = [mode, strategy, reduction, before, group].join(' ');
        const visual = Katsuji.measureBlockVisualLines(p).lines;
        const rows = alignment.physicalRows(p, visual);
        const first = rows[0];
        if (first.text !== (fits ? full : before)) errors.push([key, first.text, first.gap]);
        else {
          const remaining = fits ? 0 : alignment.rails(p).width - throughBody - 10;
          alignment.requireEdge(first.start, key + ' 句首');
          alignment.requireEdge(first.gap, key + ' 正文末字', remaining);
          alignment.requireEdge(visual[0].renderedResidual, key + ' 实测余量', remaining);
          if (!fits) alignment.requireEdge(first.beforeStop, key + ' 半角标点前', remaining + 10);
        }
        if (original && (!p.contains(original) || !rows.some(row => row.text.includes(original.textContent)))) {
          throw Error(key + ' 作者的不可拆分组被拆开或替换 ' + rows.map(row => row.text).join('/'));
        }
        Katsuji.resetHangAdjustments(host);
        if (!p.isEqualNode(saved)) throw Error(key + ' 复位失败');
      }
    }
    return errors;
  }, modes);
  expect(result).toEqual([]);
});

test('临界行只差半格时不能把预留的折行余量算进标点缝', async ({ page }) => {
  await openHost(page);
  const results = await page.evaluate(async modes => {
    const host = document.querySelector('#host');
    host.removeAttribute('id');
    const errors = [];
    let checked = 0;
    for (const mode of modes) for (const prefix of ['甲，乙丙丁戊', '甲，乙，丙丁']) {
      host.style.cssText = 'font:16px/1.5 PingFang SC,sans-serif;writing-mode:' + mode;
      const p = document.createElement('p');
      p.style.margin = '0';
      p.textContent = prefix + '己庚辛壬';
      host.replaceChildren(p);
      await document.fonts.ready;
      const natural = alignment.plainAdvance(p, prefix);
      const shorter = prefix.slice(0, -1);
      const previous = alignment.plainAdvance(p, shorter);
      Katsuji.apply(host);
      const decide = Katsuji.config.hang.strategyDecider;
      for (const [snapToEm, left] of [[true, 8], [false, 8], [false, 7.875], [false, 11]]) {
        p.style.inlineSize = (natural - left + (snapToEm ? 8 : 0)) + 'px';
        p.style.textIndent = snapToEm ? '8px' : '0';
        const before = p.cloneNode(true);
        const calls = [];
        Katsuji.applyHangAvoidance(host, {
          snapToEm, hanFallback: false, hangingPunctuation: false,
          hang: { strategyDecider(...args) { calls.push(args); return decide(...args); } },
        });
        const lines = alignment.liveEdges(p);
        const [first] = lines;
        const target = alignment.rails(p).width - parseFloat(getComputedStyle(p).textIndent);
        const need = natural - target;
        const expected = need <= 8.01 ? prefix : shorter;
        const key = [mode, prefix, snapToEm, left].join(' ');
        alignment.requireEdge(first.edge, key + ' 末边');
        if (first.text !== expected || calls.length !== 1) {
          errors.push({ key, expected, actual: first.text, target, need, calls });
        } else if (expected === prefix) {
          alignment.requireEdge(calls[0][0] * 16, key + ' 压入量', need);
          alignment.requireEdge(calls[0][2] * 16, key + ' 推出量', target - previous);
        }
        if (lines.length !== 2 || lines.map(line => line.text).join('') !== p.textContent) throw Error(key + ' 行数或内容错误');
        Katsuji.resetHangAdjustments(host);
        if (!p.isEqualNode(before)) throw Error(key + ' 复位失败');
        checked++;
      }
    }
    return { errors, checked };
  }, modes);
  expect(results.checked).toBe(40);
  expect(results.errors).toEqual([]);
});

test('临界行中已有的注音不能被补给标点的余量挤到下一行', async ({ page }) => {
  await openExactHost(page);
  const checked = await page.evaluate(async modes => {
    const host = document.querySelector('#host');
    host.removeAttribute('id');
    const verified = [];
    for (const mode of modes) for (const width of [159.25, 160.75, 164]) {
      host.style.cssText = 'font:18.5px/1.5 PingFang SC,sans-serif;writing-mode:' + mode;
      const p = document.createElement('p');
      p.style.cssText = 'margin:0;inline-size:' + width + 'px;box-sizing:border-box;text-indent:1em';
      p.innerHTML = '唐詩、宋詞。<ruby>𠮷<rt>kichi</rt></ruby>野山の桜は、今日も美しい。終。';
      host.replaceChildren(p);
      await document.fonts.ready;
      Katsuji.apply(host);
      Katsuji.relaxBuiltinLineBreak(host);
      const before = p.cloneNode(true);
      const ruby = p.querySelector('ruby');
      const range = new Range();
      range.selectNodeContents(p.firstChild);
      const rail = alignment.rails(p);
      const sameRow = Math.abs(rail.cross(range.getClientRects()[0]) - rail.cross(ruby.getBoundingClientRect())) < 9;
      for (const force of [false, true]) {
        const decisions = [];
        const decide = Katsuji.config.hang.strategyDecider;
        Katsuji.applyHangAvoidance(host, { hangingPunctuation: false, hanFallback: false,
          hang: { strategyDecider(...args) {
            const choice = force ? 'push' : decide(...args);
            decisions.push(choice);
            return choice;
          } },
        });
        const [first] = alignment.liveEdges(p);
        if (sameRow && decisions[0] === 'push') {
          const key = mode + ' ' + width + ' ' + (force ? 'push' : 'default');
          verified.push({ mode, key, text: first.text });
          alignment.requireEdge(first.edge, key);
        }
        Katsuji.resetHangAdjustments(host);
        if (!p.isEqualNode(before) || p.querySelector('ruby') !== ruby) throw Error('复位未还原注音');
      }
    }
    return verified;
  }, modes);
  expect([...new Set(checked.map(row => row.mode))]).toEqual(modes);
  expect(checked.filter(row => !row.text.includes('𠮷'))).toEqual([]);
});

test('临界行可用的半倍缝合计按逐行上限复核，抽不回注音时仍保住原句末', async ({ page }) => {
  await openExactHost(page);
  const errors = await page.evaluate(async modes => {
    const host = document.querySelector('#host');
    host.removeAttribute('id');
    Katsuji.setPunctConfig({ punctAlign: 'center', rotateColon: true });
    const options = { hanFallback: false, hangingPunctuation: { hangRight: 'stops', hangLeftIndent: true } };
    const wrong = [];
    for (const mode of modes) {
      host.style.cssText = 'font:16px/1.5 PingFang SC,sans-serif;writing-mode:' + mode;
      const p = document.createElement('p');
      p.style.cssText = 'margin:0;box-sizing:border-box';
      p.textContent = '天地玄黃、今日天晴';
      host.replaceChildren(p);
      await document.fonts.ready;
      const full = alignment.plainAdvance(p, '天地玄黃、今');
      const body = alignment.plainAdvance(p, '天地玄黃');
      Katsuji.apply(host);
      // The side gutters together occupy 1em. 9px is within 0.61em and 11px exceeds it.
      for (const need of [9, 11]) {
        p.style.inlineSize = (full - need + 16) + 'px';
        Katsuji.applyHangAvoidance(host, options);
        const [first] = alignment.liveEdges(p);
        const target = alignment.rails(p).width;
        alignment.requireEdge(target, '扣除两侧悬挂沟', full - need);
        const expected = need === 9 ? '天地玄黃、今' : '天地玄黃、';
        const gap = need === 9 ? 0 : target - body;
        alignment.requireEdge(first.edge, mode + ' 行尾', gap);
        if (first.text !== expected || first.hang !== (need === 11)) {
          wrong.push({ mode, need, text: first.text, gap, actual: first.edge });
        }
        Katsuji.resetHangAdjustments(host);
      }
      p.style.cssText = 'margin:0;box-sizing:border-box;font-size:18.5px;text-indent:1em;inline-size:159.25px';
      p.innerHTML = '唐詩、宋詞。<ruby>𠮷<rt>kichi</rt></ruby>野山の桜は、今日も美しい。終。';
      Katsuji.apply(host);
      const before = p.cloneNode(true);
      const ruby = p.querySelector('ruby');
      Katsuji.applyHangAvoidance(host, options);
      const rows = alignment.liveEdges(p);
      const [first] = rows;
      for (const row of rows) {
        if (row.checked) alignment.requireEdge(row.edge, mode + ' 句末 ' + row.text);
      }
      if (!first.text.startsWith('唐詩、宋詞。')) wrong.push({ mode, text: first.text });
      Katsuji.resetHangAdjustments(host);
      if (!p.isEqualNode(before) || p.querySelector('ruby') !== ruby) throw Error('复位未还原注音');
    }
    return wrong;
  }, modes);
  expect(errors).toEqual([]);
});

test('自动排版只在能消除后行缺口时尝试多处标点分担，不动已齐区间', async ({ page }) => {
  await openExactHost(page);
  const failures = await page.evaluate(async modes => {
    const host = document.querySelector('#host');
    host.removeAttribute('id');
    const wrong = [];
    for (const mode of modes) {
      host.style.cssText = 'font:16px/1.5 PingFang SC,sans-serif;writing-mode:' + mode;
      const p = document.createElement('p');
      p.style.margin = '0';
      const two = '甲，乙，丙丁';
      const one = '甲，乙丙丁戊';
      p.innerHTML = two + '戊己庚辛壬<br>' + one + '己庚辛壬癸<br>' + two + '戊己';
      host.replaceChildren(p);
      await document.fonts.ready;
      const width = alignment.plainAdvance(p, two) - 12;
      p.style.inlineSize = width + 'px';
      Katsuji.apply(host);
      const before = p.cloneNode(true);
      const stops = [...p.querySelectorAll('br')];
      function render(lineBreakStrategy, step) {
        const options = { lineBreakStrategy, hanFallback: false, hangingPunctuation: false };
        const segmenter = Intl.Segmenter.prototype;
        const original = segmenter.segment;
        let scans = 0;
        segmenter.segment = function (text) {
          if (text.startsWith(two)) scans++;
          return original.call(this, text);
        };
        try {
          if (step) {
            let n = 0;
            while (Katsuji.stepHangAvoidance(host, options)) if (++n > 18) throw Error('逐行排版没有结束');
          } else Katsuji.applyHangAvoidance(host, options);
        } finally {
          segmenter.segment = original;
        }
        if (scans !== 1) throw Error(mode + ' 对同一段原文划分了 ' + scans + ' 次字素');
        const sections = [[]];
        for (const row of alignment.liveEdges(p)) {
          sections.at(-1).push([row.text, row.edge]);
          if (row.hard) sections.push([]);
        }
        if (sections.length !== 3 || !stops.every(node => p.contains(node))) throw Error('原始硬断改变');
        if (p.querySelector('[data-ts-plan-gap-kind="han"]')) throw Error('增加了汉字间距');
        const gaps = [...p.querySelectorAll('.ts-gap')].slice(0, 2).map(g => {
          const css = getComputedStyle(g);
          return parseFloat(css.marginInlineStart) + parseFloat(css.paddingInlineStart);
        });
        Katsuji.resetHangAdjustments(host);
        if (!p.isEqualNode(before)) throw Error('复位后原文改变');
        return { sections, gaps };
      }
      const local = render('local');
      const auto = render('auto');
      const [first, oneGap, already] = auto.sections;
      if (local.sections[0].length !== 3 || local.sections[0][1][1] < 1) throw Error(mode + ' 缺少真实短行对照');
      alignment.requireEdge(first[0][1], mode + ' 多处标点分担后的行尾');
      for (const gap of auto.gaps) alignment.requireEdge(gap, mode + ' 单处标点压入量', -6);
      if (first.length !== 2 || first[0][0] !== two || auto.gaps.length !== 2 ||
          JSON.stringify(oneGap) !== JSON.stringify(local.sections[1]) ||
          JSON.stringify(already) !== JSON.stringify(local.sections[2]) ||
          JSON.stringify(auto) !== JSON.stringify(render('auto', true))) wrong.push({ mode, auto });
    }
    return wrong;
  }, modes);
  expect(failures).toEqual([]);
});

test('自动排版不能为了临界行多收一组让后面本可齐边的行留空', async ({ page }) => {
  await openHost(page);
  const gaps = await page.evaluate(async modes => {
    const host = document.querySelector('#host');
    host.removeAttribute('id');
    document.body.style.cssText = 'font-family:PingFang SC,sans-serif;margin:8px';
    const failures = [];
    Katsuji.setPunctConfig({ punctAlign: 'center', rotateColon: true });
    for (const mode of modes) {
      host.style.cssText = 'writing-mode:' + mode + ';font-size:16px;line-height:1.5';
      const p = document.createElement('p');
      p.style.cssText = 'margin:0;inline-size:98.5px;box-sizing:border-box;text-indent:1em';
      p.innerHTML = '「首行」有字。<br>「次行」有字，<em>天地</em>玄黃，<u>宇宙</u>洪荒。<br>尾。';
      host.replaceChildren(p);
      await document.fonts.ready;
      Katsuji.apply(host);
      const before = p.cloneNode(true);
      const originals = [...p.querySelectorAll('em,u,br')];
      const opts = { hanFallback: false, hangingPunctuation: { hangRight: 'stops', hangLeftIndent: true } };
      const render = (options, step = false) => {
        if (step) {
          let n = 0;
          while (Katsuji.stepHangAvoidance(host, options)) if (++n > 16) throw Error('逐行排版没有结束');
        } else Katsuji.applyHangAvoidance(host, options);
        const rows = alignment.liveEdges(p);
        if (!originals.every(node => p.contains(node)) || rows.filter(row => row.hard).length !== 2 ||
            rows.at(-1).text !== '尾。' || p.querySelector('[data-ts-plan-gap-kind="han"]')) {
          throw Error(mode + ' 硬断、正文节点或汉字密排改变');
        }
        Katsuji.resetHangAdjustments(host);
        if (!p.isEqualNode(before)) throw Error(mode + ' 复位后原文改变');
        return rows.map(({ text, checked, edge, hard }) => ({ text, checked, edge, hard }));
      };
      const whole = render(opts);
      const stepped = render(opts, true);
      if (JSON.stringify(whole) !== JSON.stringify(stepped)) throw Error(mode + ' 逐行与整段结果不同');
      const start = whole.findIndex(row => row.text.includes('次'));
      if (start < 0 || !whole[start].checked) throw Error(mode + ' 未找到第二段的软断');
      for (const row of whole.slice(start)) {
        if (row.checked && !(Math.abs(row.edge) < 0.05)) failures.push({ mode, ...row });
      }
      // Explicit local choices must be reproducible without a second call to the author's policy.
      const decide = Katsuji.config.hang.strategyDecider;
      const custom = lineBreakStrategy => {
        const calls = [];
        const rows = render({ ...opts, lineBreakStrategy, hang: { strategyDecider(...args) {
          calls.push(args);
          return decide(...args);
        } } });
        return { calls, rows };
      };
      // An explicit 'none' preserves natural gaps even when the same return
      // from the built-in selector would still permit a final edge correction.
      const local = custom('local');
      if (!local.calls.length || local.calls.length > local.rows.length ||
          JSON.stringify(custom('auto')) !== JSON.stringify(local)) {
        throw Error(mode + ' 重复调用或改写了作者的决定');
      }
    }
    return failures;
  }, modes);
  expect(gaps).toEqual([]);
});

test('临界行复核消除过宽标点缝后，仍要比较让下一行多留一字的方案', async ({ page }) => {
  await openExactHost(page);
  const failures = await page.evaluate(async () => {
    const host = document.querySelector('#host');
    host.style.width = 'auto';
    const failures = [];
    for (const mode of ['horizontal-tb', 'sideways-lr', 'sideways-rl']) {
      if (!CSS.supports('writing-mode', mode)) continue;
      for (const width of [101.75 - 1 / 64, 101.75, 101.75 + 1 / 64]) {
        const p = document.createElement('p');
        p.style.cssText = 'margin:0;font-size:18.5px;line-height:1.6;padding-inline:2.0625px 3.875px;' +
          'inline-size:' + width + 'px;writing-mode:' + mode;
        p.textContent = '父曰：「夕阳西下的时候，太阳「沉」下去了。」子答：「可是，明天还会再来的。」';
        host.replaceChildren(p);
        await document.fonts.ready;
        const rail = alignment.rails(p);
        // A feasible sequence has five unspaced characters on each
        // rigid line. Compare the worst edge, not a particular break.
        const limit = Math.max(0, ...['阳西下的时', '天还会再来'].map(s => rail.width - alignment.plainAdvance(p, s)));
        Katsuji.apply(host);
        const saved = p.cloneNode(true);
        Katsuji.applyHangAvoidance(host, { snapToEm: false, hangingPunctuation: false, hanFallback: false });
        const rows = alignment.liveEdges(p);
        const worst = Math.max(...rows.filter(r => r.checked).map(r => Math.abs(r.edge)));
        if (!Number.isFinite(worst) || worst > limit + 0.05) {
          failures.push({ mode, width, limit, worst, text: rows.map(r => r.text) });
        }
        Katsuji.resetHangAdjustments(host);
        if (!saved.isEqualNode(p)) throw Error('段尾复核后没有复位');
      }
    }
    return failures;
  });
  expect(failures).toEqual([]);
});

test('临界行前移断点时保留原节点、不拆组、不跨硬断，也不重试作者回调', async ({ page }) => {
  await openExactHost(page);
  const report = await page.evaluate(async () => {
    const host = document.querySelector('#host');
    host.style.width = 'auto';
    const p = document.createElement('p');
    p.style.cssText = 'margin:0;text-indent:0;font-size:18.5px;line-height:1.6;inline-size:101.734375px';
    p.innerHTML = '「可是，明<u>𠮷</u>还会再来的。」<br>' +
      '「可是，<span style="white-space:nowrap">明天</span>还会再来的。」<br>' +
      '「可是，明天<br>还会再来的。」';
    host.replaceChildren(p);
    await document.fonts.ready;
    const end = alignment.rails(p).width - alignment.plainAdvance(p, '𠮷还会再来');
    const nodes = [...p.querySelectorAll('u,span,br'), p.querySelector('u').firstChild];
    Katsuji.apply(host);
    const before = p.cloneNode(true);
    const decide = Katsuji.config.hang.strategyDecider;
    function render(lineBreakStrategy, step = false, callback = false) {
      const calls = [];
      const options = { lineBreakStrategy, hangingPunctuation: false, hanFallback: false };
      if (callback) options.hang = { strategyDecider(...args) {
        calls.push(args);
        return decide(...args);
      } };
      if (step) {
        let n = 0;
        while (Katsuji.stepHangAvoidance(host, options)) if (++n > 24) throw Error('单步没有结束');
      } else Katsuji.applyHangAvoidance(host, options);
      const sections = [[]];
      for (const { text, hard, checked, edge } of alignment.liveEdges(p)) {
        sections.at(-1).push({ text, checked, edge });
        if (hard) sections.push([]);
      }
      if (!nodes.every(node => p.contains(node)) || p.querySelector('[data-ts-plan-gap-kind="han"]')) {
        throw Error('正文节点或密排改变');
      }
      Katsuji.resetHangAdjustments(host);
      if (!before.isEqualNode(p) || !nodes.every(node => p.contains(node))) throw Error('复位不完整');
      return { sections, calls };
    }
    const whole = render('auto');
    const local = render('local', false, true);
    if (JSON.stringify(whole) !== JSON.stringify(render('auto', true))) throw Error('逐行和整段结果不同');
    if (!local.calls.length || JSON.stringify(local) !== JSON.stringify(render('auto', false, true))) {
      throw Error('重试或改写了作者的挤推选择');
    }
    return { end, sections: whole.sections };
  });
  const { sections, end } = report;
  expect(sections.map(rows => rows.map(row => row.text).join(''))).toEqual([
    '「可是，明𠮷还会再来的。」', '「可是，明天还会再来的。」', '「可是，明天', '还会再来的。」',
  ]);
  expect(sections[0].some(row => row.text.includes('𠮷'))).toBe(true);
  const soft = sections[0].filter(row => row.checked);
  expect(soft.length).toBeGreaterThan(0);
  expect(Math.max(...soft.map(row => Math.abs(row.edge)))).toBeLessThan(end + 0.05);
  expect(sections[1].some(row => row.text.includes('明天'))).toBe(true);
});

test('临界行量宽少算时已选的压入仍要落实，两种竖排都不应意外折行', async ({ page }) => {
  await openExactHost(page);
  const failed = await page.evaluate(async () => {
    const host = document.querySelector('#host');
    host.style.width = 'auto';
    Katsuji.setPunctConfig({ punctAlign: 'center', rotateColon: true });
    const text = '春，夏，秋，冬。书、画、剑，诗、酒、花；古人云：「行千里路，读万卷书。」';
    const failed = [];
    for (const mode of ['vertical-rl', 'vertical-lr']) for (const step of [-1 / 60, 0, 1 / 60]) {
      const p = document.createElement('p');
      p.style.cssText = 'margin:0;font-size:18.5px;line-height:1.6;padding-inline:2.0625px 3.875px;' +
        'writing-mode:' + mode + ';inline-size:' + (185 + step) + 'px';
      p.textContent = text;
      host.replaceChildren(p);
      await document.fonts.ready;
      Katsuji.apply(host);
      const before = p.cloneNode(true);
      const decide = Katsuji.config.hang.strategyDecider;
      const options = { hangingPunctuation: { hangRight: 'stops', hangLeftIndent: true }, hanFallback: false };
      for (const policy of ['auto', 'local', 'callback']) {
        let calls = 0;
        const strategy = policy === 'callback' ? { hang: { strategyDecider(...args) {
          calls++;
          return decide(...args);
        } } } : { lineBreakStrategy: policy };
        Katsuji.applyHangAvoidance(host, { ...options, ...strategy });
        const rows = alignment.liveEdges(p);
        const soft = rows.filter(row => row.checked);
        if (rows.map(row => row.text).join('') !== text || !soft.length ||
            (policy === 'callback' && (!calls || calls > rows.length))) throw Error('缺字或重复调用');
        for (const row of soft) {
          if (!(Math.abs(row.edge) < 0.05 && Math.abs(row.gap) < 0.05)) {
            failed.push({ mode, step, policy, text: row.text, edge: row.edge, gap: row.gap });
          }
        }
        Katsuji.resetHangAdjustments(host);
        if (!p.isEqualNode(before)) throw Error('复位不完整');
      }
    }
    return failed;
  });
  expect(failed).toEqual([]);
});

test('竖排连写括号只还原朝外的空白，逐行排版也能让末字与句号贴边', async ({ page }) => {
  await openHost(page);
  const checked = await page.evaluate(async () => {
    const host = document.querySelector('#host');
    host.removeAttribute('id');
    document.body.style.cssText = 'font-family:PingFang SC,sans-serif;margin:8px';
    Katsuji.setPunctConfig({ jisStrict: true });
    const options = { snapToEm: false, hangingPunctuation: { hangRight: 'all', hangLeft: true }, hanFallback: false };
    const tail = '天地玄黃宇宙洪荒。';
    let count = 0;
    for (const mode of ['vertical-rl', 'vertical-lr']) {
      for (const [size, cells, text, after] of [
        [18.5, 7, '「『海』」：山；川。', tail],
        [20, 6.75, '〈《海》〉：山；川。', '<br>' + tail],
        [20, 7, '「『海』」：山；川。', ''],
        [20, 7, '「『海』」：甲乙丙', tail],
        [16, 8, '「『海』」：山；川。', 'さっきのページには小さなぁ。'],
        [16, 8.5, '「『海』」：山；川。', 'さっきのページには小さなぁ。'],
        [20, 8, '「『海』」：山；川。', '<br>' + tail],
      ]) {
        host.style.cssText = 'writing-mode:' + mode + ';font-size:' + size + 'px;line-height:1.5';
        const p = document.createElement('p');
        p.style.cssText = 'margin:0;inline-size:' + ((cells + 1) * size) + 'px;box-sizing:border-box';
        p.innerHTML = text + after;
        host.replaceChildren(p);
        await document.fonts.ready;
        Katsuji.apply(host);
        const before = p.cloneNode(true);
        const br = p.querySelector('br');
        for (const lineBreakStrategy of ['auto', 'local']) {
          Katsuji.applyHangAvoidance(host, { ...options, lineBreakStrategy });
          const key = [mode, text, cells, lineBreakStrategy].join(' ');
          const rows = alignment.liveEdges(p);
          const first = rows[0];
          const natural = cells === 8 && after.startsWith('<br>');
          if (first.text !== text || first.checked === natural || first.hang !== (!natural && text.endsWith('。'))) {
            throw Error(key + ' 意外换行或悬挂错误 ' + JSON.stringify(first));
          }
          if (!natural) {
            const short = Math.max(0, cells - 8) * size;
            alignment.requireEdge(first.gap, key + ' 正文末字', short);
            alignment.requireEdge(first.edge, key + ' 正文末边', short);
          }
          const inside = [...p.querySelectorAll('.ts-half-punct')].filter(el => text.slice(1, 5).includes(el.textContent));
          if (inside.length !== 3) throw Error(key + ' 缺少连写括号');
          const shares = inside.map((el, i) => {
            const css = getComputedStyle(el);
            const lead = parseFloat(css.marginInlineStart);
            const end = parseFloat(css.marginInlineEnd);
            alignment.requireEdge(i ? lead : end, key + ' 括号朝内一侧');
            return i ? end : lead;
          });
          if (natural) {
            for (const width of shares) alignment.requireEdge(width, key + ' 自然收尾不能补空');
          } else {
            if (!shares.every(v => v > 0 && v <= size / 2) || Math.max(...shares) - Math.min(...shares) >= 0.05) {
              throw Error(key + ' 还原量不均 ' + shares);
            }
            if (size === 20) alignment.requireEdge(shares.reduce((a, b) => a + b), key + ' 还原总量', (cells - 6.5) * size);
            if (cells >= 8) for (const share of shares) alignment.requireEdge(share, key + ' 还原半格', size / 2);
          }
          if (p.querySelector('[data-ts-plan-gap-kind="han"]')) throw Error(key + ' 汉字间补白');
          Katsuji.resetHangAdjustments(host);
          if (!p.isEqualNode(before) || (br && !p.contains(br))) throw Error(key + ' 复位不完整');
          count++;
        }
      }
    }
    return count;
  });
  expect(checked).toBe(28);
});

test('临界行移下正文和闭引号，原行末的半宽与锁缝不能带到行中', async ({ page }) => {
  await openHost(page);
  const checked = await page.evaluate(async () => {
    const host = document.querySelector('#host');
    host.removeAttribute('id');
    document.body.style.cssText = 'font-family:PingFang SC,sans-serif;margin:8px';
    const results = [];
    for (const mode of ['vertical-rl', 'vertical-lr']) {
      host.style.cssText = 'writing-mode:' + mode + ';font-size:16px;line-height:1.5';
      const p = document.createElement('p');
      p.style.cssText = 'margin:0;inline-size:98.5px;box-sizing:border-box;text-indent:1em';
      p.innerHTML = '導入「<span>東京</span>」漢字、<span style="white-space:nowrap">大和言葉</span>の世界。詩歌の一節。';
      const city = p.firstElementChild;
      const word = p.lastElementChild;
      host.replaceChildren(p);
      await document.fonts.ready;
      Katsuji.apply(host);
      const before = p.cloneNode(true);
      Katsuji.applyHangAvoidance(host, { hangingPunctuation: false, hanFallback: false });
      const rows = alignment.liveEdges(p);
      const text = rows.map(row => row.text);
      if (text.join('') !== '導入「東京」漢字、大和言葉の世界。詩歌の一節。' ||
          !text.some(s => s.includes('大和言葉')) || text.some(s => s.startsWith('」') || s.endsWith('「'))) {
        throw Error('组内出现了断点或丢字 ' + text.join('/'));
      }
      if (text.some(s => s.includes('」漢')) && [...p.querySelectorAll('.ts-half-punct,.ts-line-end-half')]
          .some(box => box.textContent === '」')) throw Error('行中仍保留行尾半宽');
      if (!p.contains(city) || !p.contains(word)) throw Error('原文节点丢失');
      const soft = rows.filter(row => row.checked);
      for (const row of soft) {
        alignment.requireEdge(row.edge, mode + ' ' + row.text);
        alignment.requireEdge(row.gap, mode + ' ' + row.text + ' 末字');
      }
      results.push(soft.length);
      Katsuji.resetHangAdjustments(host);
      if (!p.isEqualNode(before) || !p.contains(city) || !p.contains(word)) throw Error('复位不完整');
    }
    return results;
  });
  expect(checked.every(n => n >= 3)).toBe(true);
});

test('临界行复核要保住后行已有的三个字位，不能把缺口挪到问号前', async ({ page }) => {
  await openExactHost(page);
  const failures = await page.evaluate(async modes => {
    const host = document.querySelector('#host');
    host.removeAttribute('id');
    document.body.style.cssText = 'font-family:PingFang SC,sans-serif;margin:8px';
    const wrong = [];
    for (const mode of modes) for (const narrow of [true, false]) {
      Katsuji.applyPunctPreset('default');
      Katsuji.setPunctConfig(narrow ? { jisStrict: true } : { punctAlign: 'center', rotateColon: true });
      host.style.cssText = 'writing-mode:' + mode + ';font-size:16px;line-height:1.5';
      const p = document.createElement('p');
      p.style.cssText = 'margin:0;inline-size:98.5px;box-sizing:border-box;text-indent:1em';
      p.innerHTML = narrow ? '《古籍》「甲」　「乙」──第三章、……短句。<br><br>天地玄黃……——宇宙洪荒。'
        : '曰：「天、地」。朝，夕。空？！「『海』」：山；川。さっきのページには小さなぁ。';
      host.replaceChildren(p);
      await document.fonts.ready;
      Katsuji.apply(host);
      const original = p.cloneNode(true);
      const three = alignment.plainAdvance(p, '第三章');
      const hangingPunctuation = narrow ? { hangRight: 'all', hangLeft: true } : { hangRight: 'stops', hangLeftIndent: true };
      for (const snapToEm of [true, false]) {
        Katsuji.applyHangAvoidance(host, { hangingPunctuation, snapToEm, hanFallback: false });
        const rail = alignment.rails(p);
        const rows = alignment.liveEdges(p);
        const key = mode + ' snap=' + snapToEm;
        if (narrow) {
          // The text before the hard break can keep at least three cells
          // on every full-width soft line, including the one with 第三.
          const end = rows.findIndex(row => row.hard);
          if (end < 2 || !rows.some(row => row.text.includes('第'))) throw Error(key + ' 未找到原文或硬断');
          for (const row of rows.slice(1, end)) {
            if (!row.checked || !(row.edge > -0.05 && row.edge < rail.width - three + 0.05)) wrong.push({ key, row });
          }
        } else {
          // Read the gap between the actual characters, independently of
          // the number of generated nodes and the CSS that supplies it.
          const range = new Range();
          function glyph(ch) {
            const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
            while (walker.nextNode()) {
              const node = walker.currentNode;
              const i = node.data.indexOf(ch);
              if (i < 0) continue;
              range.setStart(node, i);
              range.setEnd(node, i + 1);
              return range.getBoundingClientRect();
            }
            throw Error(key + ' 缺字 ' + ch);
          }
          const empty = glyph('空');
          const question = glyph('？');
          const space = rail.trailing(empty) - rail.hanging(question);
          if (Math.abs(rail.cross(empty) - rail.cross(question)) >= 8 || !(Math.abs(space) < 8.05)) {
            wrong.push({ key, space, lines: rows.map(row => row.text) });
          }
        }
        Katsuji.resetHangAdjustments(host);
        if (!p.isEqualNode(original)) throw Error(key + ' 复位后原文改变');
      }
    }
    return wrong;
  }, modes);
  expect(failures).toEqual([]);
});

test('标点缝旁的空白按浏览器实际保留的宽度计入，补齐不能把原有的字挤到下行', async ({ page }) => {
  await openExactHost(page);
  const results = await page.evaluate(modes => {
    const host = document.querySelector('#host');
    const range = new Range();
    const failures = [];
    for (const mode of modes) {
      const axis = mode === 'horizontal-tb' ? 'width' : 'height';
      const p = document.createElement('p');
      p.style.cssText = 'writing-mode:' + mode + ';font-size:18.5px;line-height:1.6;' +
        'padding-inline:2.0625px 3.875px;inline-size:400px';
      host.replaceChildren(p);
      for (const html of ['甲乙，\n 丙丁', '甲乙，  丙丁 ', '甲乙，<span>\n   </span><b>丙丁</b>',
        '甲乙，<span>　</span>丙丁', '甲乙，丙丁　', '甲乙，丙丁&nbsp;', '甲乙，丙丁   ']) {
        p.innerHTML = html;
        Katsuji.apply(host);
        range.selectNodeContents(p);
        const expected = range.getBoundingClientRect()[axis];
        const lines = Katsuji.measureBlockVisualLines(p).lines;
        if (lines.length !== 1) throw Error(mode + ' 需要单行原文');
        try { alignment.requireEdge(lines[0].charWidthPx, mode + ' ' + html, expected); }
        catch (error) { failures.push(error.message); }
      }
      for (const width of [128.125, 129.5]) {
        p.style.inlineSize = width + 'px';
        p.innerHTML = ' 风起，\n <em>云涌</em>，\n <span>风雨</span>，果如其言。\n 疾风劲草，何其壮哉。';
        Katsuji.apply(host);
        const before = p.cloneNode(true);
        const options = { hanFallback: false, hangingPunctuation: false };
        Katsuji.applyHangAvoidance(host, options);
        const rows = alignment.liveEdges(p);
        const text = rows.map(row => row.text).join('');
        if (text !== '风起，云涌，风雨，果如其言。疾风劲草，何其壮哉。') throw Error(mode + ' 正文丢失');
        for (const row of rows.slice(0, -1)) {
          try { alignment.requireEdge(row.edge, mode + ' ' + width + 'px「' + row.text + '」'); }
          catch (error) { failures.push(error.message); }
        }
        Katsuji.resetHangAdjustments(host);
        if (!p.isEqualNode(before)) throw Error(mode + ' 原文未还原');
      }
    }
    return failures;
  }, modes);
  expect(results).toEqual([]);
});

for (const snapToEm of [false, true]) {
  test('反向侧排修正注音和方向隔离盒时保持原有密排，自动和逐行策略都不拉开字距 · ' +
    (snapToEm ? '整格' : '任意行长'), async ({ page }) => {
    await openHost(page);
    const cases = cjkCases('sideways-lr').filter(({ html }) => html.includes('<ruby'));
    const results = await page.evaluate(({ cases, snapToEm }) => {
      const host = document.querySelector('#host');
      const failures = [];
      const range = document.createRange();
      for (const { html, size, width, punct, hangingPunctuation } of cases) {
        Katsuji.unrelaxBuiltinLineBreak(host);
        Katsuji.applyPunctPreset('default');
        Katsuji.setPunctConfig(punct);
        host.style.cssText = 'writing-mode:sideways-lr;font-size:' + size + 'px;line-height:1.5;width:auto';
        host.innerHTML = '<p>' + html + '</p><p>春夏<bdi>秋冬</bdi>東西南北，朝夕往來。</p>';
        for (const p of host.children) {
          p.style.cssText = 'inline-size:' + width + 'px;box-sizing:border-box;text-indent:1em';
        }
        Katsuji.apply(host);
        Katsuji.relaxBuiltinLineBreak(host);
        const original = host.cloneNode(true);
        const snapshot = (p) => {
          range.selectNodeContents(p);
          return [...range.getClientRects()].map(({ x, y, width, height }) => [x, y, width, height]);
        };
        for (const lineBreakStrategy of ['auto', 'local']) {
          const options = { hangingPunctuation, lineBreakStrategy, snapToEm };
          Katsuji.applyHangAvoidance(host, { ...options, hanFallback: false });
          const tight = [...host.children].map(snapshot);
          if (tight.some(rects => !rects.length)) throw Error('未读到正文');
          Katsuji.applyHangAvoidance(host, options);
          const gaps = [...host.querySelectorAll('[data-ts-plan-gap-kind="han"]')]
            .map(gap => gap.getBoundingClientRect().height);
          if (gaps.length || JSON.stringify(tight) !== JSON.stringify([...host.children].map(snapshot))) {
            failures.push({ size, width, html, hangingPunctuation, lineBreakStrategy, gaps });
          }
          Katsuji.resetHangAdjustments(host);
          if (!host.isEqualNode(original)) throw Error('侧排复位后原文改变');
        }
      }
      return failures;
    }, { cases, snapToEm });
    expect(cases.length).toBeGreaterThan(0);
    expect(results).toEqual([]);
  });
}

async function checkSamples(page, mode, cases, { series, snapToEm = false }) {
  await openHost(page);
  const sweep = series === '正文扫宽';
  const counts = await page.evaluate(async ({ mode, cases, sweep, snapToEm }) => {
    const host = document.querySelector('#host');
    if (sweep) host.style.width = 'auto';
    else {
      // Match the comparison page, including inherited writing mode.
      host.removeAttribute('id');
      document.body.style.cssText = 'font-family:PingFang SC,sans-serif;margin:8px';
    }
    const counts = { paragraphs: [], checked: 0, adjustable: 0 };
    const clean = text => text.replace(/[\s\u00ad\u200b]/gu, '');
    // Use the text, not the set of gaps left by the implementation. This
    // subset has an ordinary gap on at least one side, outside any combo.
    const interior = /[\p{Ideographic}\p{sc=Hiragana}\p{sc=Katakana}][，。、；：「（《『〔][\p{Ideographic}\p{sc=Hiragana}\p{sc=Katakana}]/u;
    const check = (p, before, hanging, punct) => {
      const base = before.cloneNode(true);
      if (p.querySelector('[data-ts-plan-gap-kind="han"]')) throw Error('密排时出现汉字间补白');
      base.querySelectorAll('rt,rp,rtc,[hidden]').forEach(node => node.remove());
      const expectedText = clean(base.textContent);
      const visual = Katsuji.measureBlockVisualLines(p).lines;
      if (!visual.length || (sweep && visual.length < 2) || clean(visual.map(row => row.text).join('')) !== expectedText) {
        throw Error('正文缺字或分行缺失');
      }
      const plan = Katsuji.measurePlannedLines(p);
      let rows;
      if (plan.length) {
        if (plan.length !== visual.length || plan.some((row, i) => clean(row.text) !== clean(visual[i].text))) {
          throw Error('固定断点与浏览器分行不符');
        }
        const checked = alignment.plannedEdges(p, plan, {
          tightContents: true, allowShort: !sweep && plan.length === p.querySelectorAll('br').length + 1,
          hangStops: !!hanging && hanging.hangRight !== 'none',
        });
        const byIndex = new Map(checked.map(row => [row.i, row]));
        const physical = alignment.physicalRows(p, visual);
        const rail = alignment.rails(p);
        rows = visual.map(({ text, renderedResidual }, i) => {
          const row = byIndex.get(i);
          if (row) alignment.requireEdge(renderedResidual, text, row.actual, 0.03125);
          const { first, prefix } = physical[i];
          let { start } = physical[i];
          // A planned sideways opener loses the blank half of the
          // glyph. When hung, the outer box also has zero advance.
          if (first.cell?.hasAttribute('data-ts-plan-punct') && /^[『「（《〔〈【［｛]/.test(first.ch) &&
              !mode.startsWith('vertical-')) {
            const ink = first.cell.firstElementChild.getBoundingClientRect();
            alignment.requireEdge(rail.trailing(ink), text + ' 行首开括号内沿', rail.trailing(first.box));
            start = rail.leading(ink) + rail.size(ink) / 2;
          }
          return { text: clean(text), start, prefix, checked: !!row, edge: row?.actual, hard: plan[i].breakType === 'hard' };
        });
      } else {
        rows = alignment.liveEdges(p, visual);
        alignment.requireSoftHangs(rows, mode, hanging, punct);
      }
      const css = getComputedStyle(p);
      const half = parseFloat(css.fontSize) / 2;
      const measured = [];
      for (const [i, row] of rows.entries()) {
        const indent = i === 0 ? parseFloat(css.textIndent) : 0;
        const open = /^[『「（《〔〈【［｛]/.test(row.text);
        const left = open && (hanging?.hangLeft || (hanging?.hangLeftIndent && indent >= half));
        const space = row.prefix ? alignment.plainAdvance(p, row.prefix) : 0;
        const expectedStart = indent + space - (left ? half : 0);
        alignment.requireEdge(row.start, row.text + ' 行首', expectedStart);
        const next = rows[i + 1];
        if (next && !row.hard && (/[『「（《〔〈【［｛]$/.test(row.text) || /^[，。、；：？！』」）》〕〉】］｝…—]/.test(next.text))) {
          throw Error('组被拆开 ' + row.text + ' / ' + next.text);
        }
        if (next && !row.hard && punct.jisStrict &&
            /^[ぁぃぅぇぉっゃゅょゎゕゖァィゥェォッャュョヮヵヶー々〻ゝゞヽヾ]/u.test(next.text)) {
          throw Error('严格禁则下的行首 ' + row.text + ' / ' + next.text);
        }
        if (!row.checked) continue;
        counts.checked++;
        if (!Number.isFinite(row.edge) || row.edge <= -0.05) throw Error(row.text + ' 越界或没有读数 ' + row.edge);
        // The source check catches dropped gaps. Also cover every actual
        // interior gap, including those in punctuation clusters and links.
        const upright = mode.startsWith('vertical-') && !punct.rotateColon;
        const source = upright ? row.text.replace(/[：；]/gu, '#') : row.text;
        if (row.bracketResidual != null) {
          alignment.requireEdge(row.edge, row.text + ' 括号外侧仍有可还原的空白', row.bracketResidual);
        }
        const adjustable = !plan.length && (row.adjustable || row.bracketResidual === 0 || interior.test(source));
        const reserved = row.suffix ? alignment.plainAdvance(p, row.suffix) : 0;
        measured.push({ i, text: row.text, start: row.start - expectedStart, actual: row.edge - reserved, reserved, adjustable, hang: row.hang });
        if (!adjustable) continue;
        counts.adjustable++;
        alignment.requireEdge(row.edge, row.text + ' 行内有可调缝', reserved);
        alignment.requireEdge(row.gap, row.text + ' 末字', reserved);
      }
      Katsuji.resetHangAdjustments(host);
      if (!p.isEqualNode(before)) throw Error('复位后 DOM 改变');
      return { ...alignment.lineCoverage(visual), fixed: !!plan.length, rows: measured };
    };

    host.textContent = [...new Set(cases.map(({ html }) => html))].join('');
    await document.fonts.ready;
    for (const [n, sample] of cases.entries()) {
      const { index, width, size, html, punct, hangingPunctuation } = sample;
      Katsuji.applyPunctPreset('default');
      Katsuji.setPunctConfig(punct);
      if (!sweep) {
        Katsuji.unrelaxBuiltinLineBreak(host);
        host.style.cssText = 'writing-mode:' + mode + ';font-size:' + size + 'px;line-height:1.5';
      }
      const p = document.createElement('p');
      p.style.cssText = 'margin:0;inline-size:' + width + 'px;' + (sweep
        ? 'font-size:18.5px;line-height:1.6;padding-inline:2.0625px 3.875px;writing-mode:' +
          mode + ';text-indent:' + (index % 3 === 1 ? '.75em' : '0')
        : 'box-sizing:border-box;text-indent:1em');
      p.innerHTML = html;
      host.replaceChildren(p);
      try {
        Katsuji.apply(host);
        const before = p.cloneNode(true);
        const originals = [...p.querySelectorAll('ruby,rt,a')];
        Katsuji.applyHangAvoidance(host, { hangingPunctuation, hanFallback: false, snapToEm });
        const measurements = check(p, before, hangingPunctuation, punct);
        if (!originals.every(node => p.contains(node))) throw Error('原始节点被替换');
        counts.paragraphs.push({ index, width, size, hangingPunctuation, punct, ...measurements });
      } catch (error) {
        throw Error([mode, size, width, hangingPunctuation?.hangRight, html, error.message].join(' '));
      }
      // Long synchronous runs can trigger Firefox's slow-script warning.
      if ((n + 1) % 18 === 0) await new Promise(resolve => requestAnimationFrame(resolve));
    }
    return counts;
  }, { mode, cases, sweep, snapToEm });
  await test.info().attach('sweep-geometry', {
    body: JSON.stringify({ series, mode, snap: snapToEm, paragraphs: counts.paragraphs }), contentType: 'application/json',
  });
  expect(counts.paragraphs).toHaveLength(cases.length);
  expect(counts.checked).toBeGreaterThan(0);
  expect(counts.adjustable).toBeGreaterThan(0);
}

for (const mode of modes) for (const hang of ['none', 'all', 'stops']) {
  test('逐行核对行首、断点、悬挂、标点缝和复位 · ' + mode + ' · ' + hang, async ({ page }) => {
    const punct = { punctAlign: hang === 'stops' ? 'center' : 'corner', rotateColon: mode !== 'horizontal-tb' };
    const hangingPunctuation = hang !== 'none' && { hangRight: hang, hangLeft: hang === 'all', hangLeftIndent: true };
    const cases = widths.flatMap(width => samples.map((html, index) =>
      ({ width, size: 18.5, html, index, punct, hangingPunctuation })));
    await checkSamples(page, mode, cases, { series: '正文扫宽' });
  });
}

const narrow = [
  [16, 90.5], [16, 115.25], [16, 153.125],
  [17.5, 99.65], [17.5, 130.75], [17.5, 165.5], [17.5, 210],
  [18.5, 97.25], [18.5, 123.75], [18.5, 155.75], [18.5, 185.5], [18.5, 253.4],
  [21.6, 128.875], [21.6, 156.25], [21.6, 202.225], [21.6, 260.75], [21.6, 291.125], [21.6, 348.375],
];

for (const mode of modes) for (const snapToEm of [false, true]) {
  const label = mode + (snapToEm ? ' · 整格' : ' · 任意行长');
  test('版本对照样文还要独立核对每行的实际两端 · ' + label, async ({ page }) => {
    const cases = cjkCases(mode);
    expect(cases).toHaveLength(mode.startsWith('vertical-') ? 144 : 132);
    await checkSamples(page, mode, cases, { series: '版本对照', snapToEm });
  });
  test('窄栏的宽注音、熟语和双层开引号按实际行复核 · ' + label, async ({ page }) => {
    const cases = cjkCases(mode, narrow).filter(({ html }) => /<ruby|[「『（《]{2}/u.test(html));
    expect(cases).toHaveLength(216);
    await checkSamples(page, mode, cases, { series: '窄栏', snapToEm });
  });
}
