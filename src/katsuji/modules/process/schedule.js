// Read the viewport once before writing any paragraph. Physical rectangles
// work for restored scroll positions and either direction of vertical text.
export function prioritizeVisible(blocks, view) {
  const { innerWidth, innerHeight } = view;
  const visible = [], rest = [];
  for (const block of blocks) {
    const { left, top, right, bottom } = block.getBoundingClientRect();
    const intersects = right > 0 && left < innerWidth && bottom > 0 && top < innerHeight;
    (intersects ? visible : rest).push(block);
  }
  return { visible, rest };
}

// Yield to input between batches. Wait for a rendering opportunity only
// at the viewport boundary. A visible but busy page can take longer than
// any fixed timeout to reach its first frame.
export function yieldToBrowser(view, signal, paint) {
  return new Promise(resolve => {
    const doc = view.document;
    let timer, frame, channel;
    signal.addEventListener('abort', done, { once: true });
    if (paint && !doc.hidden) {
      doc.addEventListener('visibilitychange', onVisibility);
      frame = view.requestAnimationFrame(resume);
    } else resume();
    function onVisibility() {
      if (doc.hidden) resume();
    }
    function resume() {
      // Resolving inside rAF would resume work before the paint.
      if (frame != null) view.cancelAnimationFrame(frame);
      doc.removeEventListener('visibilitychange', onVisibility);
      // Post a task, not a microtask. Repeated timers can accumulate a
      // minimum delay per paragraph even when the main thread is idle.
      if (!doc.hidden && view.MessageChannel) {
        channel = new view.MessageChannel();
        channel.port1.onmessage = done;
        channel.port2.postMessage(null);
      } else timer = view.setTimeout(done, 0);
    }
    function done() {
      if (frame != null) view.cancelAnimationFrame(frame);
      doc.removeEventListener('visibilitychange', onVisibility);
      if (timer != null) view.clearTimeout(timer);
      channel?.port1.close();
      channel?.port2.close();
      signal.removeEventListener('abort', done);
      resolve();
    }
  });
}
