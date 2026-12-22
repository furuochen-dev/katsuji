import assert from 'node:assert/strict';
import test from 'node:test';
import { yieldToBrowser } from '../src/katsuji/modules/process/schedule.js';

// Drive a task and an animation frame separately. A promise resolved
// inside the frame could run the next paragraph before the first paint.
function page() {
  const pending = new Map();
  const view = {
    document: Object.assign(new EventTarget(), { hidden: false }),
    requestAnimationFrame(callback) { pending.set('frame', callback); return 'frame'; },
    cancelAnimationFrame(key) { pending.delete(key); },
    setTimeout(callback) { pending.set('timer', callback); return 'timer'; },
    clearTimeout(key) { pending.delete(key); },
    MessageChannel: class {
      port1 = { close() { pending.delete('message'); } };
      port2 = {
        postMessage: () => pending.set('message', this.port1.onmessage),
        close() { pending.delete('sender'); },
      };
      constructor() { pending.set('sender', null); }
    },
  };
  return { view, pending };
}

test('首屏后的续排先等帧再交给新任务，正常恢复和中止都会释放端口', async () => {
  for (const cancel of [false, true]) {
    const { view, pending } = page();
    const controller = new AbortController();
    let resumed = false;
    const work = yieldToBrowser(view, controller.signal, true).then(() => { resumed = true; });
    assert.deepEqual([...pending.keys()], ['frame']);
    pending.get('frame')();
    await Promise.resolve();
    assert.equal(resumed, false);
    assert.deepEqual([...pending.keys()], ['sender', 'message']);
    if (cancel) controller.abort();
    else pending.get('message')();
    await work;
    assert.equal(pending.size, 0);
  }
});

test('等待时切到后台就取消帧请求，不支持消息端口的页面也能继续', async () => {
  for (const background of [false, true]) {
    const { view, pending } = page();
    if (!background) delete view.MessageChannel;
    const work = yieldToBrowser(view, new AbortController().signal, background);
    if (background) {
      view.document.hidden = true;
      view.document.dispatchEvent(new Event('visibilitychange'));
    }
    assert.deepEqual([...pending.keys()], ['timer']);
    pending.get('timer')();
    await work;
    assert.equal(pending.size, 0);
  }
});
