import { expect } from '@playwright/test';
import { requireEdge } from './alignment.js';

// Exercise the same source whitespace, punctuation group and gutter toggle
// in both axes. The fixture supplies the initial column height in vertical text.
export async function verifySourceIndentation(page, sizeToPrefix) {
  await page.evaluate(() => {
    const host = document.getElementById('host');
    host.innerHTML =
      '\n      <p>\n        甲乙丙丁戊己庚辛壬癸子丑寅卯辰巳午未申酉戌亥甲乙丙丁戊己庚辛壬癸，后面还有汉字汉字汉字汉字汉字汉字。\n      </p>\n      <p>\n        子丑寅卯辰巳午未申酉戌亥甲乙丙丁戊己庚辛壬癸子丑寅卯辰巳午未申酉，后面还有汉字汉字汉字汉字汉字汉字。\n      </p>\n    ';
  });
  if (sizeToPrefix) await sizeToPrefix(page, 16);
  const info = await page.evaluate(() => {
    const host = document.getElementById('host');
    window.Katsuji.apply(host);
    const blocks = [...host.querySelectorAll('p')];
    const widths = blocks.map(p => alignment.rails(p).width);
    for (const [i, p] of blocks.entries()) {
      // Keep the same content size when the hanging gutter is added.
      p.style.boxSizing = 'content-box';
      p.style.inlineSize = widths[i] + 'px';
    }
    return [false, true].map(snapToEm => {
      const sequence = [false, true, false].map(hangingPunctuation => {
        Katsuji.applyHangAvoidance(host, { snapToEm, hangingPunctuation, hanFallback: false });
        return blocks.map((p, i) => {
          const em = parseFloat(getComputedStyle(p).fontSize);
          const count = Math.floor(widths[i] / em - (hangingPunctuation ? 0.5 : 0));
          alignment.requireEdge(alignment.rails(p).width, '正文行长', snapToEm ? count * em : widths[i]);
          const rows = alignment.squareEdges(p, undefined, { hangStops: hangingPunctuation });
          const text = p.textContent.replace(/\s+/gu, '');
          if (rows.map(row => row.text).join('') !== text) throw Error('缩进或换行导致正文缺失');
          return rows;
        });
      });
      Katsuji.resetHangAdjustments(host);
      return sequence;
    });
  });
  for (const [first, , again] of info) expect(again).toEqual(first);
  const [normal, hung] = info[0];
  expect(normal).toHaveLength(2);
  expect(hung).toHaveLength(2);
  for (const [i, rows] of normal.entries()) {
    const last = ['癸', '酉'][i];
    expect(rows.map(row => row.checked)).toEqual([true, true, true, false]);
    expect(rows[0].text).toHaveLength(16);
    expect(rows[0].gap).toBeGreaterThan(1);
    expect(rows[0].gap).toBeLessThan(3.05);
    // The sixteenth glyph fits by itself, but cannot leave the comma behind.
    expect(rows[1].text).toHaveLength(15);
    expect(rows[2].text.startsWith(last + '，')).toBe(true);
    requireEdge(rows[2].gap, '有标点空的行');
    expect(hung[i].map(row => row.hang)).toEqual([false, true, true]);
    expect(hung[i][1].text).toBe(rows[1].text + last + '，');
    expect(hung[i].map(row => row.text).join('')).toBe(rows.map(row => row.text).join(''));
  }
}
