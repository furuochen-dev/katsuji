import { test, expect } from '@playwright/test';
import { requireEdge } from '../support/alignment.js';
import { openExactHost, openHost } from '../support/host.js';

test('行内开括号已收半格，前缝仍能补齐，不能重复压缩', async ({ page }) => {
  await openHost(page);
  const results = await page.evaluate(async () => {
    const host = document.querySelector('#host');
    host.removeAttribute('id');
    const results = [];
    for (const mode of ['horizontal-tb', 'vertical-rl', 'vertical-lr', 'sideways-rl', 'sideways-lr']) {
      if (!CSS.supports('writing-mode', mode)) continue;
      host.style.cssText = 'writing-mode:' + mode + ';font:16px/1.5 "PingFang SC",sans-serif';
      const vertical = mode.startsWith('vertical-');
      for (const punctAlign of ['corner', 'center']) {
        Katsuji.setPunctConfig({ punctAlign, rotateColon: true });
        for (const split of [false, true]) for (const em of [5, 6, 7]) {
          const p = document.createElement('p');
          p.style.cssText = 'margin:0;box-sizing:border-box;inline-size:' + ((em + 1) * 16 + 3.25) + 'px';
          const prefix = vertical ? '空？！' : '甲乙';
          p.innerHTML = prefix + (split ? '<span>「</span><b>『海』</b>' : '「『海』') + '」：山；川。';
          host.replaceChildren(p);
          await document.fonts.ready;
          Katsuji.apply(host);
          Katsuji.applyHangAvoidance(host, {
            hangingPunctuation: { hangRight: 'stops', hangLeftIndent: true }, hanFallback: false,
          });
          const check = () => alignment.liveEdges(p);
          const rows = check();
          const first = rows[0];
          if (!first.text.startsWith(prefix + '「『海』」')) continue;
          const outer = p.querySelector('[data-ts-line-start-open]');
          if (!outer || outer.textContent !== '「') throw Error(mode + ' 没测到外层半角盒');
          const before = outer.previousElementSibling;
          if (!before?.matches('[data-ts-open-gap]')) throw Error(mode + ' 丢了可伸的前缝');
          const css = getComputedStyle(before);
          const space = parseFloat(css.marginInlineStart) + parseFloat(css.paddingInlineStart);
          if (!Number.isFinite(space) || space <= -0.05) throw Error(mode + ' 半格重复扣除 ' + space);
          if (space <= 0.05) continue;
          alignment.requireEdge(first.edge, mode + ' 前缝补齐');
          const visual = Katsuji.measureBlockVisualLines(p).lines;
          const rail = alignment.rails(p);
          const origin = () => rail.leading(outer.getBoundingClientRect());
          const start = origin();
          outer.style.setProperty('position', 'relative', 'important');
          outer.style.setProperty('inset-inline-start', -(space + 1) + 'px', 'important');
          alignment.requireEdge(start - origin(), mode + ' 实测括号位移', space + 1);
          let detected = false;
          try { alignment.liveEdges(p, visual); } catch (err) {
            if (!err.message.includes('开括号压住前字')) throw err;
            detected = true;
          }
          if (!detected) throw Error(mode + ' 移动内侧标点后仍误判通过');
          results.push(mode);
        }
      }
    }
    return [...new Set(results)];
  });
  expect(results).toEqual(expect.arrayContaining(['horizontal-tb', 'vertical-rl', 'vertical-lr']));
});

test('固定断点的行尾核对全角空格和仍占半格的闭括号，不能掩盖前一字移位', async ({ page }) => {
  await openExactHost(page);
  const counts = await page.evaluate(() => {
    const host = document.querySelector('#host');
    const p = document.createElement('p');
    host.replaceChildren(p);
    const counts = { space: 0, close: 0, disturbed: 0 };
    for (const mode of ['vertical-rl', 'vertical-lr']) {
      host.style.cssText = 'font:20px/1.6 "PingFang SC",sans-serif;writing-mode:' + mode;
      for (const stop of [false, true]) {
        p.style.cssText = 'margin:0;box-sizing:border-box;inline-size:' + (stop ? '90px' : '80px');
        p.innerHTML = stop ? '甲乙<span class="before-close">丙</span>」' : '「甲」　「乙」丙丁戊己庚';
        Katsuji.apply(host);
        const saved = p.cloneNode(true);
        Katsuji.applyHangAvoidance(host, {
          lineBreakStrategy: 'optimal', hangingPunctuation: stop && { hangRight: 'all' },
          snapToEm: false, hanFallback: false,
        });
        const plan = Katsuji.measurePlannedLines(p);
        const check = () => alignment.plannedEdges(p, plan, { tightContents: true });
        const edge = check()[0];
        if (stop) {
          if (plan.length !== 1 || !edge?.text.endsWith('」')) throw Error(mode + ' 未测到收回的闭括号');
          const cell = p.querySelector('[data-ts-plan-punct]');
          alignment.requireEdge(alignment.rails(p).size(cell.getBoundingClientRect()), '闭括号占宽', 10);
          counts.close++;
          const shift = document.createElement('style');
          shift.textContent = '.before-close { position: relative; inset-inline-start: -1px }';
          document.head.append(shift);
          try { check(); } catch (error) {
            if (!error.message.includes('末字与断点')) throw error;
            counts.disturbed++;
          } finally { shift.remove(); }
        } else {
          if (!edge?.text.endsWith('　')) throw Error(mode + ' 未测到全角空格');
          counts.space++;
        }
        Katsuji.resetHangAdjustments(host);
        if (!p.isEqualNode(saved)) throw Error(mode + ' 复位不完整 ' + saved.outerHTML + ' / ' + p.outerHTML);
      }
    }
    return counts;
  });
  expect(counts).toEqual({ space: 2, close: 2, disturbed: 2 });
});

