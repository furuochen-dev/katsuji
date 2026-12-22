import { expect, test } from '@playwright/test';
import { requireEdge } from '../support/alignment.js';
import { openHost } from '../support/host.js';

// Capture the browser's measurement function while its DOM probes are live.
// The query string bypasses this exact route for the original implementation.
const audit = `
  export * from './plan.js?original';
  import { planLines as plan } from './plan.js?original';
  import { checkChoice } from '/test/support/break-choice.js';
  const choices = new WeakMap();
  // Only count the exact line objects that made it to the final page.
  window.auditedLines = lines => {
    const checked = lines.map(line => choices.get(line));
    if (!checked.every(Number.isInteger)) throw Error('现排行缺少断点核对');
    return { checked: checked.reduce((a, b) => a + b, 0), count: lines.length };
  };
  export function planLines(points, target, measure, policy) {
    if (policy.strategyDecider || policy.allowOverflow) throw Error('样张没有使用常规整段搜索');
    const result = plan(points, target, measure, policy);
    const checked = checkChoice(points, target, measure, policy.em, result);
    result?.forEach((line, i) => choices.set(line, i ? 0 : checked));
    return result;
  }
`;

for (const width of [160, 190, 220, 250, 270, 320, 380, 420, 460]) {
  test(`整段断点 ${width}px 在禁用汉字补白时没有遗漏更齐的排法`, async ({ page }, testInfo) => {
    await page.route('**/paragraph/plan.js', route => route.fulfill({ contentType: 'text/javascript', body: audit }));
    await page.setViewportSize({ width: 1260, height: 1100 });
    const errors = [];
    page.on('pageerror', e => errors.push(e));
    await page.goto('/examples/mixed.html?strategy=optimal&width=' + width + '&hang=1');
    await page.waitForFunction(() => window.__typesetReady, null, { timeout: 18000 })
      .catch(err => { throw errors[0] || err; });
    const { runs, paragraphs } = await page.evaluate(async () => {
      const { galleryEdges, afterPaint } = await import('/test/support/alignment.js');
      const { paragraphFor } = await import('/src/katsuji/modules/core/paragraph-state.js');
      await afterPaint();
      const paragraphs = galleryEdges();
      const runs = [...document.querySelectorAll('.paper p')].map(p => window.auditedLines(paragraphFor(p).lines));
      return { runs, paragraphs };
    });
    expect(errors).toEqual([]);
    expect(paragraphs).toHaveLength(7);
    expect(runs.map(r => r.count)).toEqual(paragraphs.map(p => p.count));
    for (const [i, paragraph] of paragraphs.entries()) {
      expect(paragraph.fixed).toBe(true);
      expect(paragraph.rows.length).toBeGreaterThan(0);
      expect(runs[i].checked).toBeGreaterThan(0);
      for (const row of paragraph.rows) {
        requireEdge(row.start, '行首 ' + row.text);
        requireEdge(row.actual, '行尾 ' + row.text, row.expected);
      }
    }
    await testInfo.attach('candidate-counts', {
      body: JSON.stringify(runs), contentType: 'application/json',
    });
  });
}

