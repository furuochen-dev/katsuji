import { test, expect } from '@playwright/test';
import { openHost } from '../support/host.js';

const DEMO_HTML = [
  '「请相信我，亲爱的先生：在大英帝国中，再也没有比我更衷心支持与母国联合的人了。」但以造物主之名，我宁愿死去，也不会接受如今英国议会所提之条件——那些条件既苛且乱：增税、驻军、封锁港口、禁止西迁……无一不是把殖民地当作附属。有人劝他：「何必如此决绝？」他答：「我相信这正是美洲的共同心声。」又补了一句：「若连这句话也不敢说，还谈什么自由？」',
  '（第三次联席会，含预算）议题有三项：「进度汇报、风险排查、以及下阶段计划（含印刷、纸张、装订）」。请准时参加！会上有人提起《红楼梦》，说它是一部奇书，而「脂砚斋」批语更让读者着迷：你怎么看？另有人反问：「批语是作者自拟，还是他人捉刀？」争论未决，主席只得敲槌：「先记下来，会后再议。」散会时已近黄昏，走廊里还能听见：「《石头记》……脂批……真伪……」',
  '《汉书》有云：「天下熙熙，皆为利来；天下攘攘，皆为利往。」这话放在今天，也并不过时。书店里摆着《史记》《汉书》《后汉书》，旁边却是翻译小说、旅行手册、食谱……收银处贴着告示：「满百减十；学生证再九折。」有个孩子问：「妈妈，『利』是什么？」母亲想了想：「就是你想要、又不肯放手的东西。」孩子「哦」了一声，又问：「那『往』呢？」',
].join('');

test.describe('性能探针', function () {
  test('demo 体量：apply / hang 耗时与量测次数', async function ({ page }) {
    await openHost(page);
    var info = await page.evaluate((html) => {
      var host = document.getElementById('host');
      host.style.width = '30em';
      host.innerHTML = '';
      var p = document.createElement('p');
      p.textContent = html;
      host.appendChild(p);

      var counts = {
        rangeRect: 0,
        rangeFragments: 0,
        createRange: 0,
        elRect: 0,
        elFragments: 0,
        computed: 0,
      };
      var RangeProto = Range.prototype;
      var origRangeRect = RangeProto.getBoundingClientRect;
      RangeProto.getBoundingClientRect = function () {
        counts.rangeRect += 1;
        return origRangeRect.apply(this, arguments);
      };
      var origRangeFragments = RangeProto.getClientRects;
      RangeProto.getClientRects = function () {
        counts.rangeFragments += 1;
        return origRangeFragments.apply(this, arguments);
      };
      var origCreateRange = Document.prototype.createRange;
      Document.prototype.createRange = function () {
        counts.createRange += 1;
        return origCreateRange.apply(this, arguments);
      };
      var origElRect = Element.prototype.getBoundingClientRect;
      Element.prototype.getBoundingClientRect = function () {
        counts.elRect += 1;
        return origElRect.apply(this, arguments);
      };
      var origElFragments = Element.prototype.getClientRects;
      Element.prototype.getClientRects = function () {
        counts.elFragments += 1;
        return origElFragments.apply(this, arguments);
      };
      var origCS = window.getComputedStyle;
      window.getComputedStyle = function () {
        counts.computed += 1;
        return origCS.apply(this, arguments);
      };

      function snap() {
        return { ...counts };
      }
      function delta(a, b) {
        var out = {};
        Object.keys(b).forEach(function (k) {
          out[k] = b[k] - a[k];
        });
        return out;
      }

      var t0 = performance.now();
      window.Katsuji.apply(host);
      var applyMs = performance.now() - t0;
      var afterApply = snap();

      var chars = window.Katsuji.flattenParagraph(p).filter(function (it) {
        return it.type === 'char';
      }).length;
      var gaps = p.querySelectorAll('span.ts-gap').length;

      var beforeHang = snap();
      var t1 = performance.now();
      window.Katsuji.applyHangAvoidance(host, { hanFallback: false });
      var hangMs = performance.now() - t1;
      var hang = delta(beforeHang, snap());

      var layout = window.Katsuji.buildBlockLayout(p);
      var estLayouts = chars ? (hang.rangeRect + hang.rangeFragments) / chars : 0;
      // Read the actual page only after recording the engine's own work.
      const rows = alignment.liveEdges(p);
      if (rows.map(row => row.text).join('') !== html) throw Error('性能样文正文丢失');
      const checked = rows.filter(row => row.checked);
      for (const row of checked) {
        alignment.requireEdge(row.gap, row.text + ' 末字');
        alignment.requireEdge(row.edge, row.text + ' 行尾');
      }
      return {
        chars: chars,
        gaps: gaps,
        lines: layout ? layout.heads.length : 0,
        checked: checked.length,
        applyMs: +applyMs.toFixed(1),
        hangMs: +hangMs.toFixed(1),
        apply: afterApply,
        hang: hang,
        estLayouts: +estLayouts.toFixed(1),
        estLayoutsPerLine: layout && layout.heads.length
          ? +(estLayouts / layout.heads.length).toFixed(1)
          : 0,
        rangePerChar: +estLayouts.toFixed(1),
      };
    }, DEMO_HTML);

    console.log('KATSUJI_PERF', JSON.stringify(info, null, 2));
    expect(info.lines).toBeGreaterThan(1);
    expect(info.checked).toBe(info.lines - 1);
    expect(info.hang.rangeRect + info.hang.rangeFragments).toBeGreaterThan(0);
    expect(Number.isFinite(info.applyMs) && Number.isFinite(info.hangMs)).toBe(true);
  });
});