test('断点和总宽不动时仍能抓到行首、行尾及段末 Ruby 的外边距错位', async ({ page }) => {
  await openExactHost(page);
  const errors = await page.evaluate(() => {
    const host = document.querySelector('#host');
    const errors = [];
    for (const mode of ['horizontal-tb', 'vertical-rl', 'vertical-lr', 'sideways-rl', 'sideways-lr']) {
      for (const inset of [false, true]) {
        const p = document.createElement('p');
        p.style.cssText = 'writing-mode:' + mode + ';font:20px/2 sans-serif;inline-size:106px';
        p.innerHTML = [...'山川日月星辰天地'].map(ch => '<ruby' + (inset ? ' style="margin-inline:3px 4px"' : '') +
          '>' + ch + '<rt>じ</rt></ruby>').join('');
        host.replaceChildren(p);
        Katsuji.apply(host);
        const original = inset ? alignment.authoredAlignment(p) : {};
        const rubies = [...p.querySelectorAll('ruby')];
        Katsuji.applyHangAvoidance(host, { lineBreakStrategy: 'optimal', hanFallback: false });
        const plan = Katsuji.measurePlannedLines(p);
        const rail = alignment.rails(p);
        const marker = p.querySelector('[data-ts-plan-break]');
        const edge = () => rail.trailing(marker.getBoundingClientRect());
        const before = edge();
        const check = () => alignment.plannedEdges(p, plan, { tightContents: true, ...original });
        check();
        const end = plan[0].text.length - 1;
        if (end < 1 || end === rubies.length - 1) throw Error(mode + ' 缺少同行首末字');
        for (const i of [0, end, rubies.length - 1]) {
          const ruby = rubies[i];
          const key = [mode, inset, i].join(' ');
          const position = () => rail.leading(ruby.getBoundingClientRect());
          const start = position();
          const css = ruby.style.cssText;
          const direction = i === 0 ? 1 : -1;
          ruby.style.setProperty('margin-inline-start', (inset ? 3 : 0) + direction + 'px', 'important');
          ruby.style.setProperty('margin-inline-end', (inset ? 4 : 0) - direction + 'px', 'important');
          alignment.requireEdge(position() - start, key + ' 底字移动量', direction);
          alignment.requireEdge(edge(), key + ' 断点不动', before);
          let caught;
          try { check(); } catch (error) { caught = error.message; }
          if (!caught?.includes('第 ' + (i === rubies.length - 1 ? plan.length : 1) + ' 行')) errors.push({ key, caught });
          ruby.style.cssText = css;
          check();
        }
        Katsuji.resetHangAdjustments(host);
      }
    }
    return errors;
  });
  expect(errors).toEqual([]);
});

test('句号整格留在框内，末边读数恰好为零也要识别漏挂', async ({ page }) => {
  await openHost(page);
  const errors = await page.evaluate(async () => {
    const host = document.querySelector('#host');
    host.removeAttribute('id');
    const results = [];
    for (const mode of ['horizontal-tb', 'vertical-rl', 'vertical-lr', 'sideways-rl', 'sideways-lr']) {
      const p = document.createElement('p');
      p.style.cssText = 'margin:0;line-break:anywhere;font:20px/1.5 "PingFang SC",sans-serif;writing-mode:' + mode;
      p.textContent = '甲乙。丙丁';
      host.replaceChildren(p);
      await document.fonts.ready;
      // Leave the full glyph in the text, without any hanging markup.
      p.style.inlineSize = alignment.plainAdvance(p, '甲乙。') + 'px';
      const rows = alignment.liveEdges(p);
      if (rows.length !== 2 || rows[0].text !== '甲乙。' || !rows[0].checked) throw Error(mode + ' 未形成待验的软断');
      alignment.requireEdge(rows[0].edge, mode + ' 句号末边');
      alignment.requireSoftHangs(rows, mode, false, {});
      try {
        alignment.requireSoftHangs(rows, mode, { hangRight: 'stops' }, {});
      } catch (error) {
        results.push(error.message);
      }
    }
    return results;
  });
  expect(errors).toEqual(Array(5).fill('第 1 行「甲乙。」漏挂。'));
});

test('固定断点的行尾读数为零时，仍能按原文识别漏挂和误挂', async ({ page }) => {
  await openExactHost(page);
  const errors = await page.evaluate(async () => {
    const host = document.querySelector('#host');
    host.removeAttribute('id');
    const caught = [];
    for (const mode of ['horizontal-tb', 'vertical-rl', 'vertical-lr', 'sideways-rl', 'sideways-lr']) {
      for (const mark of '，。、') for (const hangStops of [false, true]) {
        const p = document.createElement('p');
        p.style.cssText = 'margin:0;font:20px/1.5 "PingFang SC",sans-serif;writing-mode:' + mode;
        p.textContent = '甲乙' + mark + '丙丁';
        host.replaceChildren(p);
        await document.fonts.ready;
        const width = alignment.plainAdvance(p, '甲乙');
        const end = alignment.plainAdvance(p, mark) * (mode.startsWith('vertical-') ? 1 : 0.5);
        p.style.inlineSize = width + (hangStops ? 0 : end) + 'px';
        Katsuji.apply(host);
        Katsuji.applyHangAvoidance(host, {
          lineBreakStrategy: 'optimal', hanFallback: false,
          hangingPunctuation: hangStops && { hangRight: 'stops' },
        });
        const lines = Katsuji.measurePlannedLines(p);
        if (lines.length !== 2 || lines[0].text !== '甲乙' + mark) throw Error(mode + ' 未形成待验的软断');
        const check = enabled => alignment.plannedEdges(p, lines, { hangStops: enabled, flush: true });
        if (check(hangStops)[0]?.hang !== hangStops) throw Error(mode + ' 缺少实测句读悬挂状态');
        try { check(!hangStops); } catch (error) {
          if (!error.message.includes((hangStops ? '误挂' : '漏挂') + mark)) throw error;
          caught.push(mode);
        }
        Katsuji.resetHangAdjustments(host);
      }
    }
    return caught.length;
  });
  expect(errors).toBe(30);
});

