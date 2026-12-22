import { test, expect } from '@playwright/test';
import { requireEdge } from '../support/alignment.js';
import { verifySourceIndentation } from '../support/indentation.js';
import { openExactHost, openHost } from '../support/host.js';

async function openVerticalHost(page, heightEm) {
  await openExactHost(page);
  await page.evaluate((em) => {
    var host = document.getElementById('host');
    host.style.width = 'auto';
    host.style.height = 'calc(' + em + 'em + 2px)';
    host.style.writingMode = 'vertical-rl';
  }, heightEm);
}

test.describe('竖排：只设 writing-mode', function () {
  test('？！：；两侧无空，。仍后有空', async function ({ page }) {
    await openVerticalHost(page, 16);
    await page.evaluate(() => {
      var host = document.getElementById('host');
      host.innerHTML = '';
      var p = document.createElement('p');
      p.textContent = '看？好。例：后；尾';
      host.appendChild(p);
      window.Katsuji.apply(host);
    });
    var info = await page.evaluate(() => {
      var p = document.querySelector('#host p');
      var items = window.Katsuji.flattenParagraph(p);
      function after(ch) {
        for (var i = 0; i < items.length; i++) {
          if (items[i].type !== 'char' || items[i].ch !== ch) continue;
          return i + 1 < items.length && items[i + 1].type === 'gap';
        }
        return null;
      }
      return {
        q: after('？'),
        stop: after('。'),
        colon: after('：'),
        semi: after('；'),
        wm: getComputedStyle(p).writingMode,
      };
    });
    expect(info.wm).toMatch(/vertical/);
    expect(info.q).toBe(false);
    expect(info.stop).toBe(true);
    expect(info.colon).toBe(false);
    expect(info.semi).toBe(false);
  });

  test('rotateColon 竖排日标：；仍有后缝', async function ({ page }) {
    await openVerticalHost(page, 16);
    await page.evaluate(() => {
      var host = document.getElementById('host');
      host.innerHTML = '';
      var p = document.createElement('p');
      p.textContent = '例：后；看？。';
      host.appendChild(p);
      window.Katsuji.setPunctConfig({ rotateColon: true });
      window.Katsuji.apply(host);
      window.Katsuji.setPunctConfig({ rotateColon: false });
    });
    var info = await page.evaluate(() => {
      var p = document.querySelector('#host p');
      var items = window.Katsuji.flattenParagraph(p);
      function after(ch) {
        for (var i = 0; i < items.length; i++) {
          if (items[i].type !== 'char' || items[i].ch !== ch) continue;
          return i + 1 < items.length && items[i + 1].type === 'gap';
        }
        return null;
      }
      return { colon: after('：'), semi: after('；'), q: after('？'), stop: after('。') };
    });
    expect(info.colon).toBe(true);
    expect(info.semi).toBe(true);
    expect(info.q).toBe(false);
    expect(info.stop).toBe(true);
  });

  test('同页横竖两段：竖排叠问叹和冒号', async function ({ page }) {
    await openHost(page);
    await page.evaluate(() => {
      var host = document.getElementById('host');
      host.style.width = '16em';
      host.innerHTML = '';
      var h = document.createElement('p');
      h.textContent = '看？例：。';
      var v = document.createElement('p');
      v.textContent = '看？例：。';
      v.style.writingMode = 'vertical-rl';
      v.style.height = '8em';
      host.appendChild(h);
      host.appendChild(v);
      window.Katsuji.apply(host);
    });
    var info = await page.evaluate(() => {
      var ps = document.querySelectorAll('#host p');
      function after(p, ch) {
        var items = window.Katsuji.flattenParagraph(p);
        for (var i = 0; i < items.length; i++) {
          if (items[i].type !== 'char' || items[i].ch !== ch) continue;
          return i + 1 < items.length && items[i + 1].type === 'gap';
        }
        return null;
      }
      return {
        hQ: after(ps[0], '？'),
        vQ: after(ps[1], '？'),
        hColon: after(ps[0], '：'),
        vColon: after(ps[1], '：'),
        hStop: after(ps[0], '。'),
        vStop: after(ps[1], '。'),
      };
    });
    expect(info.hQ).toBe(true);
    expect(info.vQ).toBe(false);
    expect(info.hColon).toBe(true);
    expect(info.vColon).toBe(false);
    expect(info.hStop).toBe(true);
    expect(info.vStop).toBe(true);
  });

  test('高度约束下会分行', async function ({ page }) {
    await openVerticalHost(page, 8);
    await page.evaluate(() => {
      var host = document.getElementById('host');
      host.innerHTML = '';
      var p = document.createElement('p');
      p.textContent = '一二三四五六七八九十一二三四五六七八九十abcdefghij';
      host.appendChild(p);
      window.Katsuji.apply(host);
      window.Katsuji.relaxBuiltinLineBreak(host);
      void host.offsetHeight;
    });
    var n = await page.evaluate(() => {
      var p = document.querySelector('#host p');
      return window.Katsuji.measureBlockVisualLines(p).lines.length;
    });
    expect(n).toBeGreaterThan(1);
  });

  test('悬挂沟两侧各半字，有可调缝时正文和句号齐边，密排行如实报缺口', async ({ page }) => {
    await openVerticalHost(page, 8.5);
    const results = await page.evaluate(() => {
      const host = document.getElementById('host');
      const samples = [];
      for (const mode of ['vertical-rl', 'vertical-lr', 'sideways-rl', 'sideways-lr']) {
        host.style.writingMode = mode;
        for (const flexible of [false, true]) {
          const p = document.createElement('p');
          const prefix = (flexible ? '一，' : '一二') + '三四五六七。';
          p.textContent = prefix + '八九十一二三四五六七八九十天地玄黃宇宙洪荒日月';
          host.replaceChildren(p);
          Katsuji.apply(host);
          Katsuji.applyHangAvoidance(host, { hangingPunctuation: { hangRight: 'stops' }, hanFallback: false });
          const css = getComputedStyle(p);
          const em = parseFloat(css.fontSize);
          const end = p.querySelector('[data-ts-hang-end]');
          const rows = alignment.squareEdges(p);
          samples.push({
            mode, prefix, flexible, rows, em, start: parseFloat(css.paddingInlineStart), end: parseFloat(css.paddingInlineEnd),
            inlineSize: end.style.inlineSize, width: end.style.width, hangMar: end.style.marginInlineEnd,
            size: end.getBoundingClientRect().height,
          });
        }
      }
      return samples;
    });
    expect(results).toHaveLength(8);
    for (const sample of results) {
      const { mode, flexible, prefix, rows, em } = sample;
      const key = mode + ' ' + prefix;
      expect(rows.length, key).toBeGreaterThan(1);
      expect(rows[0], key).toMatchObject({ text: prefix, checked: true, hang: true });
      expect(rows[1].text[0], key).toBe('八');
      expect(sample.inlineSize, key).toBe('0.5em');
      expect(sample.hangMar, key).toBe('-0.5em');
      expect(sample.width, key).toBe('');
      for (const value of [sample.start, sample.end, sample.size]) requireEdge(value, key + ' 半字', em / 2);
      if (flexible) requireEdge(rows[0].gap, key);
      else expect(rows[0].gap, key).toBeGreaterThan(1);
    }
  });

  test('熟语探针在竖排下能量到合成宽', async function ({ page }) {
    await openVerticalHost(page, 20);
    await page.evaluate(() => {
      var host = document.getElementById('host');
      host.innerHTML = '';
      var p = document.createElement('p');
      p.innerHTML =
        '今日之会，<jukugo><ruby>一<rt>いち</rt></ruby><ruby>期<rt>ご</rt></ruby><ruby>一<rt>いち</rt></ruby><ruby>会<rt>え</rt></ruby></jukugo>，再无来日。后面还有很多汉字汉字汉字汉字汉字汉字';
      host.appendChild(p);
      window.Katsuji.apply(host);
      window.Katsuji.applyHangAvoidance(host, {
        hangingPunctuation: { hangRight: 'stops' },
      });
    });
    var info = await page.evaluate(() => {
      var p = document.querySelector('#host p');
      var rubies = p.querySelectorAll('ruby');
      var probe = window.Katsuji.probeJukugoRunWidthPx(rubies);
      var merged = p.querySelector('ruby[data-ts-jukugo-merged]');
      var layout = window.Katsuji.buildBlockLayout(p);
      return {
        probe: probe,
        merged: !!merged,
        first: alignment.liveEdges(p)[0],
        vertical: !!(layout && layout.flow && layout.flow.vertical),
        lines: layout ? layout.heads.length : 0,
      };
    });
    expect(info.vertical).toBe(true);
    expect(info.probe).toBeGreaterThan(0);
    expect(info.merged).toBe(true);
    expect(info.lines).toBeGreaterThan(1);
    expect(info.first.checked).toBe(true);
    requireEdge(info.first.gap, '竖排熟语合成后正文末边');
  });

  test('竖排源码缩进不占位，密排行保留原宽，有标点空的行齐底', async function ({ page }) {
    await openVerticalHost(page, 16);
    await verifySourceIndentation(page);
  });
});