test('窄栏混排借用断字符悬挂后横竖排都贴边，行文完整', async ({ page }) => {
  await page.route('**/paragraph/plan.js', route => route.fulfill({ contentType: 'text/javascript', body: audit }));
  await page.setViewportSize({ width: 864, height: 640 });
  for (const mode of ['horizontal-tb', 'vertical-rl']) for (const auto of [true, false]) {
    await page.goto('/examples/dom.html?fixture=inline-styles&profile=213.5&snap=1&mode=' + mode + (auto ? '' : '&hyphenate=off'));
    await expect(page.locator('body')).toHaveAttribute('data-status', 'ready');
    const result = await page.evaluate(async auto => {
      const { default: Katsuji } = await import('/src/katsuji/index.js');
      const { paragraphFor } = await import('/src/katsuji/modules/core/paragraph-state.js');
      const { afterPaint, plainAdvance, plannedEdges, rails, requireEdge } = await import('/test/support/alignment.js');
      await afterPaint();
      const p = document.querySelector('#host p');
      const plan = Katsuji.measurePlannedLines(p);
      const visual = Katsuji.measureBlockVisualLines(p).lines;
      const audit = window.auditedLines(paragraphFor(p).lines);
      const rail = rails(p);
      requireEdge(rail.width, '取整后的正文框', 198);
      const rows = plannedEdges(p, plan, { tightContents: true, hangStops: true, flush: auto });
      const table = document.querySelector('#results').rows;
      for (const { i, actual } of rows) {
        requireEdge(parseFloat(table[i].cells[2].title), '表格中的缺口', actual);
        if (auto) requireEdge(actual, '非末行正文边');
        if (actual > 0.05) requireEdge(plan[i].width + actual, '短行自然宽加实测缺口', rail.width);
      }
      // Measure from the first to the last letter, excluding any adjacent
      // script gap. The reference copy has no Katsuji spacing elements.
      for (const tag of ['em', 'strong']) {
        const el = p.querySelector(tag);
        // The same phrase occurs again in the unstyled tail. Match the
        // source range of this node, never a substring on another line.
        const prefix = new Range();
        prefix.setStart(p, 0);
        prefix.setEndBefore(el);
        const from = prefix.toString().length;
        const to = from + el.textContent.length;
        const row = rows.find(({ i }) => plan[i].sourceStart <= from && plan[i].sourceEnd >= to);
        if (!row) continue; // A split run has no single-line advance.
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        const letters = [];
        while (walker.nextNode()) if (/\S/.test(walker.currentNode.data)) letters.push(walker.currentNode);
        const run = new Range();
        run.setStart(letters[0], 0);
        run.setEnd(letters.at(-1), letters.at(-1).length);
        const natural = plainAdvance(el, el.textContent);
        const actual = rail.size(run.getBoundingClientRect());
        if (row.actual > 0.05) {
          requireEdge(actual, tag + ' 短行实际词距', natural);
        } else if (plan[row.i].wideSpace > 0) {
          // Keep both neighbours when measuring the native space. Shaping
          // two isolated words changes kerning and rounds each word twice.
          const probe = el.cloneNode(false);
          probe.style.cssText = 'position:absolute;visibility:hidden;white-space:nowrap';
          probe.textContent = el.textContent;
          el.after(probe);
          const index = probe.textContent.indexOf(' ');
          const blank = new Range();
          blank.setStart(probe.firstChild, index);
          blank.setEnd(probe.firstChild, index + 1);
          const space = rail.size(blank.getBoundingClientRect());
          probe.remove();
          const em = parseFloat(getComputedStyle(el).fontSize);
          const limit = Math.max(4.25 * space, Math.min(em, 6 * space));
          const width = actual - natural + space;
          if (width > limit + 0.05) throw Error(tag + ' 词距 ' + width + ' 超过局部上限 ' + limit);
        }
      }
      return {
        audit, text: visual.map(line => line.text), count: table.length,
        checked: rows.length, original: p.textContent,
        hung: p.querySelectorAll('[data-ts-plan-hyphen] + [data-ts-plan-edge-hang="end"]').length,
      };
    }, auto);
    expect(result.audit.count).toBe(result.count);
    expect(result.text).toHaveLength(result.count);
    expect(result.text.some(text => text.includes('narrow'))).toBe(true);
    expect(result.checked).toBe(result.count - 1);
    if (auto) {
      expect(result.hung).toBeGreaterThan(0);
      await expect(page.locator("#host [data-ts-plan-hyphen]")).toHaveCount(result.hung);
    } else {
      expect(result.hung).toBe(0);
      expect(result.audit.checked).toBeGreaterThan(0);
      await expect(page.locator('#host [data-ts-plan-hyphen]')).toHaveCount(0);
    }
    const compact = text => text.replace(/\s/gu, '');
    expect(compact(result.text.join(''))).toBe(compact(result.original));
    await expect(page.locator('#host p a u em')).toHaveText('AVATAR office');
    await expect(page.locator('#host p s')).toHaveText('spacing');
  }
});