test('正文和悬挂外框都贴边时，句号挪动 1px、隐藏或被裁掉也要报错', async ({ page }) => {
  await openExactHost(page);
  const failures = await page.evaluate(() => {
    const host = document.querySelector('#host');
    const failures = [];
    const text = '山边，树下，几只喜鹊在打架';
    Katsuji.setPunctConfig({ punctAlign: 'center' });
    for (const mode of ['horizontal-tb', 'vertical-rl', 'vertical-lr', 'sideways-rl', 'sideways-lr']) {
      for (const lineBreakStrategy of ['auto', 'optimal']) {
        const p = document.createElement('p');
        host.replaceChildren(p);
        p.style.cssText = 'writing-mode:' + mode + ';font:20px/36px sans-serif;text-indent:0';
        p.style.inlineSize = alignment.plainAdvance(p, text) + 0.375 + 'px';
        p.textContent = text + '。';
        Katsuji.apply(host);
        Katsuji.applyHangAvoidance(host, {
          lineBreakStrategy, hangingPunctuation: { hangRight: 'stops' }, hanFallback: false,
        });
        const key = mode + ' ' + lineBreakStrategy;
        const check = () => lineBreakStrategy === 'optimal'
          ? alignment.plannedEdges(p, Katsuji.measurePlannedLines(p), { flush: true })
          : alignment.squareEdges(p);
        check();
        const cell = [...p.querySelectorAll('[data-ts-plan-punct],[data-ts-hang-end]')].at(-1);
        const glyph = cell.firstElementChild;
        const rail = alignment.rails(p);
        const start = rail.leading(glyph.getBoundingClientRect());
        for (const delta of [-1, 1]) {
          glyph.style.setProperty('position', 'relative', 'important');
          glyph.style.setProperty('inset-inline-start', delta + 'px', 'important');
          alignment.requireEdge(rail.hanging(cell.getBoundingClientRect()), key + ' 外框');
          alignment.requireEdge(rail.leading(glyph.getBoundingClientRect()) - start, key + ' 字形', delta);
          let caught = '';
          try { check(); } catch (error) { caught = error.message; }
          if (!caught.includes('标点位置')) failures.push({ key, delta, caught });
        }
        glyph.style.removeProperty('position');
        glyph.style.removeProperty('inset-inline-start');
        for (const [el, prop, value, reason] of [
          [glyph, 'visibility', 'hidden', '不可见'],
          [cell, 'opacity', '0', '不可见'],
          [cell, 'overflow', 'clip', '裁切'],
        ]) {
          const original = el.getAttribute('style');
          el.style.setProperty(prop, value, 'important');
          alignment.requireEdge(rail.hanging(cell.getBoundingClientRect()), key + ' 外框');
          alignment.requireEdge(rail.leading(glyph.getBoundingClientRect()), key + ' 字形', start);
          let caught = '';
          try { check(); } catch (error) { caught = error.message; }
          if (!caught.includes(reason)) failures.push({ key, prop, caught });
          if (original === null) el.removeAttribute('style');
          else el.setAttribute('style', original);
        }
        check();
      }
    }
    return failures;
  });
  expect(failures).toEqual([]);
});

test('中间行的首字、末字、整只悬挂盒移动时，断点留在原处也不能通过', async ({ page }) => {
  await openExactHost(page);
  const count = await page.evaluate(() => {
    let count = 0;
    const host = document.querySelector('#host');
    Katsuji.setPunctConfig({ punctAlign: 'center' });
    for (const mode of ['horizontal-tb', 'vertical-rl', 'vertical-lr', 'sideways-rl', 'sideways-lr']) {
      for (const display of ['inline', 'inline-block']) {
        const key = mode + ' ' + display;
        const p = document.createElement('p');
        host.replaceChildren(p);
        p.style.cssText = 'font:20px/36px sans-serif;text-indent:0;writing-mode:' + mode;
        p.style.inlineSize = alignment.plainAdvance(p, '江边，喜鹊打架') + 0.375 + 'px';
        const wrap = text => '<span style="display:' + display + '"><i>' + text + '</i></span>';
        p.innerHTML = (wrap('江') + '边，喜鹊打' + wrap('架') + '。').repeat(3);
        Katsuji.apply(host);
        Katsuji.applyHangAvoidance(host, {
          lineBreakStrategy: 'optimal', hangingPunctuation: { hangRight: 'stops' }, hanFallback: false,
        });
        const check = () => alignment.plannedEdges(p, Katsuji.measurePlannedLines(p),
          { label: key, tightContents: true, flush: true });
        const rail = alignment.rails(p);
        const marker = p.querySelectorAll('[data-ts-plan-break]')[1];
        const [first, last] = [...p.querySelectorAll('i')].slice(2, 4);
        const stops = [...p.querySelectorAll('[data-ts-plan-punct]')].filter(el => el.textContent === '。');
        const rows = check();
        if (!marker || rows.length !== 3 || stops.length !== 3 ||
            rows.some(row => row.text !== '江边，喜鹊打架。')) throw Error(key + ' 三行都应悬挂');
        for (const stop of stops) alignment.requireEdge(rail.hanging(stop.getBoundingClientRect()), key + ' 句号');
        for (const [node, error] of [[first, /行首|首字/], [last, /末字/], [stops[1], /标点盒与断点/]]) {
          const before = rail.leading(node.getBoundingClientRect());
          const style = node.getAttribute('style');
          for (const delta of [-1, 1]) {
            node.style.setProperty('position', 'relative', 'important');
            node.style.setProperty('inset-inline-start', delta + 'px', 'important');
            alignment.requireEdge(rail.leading(node.getBoundingClientRect()) - before, key + ' 实际移动', delta);
            alignment.requireEdge(rail.trailing(marker.getClientRects()[0]), key + ' 固定断点');
            let message = '';
            try { check(); } catch (err) { message = err.message; }
            if (!message.includes('第 2 行') || !error.test(message)) {
              throw Error(key + ' 未检出「' + node.textContent + '」移动 ' + delta + 'px ' + message);
            }
            count++;
          }
          if (style == null) node.removeAttribute('style');
          else node.setAttribute('style', style);
          check();
        }
      }
    }
    return count;
  });
  expect(count).toBe(60);
});

