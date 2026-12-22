import { test, expect } from '@playwright/test';
import { openHost } from '../support/host.js';

for (const mode of ['horizontal-tb', 'vertical-rl', 'vertical-lr']) {
  test(`首屏先完成，余下段落仍保留原文，最后与同步断点和字框一致（${mode}）`, async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 360 });
    await openHost(page);
    const result = await page.evaluate(async mode => {
      const root = document.querySelector('#host');
      root.style.cssText = 'writing-mode:' + mode + ';inline-size:225px;block-size:360px';
      root.lang = 'en';
      const html = Array.from({ length: 10 }, (_, i) =>
        '<p>' + '甲乙丙丁戊己庚辛壬癸'[i] +
        '说，「看 <em>optical spacing</em> 和 <b>AVATAR</b> 的字距。」再看后面一行。</p>').join('');
      const options = { lineBreakStrategy: 'optimal', hanFallback: false };
      root.innerHTML = html;
      await document.fonts.ready;
      const blocks = [...root.children];
      const visible = blocks.filter(p => {
        const r = p.getBoundingClientRect();
        return r.top < innerHeight && r.bottom > 0 && r.left < innerWidth && r.right > 0;
      });
      const rest = blocks.filter(p => !visible.includes(p));
      const pristine = rest.map(p => p.innerHTML);
      const snap = p => {
        const range = document.createRange();
        range.selectNodeContents(p);
        return {
          plan: Katsuji.measurePlannedLines(p).map(({ text, hyphen }) => text + hyphen),
          lines: Katsuji.measureBlockVisualLines(p).lines.map(line => line.text),
          rects: [...range.getClientRects()].map(r => [r.x, r.y, r.width, r.height]),
        };
      };
      let first, pending, atFrame, calls = 0;
      const done = await Katsuji.typeset(root, {
        ...options,
        onFirstScreen() {
          calls++;
          first = visible.map(snap);
          pending = rest.map(p => p.innerHTML);
          requestAnimationFrame(() => { atFrame = rest.map(p => p.innerHTML); });
        },
      });
      const final = blocks.map(snap);
      const stable = visible.map(snap);
      root.innerHTML = html;
      Katsuji.apply(root);
      Katsuji.applyHangAvoidance(root, options);
      const sync = [...root.children].map(snap);
      return {
        done, calls, count: first.length, ready: first.every(p => p.plan.length && p.lines.length),
        frameBeforeRest: JSON.stringify(pristine) === JSON.stringify(atFrame),
        pristine: JSON.stringify(pristine) === JSON.stringify(pending),
        stable: JSON.stringify(first) === JSON.stringify(stable),
        matches: JSON.stringify(final) === JSON.stringify(sync),
      };
    }, mode);
    expect(result.count).toBeGreaterThan(0);
    expect(result.count).toBeLessThan(10);
    expect(result).toMatchObject({ done: true, calls: 1, ready: true, pristine: true, stable: true, matches: true });
    expect(result.frameBeforeRest).toBe(true);
  });
}

test('恢复阅读位置时先排眼前一段，取消后不再改写上下文', async ({ page }) => {
  await openHost(page);
  const result = await page.evaluate(async () => {
    const root = document.querySelector('#host');
    root.innerHTML = '<p style="height:110vh">前文。</p><p style="height:110vh">中间正文，已有位置。</p><p>后文。</p>';
    const [before, current, after] = root.children;
    current.scrollIntoView();
    const pristine = [before.innerHTML, after.innerHTML];
    const abort = new AbortController();
    const done = await Katsuji.typeset(root, {
      lineBreakStrategy: 'optimal',
      signal: abort.signal,
      onFirstScreen: () => abort.abort(),
    });
    return { done, pristine, actual: [before.innerHTML, after.innerHTML], count: Katsuji.measurePlannedLines(current).length };
  });
  expect(result.done).toBe(false);
  expect(result.count).toBeGreaterThan(0);
  expect(result.actual).toEqual(result.pristine);
});

test('等待下一帧时重排、重新切缝、复位或中止，旧游标不能再提交', async ({ page }) => {
  await openHost(page);
  const results = await page.evaluate(async () => {
    const root = document.querySelector('#host');
    const outcomes = [];
    for (const action of ['restart', 'apply', 'reset', 'abort', 'sync', 'step']) {
      root.innerHTML = '<p>第一行 text。</p><p style="margin-top:150vh">下一行等一下。</p>';
      const controller = new AbortController();
      let ready;
      const first = new Promise(resolve => { ready = resolve; });
      const old = Katsuji.typeset(root, { onFirstScreen: ready, signal: controller.signal });
      await first;
      if (action === 'restart') {
        root.innerHTML = '<p>新的正文。</p>';
        if (!await Katsuji.typeset(root)) throw new Error('replacement cancelled');
      }
      if (action === 'apply') Katsuji.apply(root);
      if (action === 'reset') Katsuji.resetHangAdjustments(root);
      if (action === 'abort') controller.abort();
      if (action === 'sync') Katsuji.applyHangAvoidance(root);
      if (action === 'step') Katsuji.stepHangAvoidance(root);
      const snapshot = root.innerHTML;
      outcomes.push({ action, stopped: !await old, stable: snapshot === root.innerHTML });
    }
    return outcomes;
  });
  for (const result of results) expect(result).toMatchObject({ stopped: true, stable: true });
});