test('长文首屏、下一帧和全文分别计时，核对每段实际分行', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 720 });
  await openHost(page);
  const info = await page.evaluate(async () => {
    const root = document.createElement('article');
    root.lang = 'en';
    root.style.cssText = 'font:18px/1.6 Georgia,serif;inline-size:540px';
    const text = '讨论中文和 <em>Latin typography</em> 的网页排版时，我们常比较不同字体的 kerning、字面和行距。' +
      '<b>Vertical writing</b> 允许页面根据屏幕方向选择横排或竖排，不同的 writing modes 也会改变段落的宽度。试读这一节，再去看下一段。';
    root.innerHTML = Array.from({ length: 24 }, (_, i) =>
      '<p style="margin:0 0 14px">' + '甲乙丙丁戊己庚辛'[i % 8] + text + '</p>').join('');
    document.getElementById('host').replaceWith(root);
    const blocks = [...root.children];
    void root.offsetHeight;
    await document.fonts.ready;
    const visible = blocks.filter(p => p.getBoundingClientRect().top < innerHeight).length;
    const original = blocks.map(p => p.textContent);
    let first, frame;
    const start = performance.now();
    const done = await Katsuji.typeset(root, {
      onFirstScreen() {
        first = performance.now() - start;
        requestAnimationFrame(() => { frame = performance.now() - start; });
      },
    });
    const total = performance.now() - start;
    // Read the rendered text only after timing. Break glyphs and spaces
    // may disappear or be added when a line is split.
    const content = s => s.replace(/[\s\u00ad\u2010-]/gu, '');
    let lines = 0;
    for (const [i, p] of blocks.entries()) {
      const rows = Katsuji.measureBlockVisualLines(p).lines;
      if (!p.isConnected || rows.length < 2 || !Katsuji.measurePlannedLines(p).length ||
          content(rows.map(r => r.text).join('')) !== content(original[i])) {
        throw Error('长文第 ' + (i + 1) + ' 段缺少排版结果或正文不完整');
      }
      lines += rows.length;
    }
    return { done, visible, paragraphs: blocks.length, lines, first, frame, total };
  });
  console.log('KATSUJI_ARTICLE_MS', JSON.stringify(info));
  expect(info.done).toBe(true);
  expect(info.visible).toBeGreaterThan(0);
  expect(info.visible).toBeLessThan(info.paragraphs);
  expect(info.first).toBeGreaterThanOrEqual(0);
  expect(info.frame).toBeGreaterThanOrEqual(info.first);
  expect(info.total).toBeGreaterThanOrEqual(info.frame);
});

test('长词分批查询系统断字，限制同屏副本和分片读取，重复查询复用断点', async ({ page }) => {
  await openHost(page);
  const result = await page.evaluate(async () => {
    const { createHyphenator } = await import('/src/katsuji/modules/process/hyphenation/hyphen.js');
    const word = 'characteristically'.repeat(4);
    const host = document.getElementById('host');
    host.style.font = '18px/32px Georgia';
    // Find what the platform can break near the end, independently of the
    // engine's batch boundaries. Platforms without a dictionary use TeX.
    const control = document.createElement('section');
    control.lang = 'en';
    control.style.cssText = 'inline-size:max-content;hyphens:auto;-webkit-hyphens:auto;hyphenate-character:"-"';
    control.textContent = word;
    host.append(control);
    control.style.inlineSize = control.getBoundingClientRect().width - 1 + 'px';
    const range = new Range();
    range.setStart(control.firstChild, 0);
    range.setEnd(control.firstChild, 1);
    const first = range.getBoundingClientRect().bottom;
    let final = null;
    for (let i = 1; i < word.length; i++) {
      range.setEnd(control.firstChild, i + 1);
      if (range.getBoundingClientRect().bottom > first + 16) {
        final = i;
        break;
      }
    }
    control.remove();
    const piece = { lang: 'en', style: getComputedStyle(host) };
    const units = [...word].map((text, index) => ({ text, index, piece }));
    const lookup = createHyphenator();
    const original = Element.prototype.getBoundingClientRect;
    const fragments = Range.prototype.getClientRects;
    let peak = 0, count = 0;
    try {
      Element.prototype.getBoundingClientRect = function () {
        if (this.textContent === word && this.isConnected) {
          peak = Math.max(peak, this.parentNode.childElementCount);
        }
        return original.call(this);
      };
      Range.prototype.getClientRects = function () {
        count++;
        return fragments.call(this);
      };
      const offsets = lookup(units, host);
      const reads = count;
      const cached = lookup(units, host);
      return { length: units.length, peak, reads, count, offsets, cached, final };
    } finally {
      Element.prototype.getBoundingClientRect = original;
      Range.prototype.getClientRects = fragments;
    }
  });
  expect(result.peak).toBeGreaterThan(0);
  expect(result.peak).toBeLessThanOrEqual(33);
  expect(result.reads).toBeLessThanOrEqual(result.length * Math.ceil(Math.log2(result.length)));
  expect(result.count).toBe(result.reads);
  expect(result.cached).toEqual(result.offsets);
  expect(result.offsets).toEqual([...new Set(result.offsets)].sort((a, b) => a - b));
  expect(result.offsets.at(-1)).toBeGreaterThan(64);
  if (result.final && result.final <= result.length - 2) expect(result.offsets).toContain(result.final);
});