test('齐边检查能抓到中间一行的正文错位、缺行、空读数和虚假的一致', async ({ page }) => {
  await openExactHost(page);
  const results = await page.evaluate(() => {
    const host = document.querySelector('#host');
    const modes = ['horizontal-tb', 'vertical-rl', 'vertical-lr', 'sideways-rl', 'sideways-lr'];
    const results = [];
    for (const mode of modes) {
      const p = document.createElement('p');
      p.style.cssText = 'writing-mode:' + mode + ';font:20px/36px monospace;inline-size:111px';
      p.innerHTML = Array(4).fill('甲<em>AV To</em><b>乙</b>').join('<wbr>');
      host.replaceChildren(p);
      Katsuji.apply(host);
      Katsuji.applyHangAvoidance(host, { hanFallback: false, hyphenate: false });
      const plan = () => Katsuji.measurePlannedLines(p);
      const check = (rows = plan()) => alignment.plannedEdges(p, rows);
      const clean = check();
      const failures = [];
      function reject(corrupt) {
        try {
          check(corrupt);
          failures.push('漏报');
        } catch (err) {
          failures.push(err.message);
        }
      }
      const body = p.querySelectorAll('b')[1];
      const rail = alignment.rails(p);
      const marker = p.querySelectorAll('[data-ts-plan-break]')[1];
      const before = rail.trailing(marker.getClientRects()[0]);
      body.style.cssText = 'position:relative;inset-inline-start:-1px';
      const shifted = rail.trailing(body.getBoundingClientRect());
      const after = rail.trailing(marker.getClientRects()[0]);
      reject();
      body.removeAttribute('style');

      for (const bad of [null, undefined, NaN, Infinity]) {
        const lines = plan();
        lines[1].renderedResidual = bad;
        reject(lines);
      }
      const fewer = plan();
      fewer.splice(1, 1);
      reject(fewer);

      // Make both the marker and the visible content fall short. Even when
      // the two reports agree, unused capacity must still fail the check.
      p.style.inlineSize = '112px';
      const stale = plan();
      for (const line of stale) line.residual = line.renderedResidual;
      reject(stale);
      p.style.inlineSize = '111px';
      results.push({ mode, before, shifted, after, failures, clean, restored: check() });
    }
    return results;
  });
  expect(results).toHaveLength(5);
  for (const { mode, before, shifted, after, failures, clean, restored } of results) {
    expect(clean, mode).toHaveLength(3);
    expect(restored, mode).toEqual(clean);
    requireEdge(before, mode);
    requireEdge(after, mode);
    requireEdge(shifted, mode + ' 故意错开正文', 1);
    expect(failures[0], mode).toContain('末字与断点');
    for (const message of failures.slice(1, 5)) expect(message, mode).toContain('余量读数');
    expect(failures[5], mode).toContain('缺少计划行');
    expect(failures[6], mode).toContain('计划余量');
  }
});

test('空行不占正文读数，下一行和段末各取自己的行尾', async ({ page }) => {
  await openExactHost(page);
  const reports = await page.evaluate(() => {
    const host = document.querySelector('#host');
    const samples = [
      ['normal', '<br>'], ['normal', '前<br><br>'], ['normal', '前<br> <br>'],
      ['normal', '前<br>&nbsp;<br>'], ['pre-line', '\n\n'], ['pre-wrap', '前\n   \n'],
      ['normal', '前<br><svg width="12" height="12"></svg><br>'],
    ];
    return samples.map(([space, prefix]) => {
      const p = document.createElement('p');
      p.style.cssText = 'font:20px/32px monospace;inline-size:111px;white-space:' + space;
      p.innerHTML = prefix + '甲<em>AV To</em>乙<wbr>丙<em>AV To</em>丁<wbr>戊<em>AV To</em>己';
      host.replaceChildren(p);
      Katsuji.apply(host);
      Katsuji.applyHangAvoidance(host, { hanFallback: false, hyphenate: false });
      const plan = Katsuji.measurePlannedLines(p);
      const edges = alignment.plannedEdges(p, plan, { flush: true });
      const visual = Katsuji.measureBlockVisualLines(p).lines;
      const markers = [...p.querySelectorAll('[data-ts-plan-break]')];
      return { space, prefix, checked: edges.length, rows: visual.map(row => ({
        text: row.text.replace(/\s/gu, ''), gap: row.renderedResidual, y: row.endRect?.y ?? null,
      })), ends: markers.map(m => m.getClientRects()[0].y) };
    });
  });
  expect(reports).toHaveLength(7);
  for (const { space, prefix, checked, rows, ends } of reports) {
    const key = space + ' ' + prefix;
    expect(checked, key).toBe(2);
    expect(ends, key).toHaveLength(2);
    if (prefix.startsWith('前')) expect(rows.shift(), key).toEqual({ text: '前', gap: null, y: null });
    expect(rows.map(r => r.text), key).toEqual(['甲AVTo乙', '丙AVTo丁', '戊AVTo己']);
    for (const i of [0, 1]) {
      requireEdge(rows[i].gap, key + rows[i].text);
      requireEdge(rows[i].y, key + ' 行尾纵坐标', ends[i]);
    }
    expect(rows[2], key).toEqual({ text: '戊AVTo己', gap: null, y: null });
  }
});

