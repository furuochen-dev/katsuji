import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emFrame } from '../src/katsuji/modules/process/paragraph/frame.js';
import { hangConfig, hangOptions } from '../src/katsuji/modules/core/config.js';

test('只给可能伸出正文框的行边预留半格，其他空间尽量等分', () => {
  const frame = hp => emFrame(270, 21, hp, 64);
  assert.deepEqual(frame(false), { width: 252, start: 9, end: 9 });
  assert.deepEqual(frame({ hangLeftIndent: true }), frame(false));
  assert.deepEqual(frame(true), { width: 252, start: 7.5, end: 10.5 });
  assert.deepEqual(frame({ hangLeft: true }), { width: 252, start: 10.5, end: 7.5 });
  assert.deepEqual(frame({ hangLeft: true, hangRight: 'all' }), { width: 231, start: 19.5, end: 19.5 });
  assert.deepEqual(emFrame(420, 21, true, 64), { width: 399, start: 10.5, end: 10.5 });
});

test('取整守住布局精度，差一个完整步长时不向上借位', () => {
  for (const scale of [60, 64, 60 * 1.25, 64 * 1.125]) {
    for (const em of [16, 18.5, 21.6, 19.375]) {
      for (const n of [2, 3, 12, 28, 47]) for (const side of [0, 1, 2]) {
        const hp = side === 2 ? { hangLeft: true, hangRight: 'stops' } : side === 1;
        const ticks = Math.floor((n + side / 2) * em * scale);
        for (const delta of [-1, 0, 1]) {
          const available = (ticks + delta) / scale;
          const { start, width, end } = emFrame(available, em, hp, scale);
          const near = (a, b) => Math.abs(a - b) * scale < 1 + 1e-7;
          assert.ok(near(width, (delta < 0 ? n - 1 : n) * em));
          assert.ok(Math.abs(start + width + end - available) < 1e-8);
          assert.ok(start >= 0 && end >= 0);
          if (side > 0) assert.ok(end >= em / 2 - 1 / scale);
          if (side === 2) assert.ok(start >= em / 2 - 1 / scale);
        }
      }
    }
  }
});

test('不可拆分组比整格正文框略宽时只归还必需的余量，不足以留沟时保留外框', () => {
  const fit = required => emFrame(98.5, 16, true, 64, required);
  assert.deepEqual(fit(78), fit(0));
  assert.deepEqual(fit(81.61), { width: 81.625, start: 8.4375, end: 8.4375 });
  assert.deepEqual(fit(90.5), { width: 90.5, start: 0, end: 8 });
  assert.equal(fit(92), null);
});

test('不可测或不足一个 em 的空间不收成零，局部覆盖不污染全局', () => {
  for (const size of [0, NaN, -1, Infinity, 9, 23]) assert.equal(emFrame(size, 16, true, 64), null);
  assert.equal(emFrame(60, 0, true, 64), null);
  assert.equal(hangConfig.snapToEm, true);
  assert.equal(hangOptions({ hang: { snapToEm: false } }).snapToEm, false);
  assert.equal(hangOptions({ hang: { snapToEm: false }, snapToEm: true }).snapToEm, true);
  assert.equal(hangOptions({}).snapToEm, true);
});
