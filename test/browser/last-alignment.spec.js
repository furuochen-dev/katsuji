import { expect, test } from '@playwright/test';
import { cjkModes } from '../support/cjk-samples.js';
import { openHost } from '../support/host.js';

const ruby = '<ruby>漢<rt>かんかんかん</rt></ruby>';
const short = [
  '甲AV To中文，乙',
  '<span>甲</span>office fine<i>丙</i>',
  '<strong>甲</strong><i style="letter-spacing:.045em">We To, fire</i>乙',
  '中文，<span style="zoom:1.25">AV To</span>乙。',
  '<span style="padding-inline:5px 2px;border-inline:1px solid;margin-inline:2px">文AV To字</span>',
  ruby + '甲AV To乙',
  '甲AV To乙' + ruby,
  '“AV To,”中文。',
  'Office and office,',
];
const flowing = [
  '天地玄黄宇宙洪荒日月盈昃辰宿列张寒来暑往秋收冬藏',
  '甲AV To中文，乙。<a href="#">typography</a>，中午再和 office 排字。<br>甲AV To乙',
  '<a href="#" style="box-decoration-break:clone;padding-inline:3px 2px;margin-inline:1px;border:1px solid">' +
    '排版中 western office 和中文 mixed 文字 English 的位置</a>甲。',
  '甲<span style="white-space:pre-wrap;tab-size:3"> AV  To\toffice\n</span>乙office <wbr>flow ' +
    '<span style="white-space:nowrap">AB&nbsp;CD</span><br>丙elegant&shy;type。',
  '甲乙丙丁戊己庚辛壬癸甲乙丙丁戊己庚辛壬癸<br>' + ruby + '甲AV To乙',
  '<span style="zoom:1.25">甲乙龟鹤同春中英混合English中文</span>天地玄黄宇宙洪荒日月盈昃辰宿列张寒来暑往秋收冬藏。',
  ruby + '甲乙丙丁天地玄黄宇宙洪荒日月盈昃辰宿列张寒来暑往秋收冬藏。',
  '<span style="font-size:1.2em">甲<em>AV To</em>，</span><b>乙</b>丙丁<br>今天我去了这里。<br>“Office and office,”',
  '甲，乙五六七八九十。甲乙，丙丁戊己庚辛壬癸甲乙丙丁戊己庚辛壬癸。',
];

const directions = [
  '<b>山</b><i>AV To</i>海',
  '<span style="letter-spacing:.07em;font-variant:small-caps">Index</span>乙。',
  '<bdi>甲</bdi><a style="padding-inline:3px 2px;margin-inline:1px;border:1px solid">西风 AV To</a>',
  '甲<span style="white-space:pre-wrap;tab-size:3">T\tB\tC</span>乙',
  '<span style="white-space:pre-wrap;tab-size:3">\tAV To\t</span>乙',
  ruby + '甲AV To乙',
  '甲AV To乙' + ruby,
  '<span style="zoom:1.25;white-space:pre-wrap;tab-size:3">甲\tAV To\t</span>',
  '<span style="padding-inline:.25em .3em;border:1px solid;margin-inline:3px"><em>「甲</em>AV To乙' + ruby + '</span>',
  '“Office, AV To” test.',
  '<span style="padding-inline-start:4px">' + ruby + '甲AV To</span>乙',
  'ABC <span style="white-space:pre-line">Two\nWords</span> 末尾',
];