test('行内盒紧邻正文，Ruby 和行末内边距不把盒子挪开', async ({ page }) => {
  await openHost(page);
  const results = await page.evaluate(() => {
    const host = document.querySelector('#host');
    const result = [];
    for (const mode of ['horizontal-tb', 'vertical-rl', 'vertical-lr', 'sideways-rl', 'sideways-lr']) {
      for (const [pad, border] of [[9, 0], [0, 3], [2, 1]]) {
        const p = document.createElement('p');
        p.style.cssText = 'writing-mode:' + mode + ';inline-size:210px;line-height:2;padding-inline:12px ' +
          pad + 'px;border-inline-end:' + border + 'px solid transparent';
        p.innerHTML = '<span>甲乙</span><span style="display:inline-block;inline-size:18px">丁</span><span>後</span><ruby>字<rt>じ</rt></ruby>';
        host.replaceChildren(p);
        Katsuji.apply(host);
        const saved = p.cloneNode(true);
        const [before, box, after, ruby] = p.children;
        Katsuji.applyHangAvoidance(host, { hanFallback: false });
        const rail = alignment.rails(p);
        const between = (a, b) => rail.leading(b.getBoundingClientRect()) + rail.trailing(a.getBoundingClientRect()) - rail.width;
        const gaps = [between(before, box), between(box, after)];
        Katsuji.resetHangAdjustments(host);
        result.push({ mode, pad, border, gaps, restored: p.isEqualNode(saved) && p.querySelector('ruby') === ruby });
      }
    }
    return result;
  });
  expect(results).toHaveLength(15);
  for (const { mode, pad, border, gaps, restored } of results) {
    const key = [mode, pad, border].join(' ');
    expect(restored, key).toBe(true);
    for (const gap of gaps) requireEdge(gap, key);
  }
});

test('断点不动时仍要抓住嵌套末字的偏移、错行和伪造宽度', async ({ page }) => {
  await openExactHost(page);
  const results = await page.evaluate(() => {
    const host = document.querySelector('#host');
    const lead = '甲<em>AV To</em>';
    return [
      [111, lead + '<span><b>乙</b></span>'],
      [111, lead + '<span style="display:inline-block"><b>乙</b></span>'],
      [111, lead + '<span style="box-decoration-break:clone;padding-inline-end:2px;border-inline-end:1px solid"><b>乙</b></span>'],
      [198, '甲<em>type <b>specimen</b></em>'],
      [81, '甲<a><b>word</b>,</a>', true],
      [81, '甲<a><b>word,</b></a>', true],
    ].map(([width, html, hang = false]) => {
      const p = document.createElement('p');
      p.style.cssText = 'font:20px/36px monospace;inline-size:' + width + 'px';
      p.innerHTML = Array(4).fill(html).join('<wbr>');
      host.replaceChildren(p);
      // The last comma may need its own hanging marker. Measure the full
      // authored run, including bold text and the natural Han/Latin space.
      const expected = [0, 1, 2];
      if (hang) {
        const reference = document.createElement('span');
        reference.style.cssText = 'display:inline-block;white-space:nowrap';
        reference.innerHTML = html;
        const gap = document.createElement('span');
        gap.style.cssText = 'display:inline-block;inline-size:calc(1em / 6)';
        reference.firstChild.after(gap);
        p.append(reference);
        const delta = reference.getBoundingClientRect().width - alignment.rails(p).width;
        reference.remove();
        if (!Number.isFinite(delta) || Math.abs(delta) < 0.05) throw Error('逗号对照行处在取整临界点');
        if (delta > 0) expected.push(3);
      }
      Katsuji.apply(host);
      Katsuji.applyHangAvoidance(host, { hanFallback: false, hyphenate: false, hangingPunctuation: hang });
      const leaf = p.querySelectorAll('b')[1];
      const marker = p.querySelectorAll('[data-ts-plan-break]')[1];
      const end = () => marker.getClientRects()[0].right;
      const read = () => Katsuji.measurePlannedLines(p);
      const check = (lines = read()) => alignment.plannedEdges(p, lines, { tightContents: true });
      const clean = check();
      const before = end();
      const start = leaf.getBoundingClientRect().right;
      const reject = lines => {
        try { check(lines); } catch (err) { return err.message; }
        return '漏报';
      };
      leaf.style.cssText = 'position:relative;inset-inline-start:-1px';
      const moved = start - leaf.getBoundingClientRect().right;
      const markerShift = end() - before;
      const shifted = reject();
      leaf.style.cssText = 'position:relative;inset-block-start:36px';
      const wrongRow = reject();
      leaf.removeAttribute('style');
      const fake = read();
      Object.assign(fake[1], { target: 0, width: 0, residual: 0, renderedResidual: 0 });
      return { html, expected, indices: clean.map(r => r.i), moved, markerShift, shifted, wrongRow,
        fake: reject(fake), restored: check().map(r => r.i), count: read().length };
    });
  });
  expect(results).toHaveLength(6);
  for (const row of results) {
    expect(row.count, row.html).toBe(4);
    expect(row.indices, row.html).toEqual(row.expected);
    expect(row.restored, row.html).toEqual(row.expected);
    requireEdge(row.moved, row.html, 1);
    requireEdge(row.markerShift, row.html);
    expect(row.shifted, row.html).toContain('末字');
    expect(row.wrongRow, row.html).toContain('不在同一行');
    expect(row.fake, row.html).toContain('目标宽度');
  }
});