test('混排行内盒在正确的正文框内寻优，不能靠取消取整或悬挂来减少缺口', async ({ page }, testInfo) => {
  await page.route('**/paragraph/plan.js', route => route.fulfill({ contentType: 'text/javascript', body: audit }));
  await openHost(page);
  const runs = await page.evaluate(async () => {
    const { fixtures, profiles, modes, sampleSection, sampleOptions } = await import('/examples/dom-samples.js');
    const { paragraphFor } = await import('/src/katsuji/modules/core/paragraph-state.js');
    const host = document.querySelector('#host');
    const fixture = fixtures.find(([name]) => name === 'independent-boxes');
    const results = [];
    for (const mode of modes) for (const [size, width] of [[158.75, 144], [213.5, 198]]) {
      const profile = profiles.find(p => p.size === size);
      const section = sampleSection(fixture, mode, profile);
      host.replaceChildren(section);
      const p = section.querySelector('p');
      const label = mode + ' ' + size;
      await alignment.afterPaint();
      Katsuji.applyPunctPreset('default');
      Katsuji.setPunctConfig(profile.punct);
      Katsuji.apply(host);
      Katsuji.applyHangAvoidance(host, sampleOptions(profile, true));
      await alignment.afterPaint();
      const rail = alignment.rails(p);
      alignment.requireEdge(rail.size(p.getBoundingClientRect()), label + ' 外框', size);
      alignment.requireEdge(rail.width, label + ' 正文框', width);
      const lines = Katsuji.measurePlannedLines(p);
      for (const line of lines) alignment.requireEdge(line.target, label + ' 规划行长', width);
      const run = window.auditedLines(paragraphFor(p).lines);
      const rows = alignment.plannedEdges(p, lines, {
        label, tightContents: true, hangStops: !!profile.hangingPunctuation,
      });
      if (!rows.length || run.count !== lines.length) throw Error(label + ' 缺少实排行');
      results.push({ mode, size, width, ...run, rows });
      Katsuji.resetHangAdjustments(host);
    }
    return results;
  });
  expect(runs).toHaveLength(10);
  await testInfo.attach('candidate-counts', { body: JSON.stringify(runs), contentType: 'application/json' });
});

test('关闭取整的窄栏能收下完整粗体词，实测末字与悬挂逗号', async ({ page }) => {
  await page.route('**/paragraph/plan.js', route => route.fulfill({ contentType: 'text/javascript', body: audit }));
  for (const mode of ['horizontal-tb', 'vertical-rl']) {
    await page.goto('/examples/dom.html?fixture=inline-styles&profile=213.5&snap=0&mode=' + mode);
    await expect(page.locator('body')).toHaveAttribute('data-status', 'ready');
    await expect(page.locator('#snap')).not.toBeChecked();
    await page.evaluate(async () => {
      const { afterPaint, plannedEdges, rails, requireEdge } = await import('/test/support/alignment.js');
      const { default: Katsuji } = await import('/src/katsuji/index.js');
      const { paragraphFor } = await import('/src/katsuji/modules/core/paragraph-state.js');
      await afterPaint();
      const p = document.querySelector('#host p');
      const rail = rails(p);
      requireEdge(rail.width, '未取整正文框', 213.5);
      const plan = Katsuji.measurePlannedLines(p);
      const visual = Katsuji.measureBlockVisualLines(p).lines;
      if (!visual[0].text.trimEnd().endsWith('乙affine,')) throw Error('未收下完整词 ' + visual[0].text);
      const rows = plannedEdges(p, plan, { tightContents: true, hangStops: true, flush: true });
      if (rows.length !== visual.length - 1 || !window.auditedLines(paragraphFor(p).lines).checked) {
        throw Error('漏检正文行或候选断点');
      }
      for (const row of rows) requireEdge(row.actual, '非末行正文边');
      // WebKit rounds partial text ranges outwards. Measure the full bold
      // fragment and independently shape its prefix with and without comma.
      const { plainAdvance } = await import('/test/support/alignment.js');
      const strong = p.querySelector('strong');
      const comma = plainAdvance(strong, 'affine,') - plainAdvance(strong, 'affine');
      if (!(comma > 0)) throw Error('缺少逗号宽度');
      const range = new Range();
      range.selectNodeContents(strong);
      const fragment = [...range.getClientRects()].find(r => r.width && r.height);
      requireEdge(rail.trailing(fragment), '粗体逗号挂出量', -comma);
    });
  }
});