const continuation = '甲乙丙丁天地玄黄宇宙洪荒日月盈昃辰宿列张寒来暑往秋收冬藏。';
const reading = style => '<ruby style="' + style + '">漢<rt>かんかんかん</rt></ruby>';
const leadingReadings = [
  reading('margin-inline:3px 1.5px') + continuation,
  reading('margin-inline-start:.25em!important') + continuation,
  reading('zoom:1.25;margin-inline-start:2px') + continuation,
  '<span style="zoom:1.25">' + reading('margin-inline:2px') + '</span>' + continuation,
  '<a style="padding-inline:3px 5px;border:1px solid;margin-inline:2px">' + ruby + '甲乙</a>' + continuation,
  '<a style="padding-inline-start:3px;box-decoration-break:clone;border:1px solid;margin-inline:1.75px">' +
    ruby + continuation + '</a>',
  '甲乙丙丁<br>' + ruby + '乙甲丙丁',
  '<ruby jukugo>承<rt>うけたまわ</rt>知<rt>し</rt></ruby>' + continuation,
  '<jukugo><ruby>一<rt>いち</rt></ruby><ruby>期<rt>ご</rt></ruby></jukugo>' + continuation,
  ruby + '甲 office 与混排表現。中文 text 和文字，乙字再看。' + continuation,
  '甲乙<span style="white-space:pre-wrap">\n</span>' + ruby + '乙甲丙丁',
];

const tabs = (word, size = 3) => '<span style="white-space:pre-wrap;tab-size:' + size + '">' + word + '</span>';
const pre = text => '<span style="white-space:pre;tab-size:3">' + text + '</span>';
const positionedRuns = [
  '甲' + pre('A\tB') + '乙',
  '甲，乙' + pre('A\tB\tC') + '丙。',
  pre('\t甲\t') + '乙',
  '甲' + pre('A\t<i>B</i>\tC'),
  '甲<code style="white-space:pre;tab-size:2">A\tB</code>乙',
  '甲' + pre('A\tB\nC\tD') + '乙',
  '甲' + pre('A<i>\tB\nC</i>\tD') + '乙',
  ruby + '甲' + pre('A\tB') + ruby + '乙',
  ruby + '甲' + tabs('A\tB') + ruby + '乙',
  ruby + tabs('A\tB') + '乙' + ruby,
  '甲' + ruby + pre('A\tB') + '乙' + ruby,
  '甲，乙，丙，丁，戊，己，庚，辛，壬，癸，',
];
const tabAndReadingRuns = [
  '甲，乙' + pre('A\t<i>B</i>\tC') + '文',
  '甲，乙' + pre('\tA\t'),
  '甲AV To乙' + pre('A\tB\tC') + '文',
  '甲<code style="white-space:pre;tab-size:2">A\tB</code>乙',
  '春风又绿江南岸' + pre('A\tB') + '明月何时照我还',
  ruby + '甲' + tabs('A\tB') + ruby + '乙',
  ruby + '甲' + pre('A\tB') + ruby + '乙',
  ...['', ' ', '<wbr>', '\u200b', '<span> </span><b> </b>', ' <wbr>'].map(join =>
    '甲乙丙丁，戊己庚辛' + pre('A\tB') + join + ruby),
  '甲乙丙丁戊己庚辛壬癸&shy;' + ruby,
].map(start => start + '甲乙丙丁天地玄黄AV To 中文，index testing，文本。');
const tabRuns = [
  tabs('甲，乙\tAB'), tabs('甲，乙\tAB\tCD'), tabs('甲AV To\t乙'), tabs('Office To\t'), tabs('\t甲\t', 4),
  tabs('甲，乙\t丙', 4), tabs('甲乙\tAV\t丙'), tabs('甲乙\t\t丙'), tabs('“Office”\t丙'), tabs('甲乙\t丙。'),
  tabs('甲乙\tAV To\t丙。'), tabs('甲乙\tAV To\t'), tabs('春风\tAB\t秋雨'),
].map(start => start + '甲乙丙丁天地玄黄AV To 中文，index testing，文本。');
const finalReadings = [
  '甲AV To乙' + ruby,
  '<span style="padding-inline:.25em .3em;border:1px solid;margin-inline:3px"><em>「甲</em>AV To乙' + ruby + '</span>',
  '甲AV To乙' + reading('margin-inline:4.25px 3px'),
  '<i>ABC</i>文字' + reading('margin-inline:2px;zoom:1.125'),
  ruby,
  reading('margin-inline:3.5px 4.125px;zoom:1.25'),
  '<span style="border-inline:1px solid;margin-inline:2px">' + reading('margin-inline:3px') + '</span>',
  '<a style="zoom:1.25;color:red">' + ruby + '</a>',
  '甲' + ruby + ruby,
  '甲<ruby jukugo>承<rt>うけたまわ</rt>知<rt>し</rt></ruby>',
  '甲' + tabs('T\tB\tC') + '乙' + ruby,
];