test('从下往上排时按实际文本片段读行末，保留不足一像素的部分', async ({ page }) => {
  await openExactHost(page);
  const results = await page.evaluate(() => {
    const host = document.querySelector('#host');
    const rows = [];
    for (const extra of [0.25, 0.5, 0.75]) {
      const p = document.createElement('p');
      host.replaceChildren(p);
      p.style.cssText = 'font:20px/36px sans-serif;writing-mode:sideways-lr;padding-inline:2px 3px;margin-top:.125px';
      p.innerHTML = '<span>甲乙丙丁戊甲乙丙丁戊甲乙丙丁戊甲乙</span>';
      const span = p.firstElementChild;
      p.style.inlineSize = alignment.plainAdvance(p, '甲乙丙丁戊') + extra + 'px';
      Katsuji.apply(host);
      Katsuji.applyHangAvoidance(host, { hanFallback: false });
      const rail = alignment.rails(p);
      const actual = Katsuji.measureBlockVisualLines(p).lines;
      const direct = [...span.getClientRects()].map(rect => rail.trailing(rect));
      rows.push({ extra, direct, reports: actual.map(row => row.renderedResidual), text: actual.map(row => row.text) });
    }
    return rows;
  });
  expect(results).toHaveLength(3);
  for (const { extra, direct, reports, text } of results) {
    expect(text).toEqual(['甲乙丙丁戊', '甲乙丙丁戊', '甲乙丙丁戊', '甲乙']);
    expect(direct).toHaveLength(4);
    for (const i of [0, 1, 2]) {
      requireEdge(direct[i], '独立行内片段', extra);
      requireEdge(reports[i], '余量读数', direct[i], 0.025);
    }
    expect(reports[3]).toBeNull();
  }
});

test('首字、末字和悬挂句号分别错位或一起错位时，实排检查都要报错', async ({ page }) => {
  await openExactHost(page);
  const results = await page.evaluate(() => {
    const host = document.querySelector('#host');
    const results = [];
    const prefix = '山边，树下，几只喜鹊在打架';
    for (const mode of ['horizontal-tb', 'vertical-rl', 'vertical-lr', 'sideways-rl', 'sideways-lr']) {
      for (const tail of ['', '<br>尾']) {
        const p = document.createElement('p');
        p.style.cssText = 'writing-mode:' + mode + ';font:20px/36px sans-serif;text-indent:0;padding-inline:2px 3px';
        host.replaceChildren(p);
        p.style.inlineSize = alignment.plainAdvance(p, prefix) + 0.375 + 'px';
        p.innerHTML = '<span style="position:relative"><i style="font-style:normal">山</i></span>' + prefix.slice(1, -1) +
          '<b style="font-weight:normal">架</b>。' + tail;
        Katsuji.apply(host);
        Katsuji.applyHangAvoidance(host, { hangingPunctuation: { hangRight: 'stops' }, hanFallback: false });
        const body = p.querySelector('b');
        const stop = p.querySelector('[data-ts-hang-end]');
        const read = () => Katsuji.measureBlockVisualLines(p).lines;
        const check = lines => alignment.squareEdges(p, lines);
        const key = mode + ' ' + tail;
        const clean = check(read());
        if (!stop || !clean[0].hang) throw Error(key + ' 未悬挂 ' + JSON.stringify(clean));
        const rail = alignment.rails(p);
        const reject = lines => {
          try { check(lines); } catch (err) { return err.message; }
          return '漏报';
        };
        // Move the first glyph inside a stationary span, leaving the line's
        // advance, last glyph, and stop unchanged.
        const lead = p.querySelector('i');
        lead.style.cssText += ';position:relative;inset-inline-start:1px';
        const first = {
          start: rail.leading(lead.getBoundingClientRect()),
          wrap: rail.leading(lead.parentElement.getBoundingClientRect()),
          end: rail.trailing(body.getBoundingClientRect()), message: reject(read()),
        };
        lead.style.removeProperty('position');
        lead.style.removeProperty('inset-inline-start');
        const faults = [];
        for (const [letter, mark] of [[1, 0], [0, 1], [1, 1], [-1, -1]]) {
          for (const [el, shift] of [[body, letter], [stop, mark]]) {
            el.style.setProperty('position', 'relative', 'important');
            el.style.setProperty('inset-inline-start', -shift + 'px', 'important');
          }
          faults.push({
            letter, mark, gap: rail.trailing(body.getBoundingClientRect()),
            edge: rail.hanging(stop.getBoundingClientRect()), message: reject(read()),
          });
        }
        for (const el of [body, stop]) {
          el.style.removeProperty('position');
          el.style.removeProperty('inset-inline-start');
        }
        const bad = [];
        for (const badRect of [null, {}, new DOMRect(0, 0, 1, 1)]) {
          const rows = read();
          rows[0].endRect = badRect;
          bad.push(reject(rows));
        }
        const stale = read();
        stale[0].renderedResidual = null;
        results.push({ key, first, faults, bad, missing: reject(stale), restored: check(read())[0] });
      }
    }
    return results;
  });
  expect(results).toHaveLength(10);
  for (const { key, first, faults, bad, missing, restored } of results) {
    expect(restored, key).toMatchObject({ hang: true, text: '山边，树下，几只喜鹊在打架。' });
    requireEdge(first.start, key + ' 首字实测', 1);
    requireEdge(first.wrap, key + ' 首字外框');
    requireEdge(first.end, key + ' 末字');
    expect(first.message, key).toContain('行首');
    for (const { letter, mark, edge, gap, message } of faults) {
      requireEdge(gap, key + ' 末字实测', letter);
      requireEdge(edge, key + ' 句号实测', mark);
      expect(message, key).toContain(letter ? '正文' : '行尾');
    }
    for (const message of bad) expect(message, key).toContain('行尾坐标');
    expect(missing, key).toContain('余量读数');
  }
});

