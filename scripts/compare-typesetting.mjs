// Compare two independently built bundles in the same browser on the same machine.
// Usage: node scripts/compare-typesetting.mjs /path/to/reference/dist [chromium|firefox|webkit] [--no-snap]
import { chromium, firefox, webkit } from '@playwright/test';
import { resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { cjkCases, cjkModes } from '../test/support/cjk-samples.js';
import { snapshotProblems } from '../test/support/typesetting-snapshot.js';

const [reference, engine = 'chromium', option, ...extra] = process.argv.slice(2);
if (!reference) throw Error('Pass the reference dist directory as the first argument.');
if (extra.length || (option && option !== '--no-snap')) throw Error('Only --no-snap is supported after the engine name.');
const frame = option === '--no-snap' ? { snapToEm: false } : {};
const browser = await ({ chromium, firefox, webkit })[engine].launch();
async function capture(dist, options) {
  // Transfer one direction's rectangles and DOM at a time. In particular,
  // Firefox can retain a large serialized result until the page is closed.
  const entries = [];
  for (const mode of cjkModes) entries.push(...await captureMode(dist, options, cjkCases(mode)));
  return entries;
}

async function captureMode(dist, options, specimens) {
  const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1000, height: 900 } });
  try {
    await page.setContent('<!doctype html><html lang="zh-Hans"><meta charset="utf-8"><style>' +
      await readFile(resolve(dist, 'katsuji.css'), 'utf8') +
      '</style><body style="font-family:PingFang SC,sans-serif"><main></main></body></html>');
    await page.addScriptTag({ path: resolve(dist, 'katsuji.js') });
    return await page.evaluate(async ({ options, specimens }) => {
      const host = document.querySelector('main');
      const range = document.createRange();
      const coords = r => [r.x, r.y, r.width, r.height];
      // These specimens have a uniform body size. Read visible text
      // independently so the same omitted line cannot pass in both builds.
      function readText(p, mode, size) {
        const rects = [];
        const physical = [];
        const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
        let center;
        let text = '';
        while (walker.nextNode()) {
          const node = walker.currentNode;
          if (node.parentElement.closest('rt,rp,rtc,[hidden]')) continue;
          text += node.data;
          const combined = mode.startsWith('vertical-') &&
            getComputedStyle(node.parentElement).textCombineUpright === 'all';
          // WebKit can give all the advance to the first digit. Require both
          // the text run and the upright cell to exist, then track that cell
          // as a unit. Keep partial rects for the build-to-build comparison.
          const cell = combined && node.parentElement.getBoundingClientRect();
          if (combined) range.selectNodeContents(node);
          const run = combined && coords(range.getBoundingClientRect());
          let offset = 0;
          for (const ch of node.data) {
            range.setStart(node, offset);
            offset += ch.length;
            range.setEnd(node, offset);
            const bounds = range.getBoundingClientRect();
            const glyph = coords(bounds);
            rects.push(combined ? { glyph, run, cell: coords(cell) } : { glyph });
            if (/[\s\u00ad\u200b]/u.test(ch)) continue;
            const r = cell || bounds;
            const cross = mode === 'horizontal-tb' ? (r.top + r.bottom) / 2 : (r.left + r.right) / 2;
            if (center == null || Math.abs(cross - center) > size / 2) {
              physical.push('');
              center = cross;
            }
            physical[physical.length - 1] += ch;
          }
        }
        return { rects, physical, text };
      }
      const entries = [];
      host.textContent = [...new Set(specimens.map(({ html }) => html))].join('');
      await document.fonts.ready;
      for (const { mode, size, width, punct, hangingPunctuation, index, html } of specimens) {
        Katsuji.applyPunctPreset('default');
        Katsuji.setPunctConfig(punct);
        // Reset the previous fixture's line-break override before replacing cssText.
        Katsuji.unrelaxBuiltinLineBreak(host);
        host.style.cssText = `writing-mode:${mode};font-size:${size}px;line-height:1.5`;
        host.innerHTML = `<p style="margin:0;inline-size:${width}px;box-sizing:border-box;text-indent:1em">${html}</p>`;
        const p = host.firstChild;
        const source = p.cloneNode(true);
        source.querySelectorAll('rt,rp,rtc,[hidden]').forEach(node => node.remove());
        Katsuji.apply(host);
        Katsuji.applyHangAvoidance(host, { hangingPunctuation, ...options });
        const lines = Katsuji.measureBlockVisualLines(p).lines.map(({ text, lineWidthPx }) => [text, lineWidthPx]);
        const { rects, physical, text } = readText(p, mode, size);
        const han = [...p.querySelectorAll('[data-ts-plan-gap-kind="han"]')].map(el =>
          el.getBoundingClientRect()[mode === 'horizontal-tb' ? 'width' : 'height']);
        entries.push({ mode, size, width, index, hangingPunctuation, source: source.textContent, text, lines,
          physical, rects, han, dom: p.outerHTML });
      }
      return entries;
    }, { options, specimens });
  } finally {
    await page.close();
  }
}