async function checkLines(page, mode, groups) {
  await openHost(page);
  return page.evaluate(async ({ mode, groups }) => {
    const host = document.querySelector('#host');
    const counts = { hard: 0, end: 0, soft: 0, cases: 0 };
    const clean = s => s.replace(/[\s\u00ad\u200b]/gu, '');
    for (const { samples, width, scales, aligns, repeat, textIndent = '8%', borderInline = '' } of groups) {
      for (const zoom of scales) for (const [textAlign, textAlignLast] of aligns) {
        for (const html of samples) {
          const p = document.createElement('p');
          host.replaceChildren(p);
          p.style.cssText = 'font:16.5px/32px "PingFang SC",sans-serif;' +
            'padding-inline:1.75px 3.625px;inline-size:' + width + 'px';
          Object.assign(p.style, { writingMode: mode, zoom, textIndent, borderInline, textAlign, textAlignLast });
          p.innerHTML = repeat ? html + '<br>' + html : html;
          const key = [mode, zoom, textIndent, textAlign, textAlignLast, p.textContent.slice(0, 24)].join(' ');
          Katsuji.apply(host);
          const original = p.cloneNode(true);
          const authored = alignment.authoredAlignment(p);
          if (getComputedStyle(p).textIndent === '0px') throw Error(key + ' 缩进未生效');
          const authors = [...p.querySelectorAll('ruby,rt,b,i,a,em,strong,bdi,span:not(.ts-gap)')];
          Katsuji.applyHangAvoidance(host, {
            lineBreakStrategy: 'optimal', hanFallback: false,
            hangingPunctuation: { hangRight: 'stops', hangLeftIndent: true },
          });
          const lines = Katsuji.measurePlannedLines(p);
          const actual = Katsuji.measureBlockVisualLines(p).lines;
          if (repeat) {
            const expected = 2 * html.split('\n').length;
            if (lines.length !== expected || lines.at(-1).breakType !== 'end' ||
                lines.slice(0, -1).some(row => row.breakType !== 'hard')) throw Error(key + ' 硬断行数或类型错误');
          }
          if (lines.length !== actual.length ||
              lines.some((row, i) => clean(row.text) !== clean(actual[i].text))) throw Error(key + ' 实际断行错误');
          if (p.textContent !== original.textContent || p.querySelector('[data-ts-plan-gap-kind="han"]')) {
            throw Error(key + ' 原文改变或出现汉字间补白');
          }
          const soft = alignment.plannedEdges(p, lines, {
            label: key, allowShort: true, tightContents: true, ...authored,
          });
          counts.soft += soft.length;
          counts.hard += lines.filter(line => line.breakType === 'hard').length;
          counts.end += lines.filter(line => line.breakType === 'end').length;
          counts.cases++;
          Katsuji.resetHangAdjustments(host);
          if (!original.isEqualNode(p) || authors.some(el => !p.contains(el))) throw Error(key + ' 没有恢复作者原节点');
        }
        await new Promise(requestAnimationFrame);
      }
    }
    return counts;
  }, { mode, groups });
}