test('竖排粗体行末用整段字框核对，不能让末字的取整骗过读数', async ({ page }) => {
  await openExactHost(page);
  const results = await page.evaluate(() => {
    const host = document.querySelector('#host');
    const out = [];
    for (const mode of ['horizontal-tb', 'vertical-rl', 'vertical-lr', 'sideways-rl', 'sideways-lr']) {
      for (const width of [109.25, 110, 111.5]) {
        for (const mark of ['，', '']) {
          const p = document.createElement('p');
          host.replaceChildren(p);
          p.style.cssText = 'font-size:18.5px;line-height:1.6;text-indent:.75em;' +
            'writing-mode:' + mode + ';padding-inline:2.0625px 3.875px;inline-size:' + width + 'px';
          p.innerHTML = '山边，<b>树下</b>' + mark + '几只喜鹊在打<span>架</span>。蟋蟀唧唧，晚风徐徐。<i>青草池塘</i>处处蛙。';
          Katsuji.apply(host);
          Katsuji.applyHangAvoidance(host, { hanFallback: false, hangingPunctuation: { hangRight: 'all', hangLeft: true } });
          const rail = alignment.rails(p);
          const box = p.querySelector('b');
          const range = new Range();
          range.selectNodeContents(box.firstChild);
          const full = rail.trailing(range.getBoundingClientRect());
          range.setStart(box.firstChild, 1);
          const last = rail.trailing(range.getBoundingClientRect());
          const direct = rail.trailing(box.getBoundingClientRect());
          const lines = Katsuji.measureBlockVisualLines(p).lines;
          out.push({ mode, width, mark, last, direct, full, reported: lines[0].renderedResidual,
            first: alignment.liveEdges(p, lines)[0] });
        }
      }
    }
    return out;
  });
  expect(results).toHaveLength(30);
  for (const { mode, width, mark, direct, full, last, reported, first } of results) {
    const key = mode + ' ' + width + mark + ' 单字读数 ' + last;
    expect(first, key).toMatchObject({ text: '山边，树下' + mark, hang: !!mark, checked: true });
    requireEdge(direct, key + ' 粗体盒');
    requireEdge(full, key + ' 整段文字', direct, 0.025);
    requireEdge(first.gap, key + ' 正文', direct, 0.025);
    requireEdge(first.edge, key + ' 行末');
    requireEdge(reported, key + ' 报告余量');
  }
});

test('硬断行和短末行不要求补齐，末字越线仍要逐行检出', async ({ page }) => {
  await openHost(page);
  const count = await page.evaluate(() => {
    let caught = 0;
    const host = document.querySelector('#host');
    for (const mode of ['horizontal-tb', 'vertical-rl', 'vertical-lr', 'sideways-rl', 'sideways-lr']) {
      for (const lineBreakStrategy of ['auto', 'optimal']) {
        const p = document.createElement('p');
        p.style.cssText = 'writing-mode:' + mode + ';font:18.5px/36px sans-serif;inline-size:140px;text-indent:0';
        p.innerHTML = '甲乙丙<span>丁</span><br>末行<span>架</span>';
        host.replaceChildren(p);
        Katsuji.apply(host);
        Katsuji.applyHangAvoidance(host, { lineBreakStrategy, hanFallback: false, hangingPunctuation: false });
        const visual = Katsuji.measureBlockVisualLines(p).lines;
        const check = () => alignment.physicalRows(p, visual);
        const rows = check();
        if (rows.length !== 2 || !rows[0].hard || rows.some(r => !(r.gap > 1))) throw Error('需要两条短行');
        for (const [i, row] of rows.entries()) {
          const node = p.querySelectorAll('span')[i];
          node.style.position = 'relative';
          node.style.insetInlineStart = row.gap + 1 + 'px';
          alignment.requireEdge(alignment.rails(p).trailing(node.getBoundingClientRect()), '真的越界', -1);
          let message;
          try { check(); } catch (error) { message = error.message; }
          if (!message?.includes(row.key) || !message.includes('越界')) {
            throw Error(mode + ' ' + lineBreakStrategy + ' 未检出' + row.key + '越界 ' + message);
          }
          caught++;
          node.removeAttribute('style');
          check();
        }
      }
    }
    return caught;
  });
  expect(count).toBe(20);
});

test('即使行数、报告和行首没变，也要查出密排的一行里多出来的字距', async ({ page }) => {
  await openHost(page);
  const result = await page.evaluate(() => {
    const host = document.querySelector('#host');
    const style = document.createElement('style');
    document.head.append(style);
    const caught = [];
    for (const mode of ['horizontal-tb', 'vertical-rl', 'vertical-lr', 'sideways-rl', 'sideways-lr']) {
      const p = document.createElement('p');
      p.style.cssText = 'writing-mode:' + mode + ';font:18.5px/36px sans-serif;inline-size:230px;text-indent:0';
      p.textContent = '甲乙𠮷野家丙丁';
      host.replaceChildren(p);
      Katsuji.apply(host);
      Katsuji.applyHangAvoidance(host, { hanFallback: false, hangingPunctuation: false });
      const visual = Katsuji.measureBlockVisualLines(p).lines;
      const check = () => alignment.physicalRows(p, visual);
      const [before] = check();
      // Change only the rendered line. Leave the comparison copy unmodified.
      style.textContent = '#host > p:first-child {letter-spacing:1px!important}';
      const range = new Range();
      range.selectNodeContents(p);
      const after = range.getBoundingClientRect();
      const rail = alignment.rails(p);
      alignment.requireEdge(rail.leading(after), '行首不动', before.start);
      const gap = rail.trailing(after);
      if (!(before.gap - gap > 5 && gap > 0)) throw Error(mode + ' 需要拉开字距但仍能放下的行');
      try { check(); } catch (error) {
        if (!error.message.includes('密排')) throw error;
        caught.push(mode);
      }
      style.textContent = '';
      check();
    }
    return caught;
  });
  expect(result).toHaveLength(5);
});

