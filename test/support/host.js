// Load the production stylesheet and surface the first module load failure.
export async function openHost(page, widthEm) {
  await page.goto('/test/browser/harness.html');
  await page.waitForFunction(() => window.__katsujiReady || window.__katsujiError);
  await page.evaluate(em => {
    if (window.__katsujiError) throw Error(window.__katsujiError);
    if (!window.Katsuji || !window.alignment) throw Error('测试页未加载排版或测量模块');
    // Older step-by-step fixtures specify the initial layout budget in em.
    // The two extra pixels compensate for the initial browser wrap reserve.
    // All actual alignment checks use the full measured content box.
    if (em != null) document.querySelector('#host').style.width = 'calc(' + em + 'em + 2px)';
  }, widthEm);
}

// Boundary fixtures deliberately vary the line by a fraction of a pixel.
// Their exact authored lengths must reach the layout code unchanged.
export async function openExactHost(page, widthEm) {
  await openHost(page, widthEm);
  await page.evaluate(() => Katsuji.setHangConfig({ snapToEm: false }));
}