for (const mode of cjkModes) {
  test('百分比缩进和缩放下逐行核对末行对齐，不改变制表位、注音和软断点 · ' + mode, async ({ page }) => {
    const counts = await checkLines(page, mode, [
      { samples: short, width: 290.375, scales: [0.7, 0.875, 1, 1.125, 1.25], repeat: true,
        aligns: [['justify', 'start'], ['justify', 'center'], ['justify', 'end']] },
      { samples: flowing, width: 202.375, scales: [0.875, 1, 1.125], repeat: false,
        aligns: [['justify', 'center'], ['justify', 'end']] },
    ]);
    expect(counts.cases).toBe(189);
    expect(counts.hard).toBeGreaterThanOrEqual(135);
    expect(counts.soft).toBeGreaterThan(0);
    expect(counts.end).toBe(counts.cases);
  });

  test('切换正文和末行对齐方向时保留悬挂、双向文本和注音两侧的空白 · ' + mode, async ({ page }) => {
    const counts = await checkLines(page, mode, [
      { samples: directions, width: 310.375, scales: [0.875, 1], repeat: true,
        aligns: [['start', 'center'], ['end', 'start'], ['center', 'start'], ['center', 'end'],
          ['end', 'center'], ['start', 'end'], ['center', 'center'], ['end', 'end']] },
    ]);
    expect(counts).toEqual({ cases: 192, hard: 224, end: 192, soft: 0 });
  });

  test('居中和末边对齐也逐行检查跨行链接、长注音与不能补齐的密排行 · ' + mode, async ({ page }) => {
    const counts = await checkLines(page, mode, [
      { samples: flowing, width: 202.375, scales: [0.875, 1, 1.125],
        aligns: [['center', 'start'], ['end', 'center'], ['center', 'auto'], ['end', 'auto']] },
    ]);
    expect(counts.cases).toBe(108);
    expect(counts.end).toBe(counts.cases);
    expect(counts.soft).toBeGreaterThan(0);
    expect(counts.hard).toBeGreaterThan(0);
  });

  test('行首注音保留外边距，逐行缩进和对齐都不额外借位 · ' + mode, async ({ page }) => {
    const counts = await checkLines(page, mode, [
      { samples: leadingReadings, width: 202.375, scales: [0.875, 1],
        aligns: [['center', 'start'], ['end', 'center'], ['center', 'auto']] },
      { samples: leadingReadings, width: 202.375, scales: [0.875, 1], textIndent: '8% each-line',
        aligns: [['start', 'center'], ['end', 'center'], ['center', 'auto']] },
    ]);
    expect(counts.cases).toBe(132);
    expect(counts.end).toBe(counts.cases);
    expect(counts.soft).toBeGreaterThan(0);
    expect(counts.hard).toBe(24);
  });

  test('多处制表符前面的标点和词距不改变下一站，换行前后都实测 · ' + mode, async ({ page }) => {
    const counts = await checkLines(page, mode, [
      { samples: tabRuns, width: 202.375, scales: [0.875, 1], borderInline: '1px solid',
        aligns: [['start', 'start'], ['center', 'end']] },
    ]);
    expect(counts.cases).toBe(52);
    expect(counts.end).toBe(counts.cases);
    expect(counts.soft).toBeGreaterThanOrEqual(counts.cases);
    expect(counts.hard).toBe(0);
  });

  test('不可软断的片段仍保留制表位和换行，前后长注音不能让测量副本另起一行 · ' + mode, async ({ page }) => {
    const counts = await checkLines(page, mode, [
      { samples: positionedRuns, width: 510.375, scales: [0.7, 1], repeat: true,
        aligns: [['start', 'start'], ['start', 'center'], ['start', 'end']] },
      { samples: positionedRuns, width: 510.375, scales: [1], textIndent: '8% each-line', repeat: true,
        aligns: [['start', 'start'], ['end', 'center']] },
    ]);
    expect(counts).toEqual({ cases: 96, hard: 128, end: 96, soft: 0 });
  });

  // Give each set of tab stops and ruby probes an independent document.
  // All 84 paragraphs per writing mode are still checked, 14 at a time.
  for (const zoom of [0.875, 1]) for (const align of [['start', 'start'], ['center', 'end'], ['end', 'center']]) {
    const label = [mode, zoom, ...align].join(' ');
    test('自动换行后复核注音借位、制表位、行首空盒和重新分配的余量 · ' + label, async ({ page }) => {
      const counts = await checkLines(page, mode, [
        { samples: tabAndReadingRuns, width: 202.375, scales: [zoom], borderInline: '1px solid', aligns: [align] },
      ]);
      expect(counts.cases).toBe(14);
      expect(counts.end).toBe(counts.cases);
      expect(counts.soft).toBeGreaterThanOrEqual(counts.cases);
      expect(counts.hard).toBe(0);
    });
  }

  test('平移整行时逐个对照原生排版里的制表位 · ' + mode, async ({ page }) => {
    await openHost(page);
    const count = await page.evaluate(mode => {
      const host = document.querySelector('#host');
      const fields = '<i>A</i>\t<em>B</em>\t\t<b>C</b>';
      const samples = [
        '<span style="white-space:pre;tab-size:3">' + fields + '</span>',
        '<code style="white-space:pre;tab-size:36px">' + fields + '</code>',
        '<span style="white-space:pre-wrap;tab-size:4;zoom:1.125">' + fields + '</span>',
        '<span style="white-space:nowrap"><i style="white-space:pre;tab-size:3">' + fields + '</i></span>',
        '<span style="white-space:break-spaces;tab-size:2.5em">' + fields + '</span>',
      ];
      let count = 0;
      for (const zoom of [0.7, 0.875, 1, 1.125]) for (const align of ['center', 'end']) {
        for (const html of samples) for (const snapToEm of [false, true]) {
          const p = document.createElement('p');
          host.replaceChildren(p);
          p.style.cssText = 'margin:0;inline-size:420.375px;font:16.5px/32px "PingFang SC",sans-serif;' +
            'line-break:anywhere;text-autospace:no-autospace;text-indent:8%;padding-inline:1.75px 3.625px;' +
            'border-inline:1px solid;text-align:start;text-align-last:start';
          Object.assign(p.style, { writingMode: mode, zoom });
          p.innerHTML = html + '<br>' + html;
          const nodes = [...p.querySelectorAll('i:not(:has(i)),em,b')];
          if (nodes.length !== 6) throw Error('缺少制表字段');
          Katsuji.apply(host);
          const read = () => {
            const rail = alignment.rails(p);
            const offsets = nodes.map(el => rail.leading(el.getBoundingClientRect()));
            return offsets.map((n, i) => n - offsets[i - i % 3]);
          };
          // The percentage indent depends on the measure. Vertical tabs
          // can also depend on the inset from the outer border. Reproduce
          // both using native CSS, before the engine runs.
          const authored = p.getAttribute('style');
          if (snapToEm) {
            const width = alignment.rails(p).width;
            p.style.inlineSize = '25em';
            const pad = (width - alignment.rails(p).width) / 2;
            p.style.paddingInline = (1.75 + pad) + 'px ' + (3.625 + pad) + 'px';
          }
          const reference = alignment.rails(p).width;
          const native = read();
          p.setAttribute('style', authored);
          p.style.textAlignLast = align;
          const original = p.cloneNode(true);
          const author = alignment.authoredAlignment(p);
          Katsuji.applyHangAvoidance(host, {
            lineBreakStrategy: 'optimal', hangingPunctuation: false, hanFallback: false, snapToEm,
          });
          const lines = Katsuji.measurePlannedLines(p);
          const name = [mode, zoom, align, snapToEm, html].join(' ');
          alignment.requireEdge(alignment.rails(p).width, name + ' 对照段行长', reference);
          if (lines.length !== 2 || lines[0].breakType !== 'hard') throw Error(name + ' 制表分行错误');
          read().forEach((x, i) => alignment.requireEdge(x, name + ' 字段 ' + i, native[i]));
          alignment.plannedEdges(p, lines, { ...author, allowShort: true, tightContents: true });
          Katsuji.resetHangAdjustments(host);
          if (!p.isEqualNode(original) || nodes.some(node => !p.contains(node))) throw Error(name + ' 复位失败');
          count++;
        }
      }
      return count;
    }, mode);
    expect(count).toBe(80);
  });

  test('末尾长注音不能吞掉标记或借到已经隔开的空间，核对两侧余量总和 · ' + mode, async ({ page }) => {
    const counts = await checkLines(page, mode, [
      { samples: finalReadings, width: 310.375, scales: [0.875, 1], repeat: true,
        aligns: [['start', 'center'], ['end', 'start'], ['end', 'center'], ['start', 'end']] },
    ]);
    expect(counts).toEqual({ cases: 88, hard: 88, end: 88, soft: 0 });
  });
}