test('固定断点也核对作者硬断和末行的起边对齐、居中与末边对齐', async ({ page }) => {
  await openHost(page);
  const counts = await page.evaluate(() => {
    const host = document.querySelector('#host');
    let checked = 0, rejected = 0;
    for (const mode of ['horizontal-tb', 'vertical-rl', 'vertical-lr', 'sideways-rl', 'sideways-lr']) {
      for (const align of ['start', 'center', 'end']) {
        const p = document.createElement('p');
        p.style.cssText = 'writing-mode:' + mode + ';inline-size:240.375px;text-align:justify;text-indent:12px;' +
          'text-align-last:' + align + ';font:18px/36px monospace';
        p.innerHTML = '<i>江</i>AV To<b>架</b><br><i>山</i>office<b>海</b>';
        host.replaceChildren(p);
        Katsuji.apply(host);
        Katsuji.applyHangAvoidance(host, { lineBreakStrategy: 'optimal', hanFallback: false, hangingPunctuation: false });
        const key = mode + ' ' + align;
        const report = Katsuji.measurePlannedLines(p);
        if (report.length !== 2 || report.some(r => r.renderedResidual !== null)) throw Error(key + ' 要有两条短行');
        const check = (lastAlign = align) => alignment.plannedEdges(p, report, { label: key, allowShort: true, lastAlign });
        check();
        let wrongAlignment;
        try { check(align === 'start' ? 'end' : 'start'); } catch (error) { wrongAlignment = error.message; }
        if (!wrongAlignment?.includes('第 1 行')) throw Error(key + ' 未检出与作者要求不符的末行对齐');
        const rail = alignment.rails(p);
        for (const i of [0, 1]) {
          const first = p.querySelectorAll('i')[i], last = p.querySelectorAll('b')[i];
          const start = rail.leading(first.getBoundingClientRect()) - (i ? 0 : 12);
          const end = rail.trailing(last.getBoundingClientRect());
          if (align === 'center') {
            alignment.requireEdge(start, key + ' 左右留白', end);
            first.style.cssText = 'position:relative;inset-inline-start:1px';
            last.style.cssText = 'position:relative;inset-inline-end:1px';
            let caught;
            try { check(); } catch (error) { caught = error.message; }
            if (!caught?.includes('短行总余量')) throw Error(key + ' 未检出两端等量内缩 ' + caught);
            first.removeAttribute('style');
            last.removeAttribute('style');
            check();
          } else alignment.requireEdge(align === 'start' ? start : end, key + ' 齐边');
          checked++;
          const el = align === 'start' ? first : last;
          el.style.position = 'relative';
          el.style.insetInlineStart = align === 'start' ? '1px' : '-1px';
          let message;
          try { check(); } catch (error) { message = error.message; }
          if (!message?.includes('第 ' + (i + 1) + ' 行')) throw Error(key + ' 未检出短行错位 ' + message);
          rejected++;
          el.removeAttribute('style');
          check();
        }
      }
    }
    return { checked, rejected };
  });
  expect(counts).toEqual({ checked: 30, rejected: 30 });
});

test('未挂的半角句读必须紧接密排原文，实际短半格也不能掩盖 1px 的错位', async ({ page }) => {
  await openHost(page);
  const result = await page.evaluate(() => {
    const host = document.querySelector('#host');
    host.style.cssText = 'width:147px;font:21px/1.6 "Songti SC",serif';
    host.innerHTML = '<p>天地玄黃宇宙、洪荒日月盈昃辰宿列張。</p>';
    const p = host.firstElementChild;
    Katsuji.apply(host);
    Katsuji.applyHangAvoidance(host, { hangingPunctuation: false, hanFallback: false });
    const read = (hangStops = false) => alignment.squareEdges(p, undefined, { hangStops })[0];
    const row = read();
    const mark = p.querySelector('.ts-half-punct,.ts-line-end-half');
    const errors = [];
    for (const delta of [1, -1]) {
      mark.style.setProperty('position', 'relative', 'important');
      mark.style.setProperty('inset-inline-start', delta + 'px', 'important');
      try { read(); } catch (error) { errors.push(error.message); }
    }
    mark.style.removeProperty('position');
    mark.style.removeProperty('inset-inline-start');
    try { read(true); } catch (error) { errors.push(error.message); }
    return { row, errors };
  });
  expect(result.row.text).toBe('天地玄黃宇宙、');
  expect(result.row.gap).toBeCloseTo(10.5, 1);
  expect(result.row.stop.size).toBeCloseTo(10.5, 1);
  expect(result.errors).toHaveLength(3);
  expect(result.errors[2]).toContain('悬挂设置');
});

test('排版和报告一起少缩进 1px，首行、软换行和硬换行仍须按作者原值检查', async ({ page }) => {
  await openHost(page);
  const results = await page.evaluate(() => {
    const host = document.querySelector('#host');
    const modes = ['horizontal-tb', 'vertical-rl', 'vertical-lr', 'sideways-rl', 'sideways-lr'];
    const caught = [];
    for (const mode of modes) for (const suffix of ['', ' hanging', ' each-line', ' hanging each-line']) {
      const p = document.createElement('p');
      host.replaceChildren(p);
      p.style.cssText = 'font:18px/32px serif;inline-size:213.5px;zoom:1.125;padding-inline:2px 5px';
      p.style.writingMode = mode;
      p.style.textIndent = 'calc(5% + 7px)' + suffix;
      if (!p.style.textIndent) continue;
      p.innerHTML = '甲乙 AV office 文字排版还有下一行。<br>正文排版 AV office 第二行。';
      Katsuji.apply(host);
      const authored = alignment.authoredAlignment(p);
      // Both the plan and the ink will agree on the wrong indentation.
      p.style.textIndent = 'calc(5% + 6px)' + suffix;
      const changed = alignment.authoredAlignment(p);
      Katsuji.applyHangAvoidance(host, { hanFallback: false, hangingPunctuation: false });
      const lines = Katsuji.measurePlannedLines(p);
      const hard = lines.findIndex(row => row.breakType === 'hard');
      if (hard < 1 || hard === lines.length - 1) throw Error('缺少软换行或硬换行');
      alignment.plannedEdges(p, lines, changed);
      let error = '';
      try { alignment.plannedEdges(p, lines, authored); } catch (e) { error = e.message; }
      const first = suffix.includes('hanging') ? 2 : 1;
      if (!error.includes('第 ' + first + ' 行') || !error.includes('原生缩进后行长')) {
        throw Error(mode + suffix + ' 未检出缩进变化 ' + error);
      }
      Katsuji.resetHangAdjustments(host);
      caught.push(mode + suffix);
    }
    return caught;
  });
  expect(results.length).toBeGreaterThanOrEqual(5);
});