function checkMeasurements(cases, label, options) {
  // 11 specimens in five directions, plus one in each vertical direction.
  const expected = (11 * 5 + 2) * 4 * 3;
  const keys = new Set(cases.map(({ mode, size, width, index, hangingPunctuation }) =>
    JSON.stringify([mode, size, width, index, hangingPunctuation])));
  if (cases.length !== expected || keys.size !== expected) {
    throw Error(`${label} has ${cases.length} cases with ${keys.size} unique settings, expected ${expected}.`);
  }
  const invalid = [];
  for (const row of cases) {
    const problems = snapshotProblems(row, options);
    if (problems.length) invalid.push({ ...row, problems });
  }
  if (invalid.length) {
    console.error(engine, label, invalid.length, 'invalid measurements', invalid.slice(0, 2).map(
      ({ mode, size, width, index, lines, physical, problems }) => ({ mode, size, width, index, lines, physical, problems })));
    process.exitCode = 1;
  }
}

try {
  const current = {};
  console.log(engine, option ? 'snapToEm: false' : 'default frame');
  for (const [label, options] of [['default', frame], ['strict', { ...frame, hanFallback: false }]]) {
    const expected = await capture(reference, options);
    checkMeasurements(expected, 'reference ' + label, options);
    const actual = await capture('dist', options);
    current[label] = actual;
    checkMeasurements(actual, label, options);
    if (actual.length !== expected.length) throw Error('The builds produced different case counts.');
    const differences = [];
    let changedBreaks = 0;
    let changedPositions = 0;
    let changedReports = 0;
    for (const [i, row] of expected.entries()) {
      const changed = ['physical', 'rects', 'lines', 'han', 'dom'].filter((key) => !isDeepStrictEqual(row[key], actual[i][key]));
      if (changed.length) {
        if (changed.includes('physical')) changedBreaks++;
        else if (changed.includes('rects') || changed.includes('han')) changedPositions++;
        else if (changed.includes('lines')) changedReports++;
        const { mode, size, width, index, hangingPunctuation, lines, physical } = row;
        differences.push({ mode, size, width, index, hangingPunctuation, changed, lines, actual: actual[i].lines,
          ...(changed.includes('physical') && { physical, actualPhysical: actual[i].physical }) });
      }
    }
    const domOnly = differences.length - changedBreaks - changedPositions - changedReports;
    console.log(`${engine} ${label}  ${expected.length} cases  ${differences.length} differences  ` +
      `${changedBreaks} with different breaks  ${changedPositions} with moved glyphs on the same lines  ` +
      `${changedReports} with unchanged geometry but different diagnostics  ${domOnly} DOM only`);
    if (differences.length) {
      // Show real line changes before changes in an internal attribute.
      const priority = ['physical', 'rects', 'lines', 'han', 'dom'];
      differences.sort((a, b) => priority.indexOf(a.changed[0]) - priority.indexOf(b.changed[0]));
      console.error(JSON.stringify(differences.slice(0, 3), null, 2));
      process.exitCode = 1;
    }
  }

  // Enabling the last resort can change the best breaks for the paragraph.
  // Require an actual visible Han space for every changed specimen, and
  // reject such a space unconditionally in the strict run above.
  let changed = 0;
  let spaces = 0;
  let largest = 0;
  for (const [i, row] of current.default.entries()) {
    const strict = current.strict[i];
    if (isDeepStrictEqual(row, strict)) continue;
    if (!row.han.length || !strict) {
      console.error(engine, 'unexplained fallback difference', row.mode, row.size, row.width, row.index);
      process.exitCode = 1;
      continue;
    }
    changed++;
    spaces += row.han.length;
    largest = Math.max(largest, ...row.han);
  }
  console.log(`${engine} fallback  ${changed} cases  ${spaces} Han gaps  largest ${largest}px`);
} finally {
  await browser.close();
}
