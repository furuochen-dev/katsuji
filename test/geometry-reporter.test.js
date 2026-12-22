import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import GeometryReporter from './support/geometry-reporter.js';

function reporting(t) {
  const outputDir = mkdtempSync(join(tmpdir(), 'katsuji-edges-'));
  t.after(() => rmSync(outputDir, { recursive: true, force: true }));
  const project = () => ({ outputDir, use: { browserName: 'webkit' } });
  const reporter = new GeometryReporter();
  const emit = (...attachments) => reporter.onTestEnd({ parent: { project }, title: '样本' },
    { attachments, status: 'passed', retry: 0 });
  return { reporter, emit, file: join(outputDir, 'line-edges.jsonl'), outputDir };
}

function gallery(snap, ...values) {
  const rows = values.map((actual, i) => ({ i, start: 0, actual, text: '架', expected: 0 }));
  const data = { paragraphs: [{ count: rows.length + 1, checked: rows.map(r => r.i), rows },
    { count: 1, checked: [], rows: [] }], hang: true, snap };
  return { name: 'gallery-geometry', body: Buffer.from(JSON.stringify(data)) };
}

test('行边报告只数实测值，保留零、正负边界和普通测试通过时的缺口', async t => {
  const { reporter, emit, file, outputDir } = reporting(t);
  const log = t.mock.method(console, 'log', () => {});
  writeFileSync(file, 'old data');
  emit({ name: 'screenshot' }, gallery(true, 0, 0.0499, -0.0499, 0.05, -0.05), gallery(false, 18));
  emit(gallery(true, 1));
  const path = join(outputDir, 'matrix.json');
  writeFileSync(path, JSON.stringify([{ size: 213.5, snapToEm: true, count: 6, checked: [2, 3, 4], measured: [
    { i: 2, start: 0, actual: 0 }, { i: 3, start: 1, actual: 0 }, { i: 4, start: -0.05, actual: 1 },
  ] }]));
  emit({ name: 'dom-geometry', path });
  assert.equal(await reporter.onEnd(), undefined);
  const records = readFileSync(file, 'utf8').trim().split('\n').map(row => JSON.parse(row));
  assert.equal(records.length, 4);
  assert.equal(records[1].status, 'passed');
  assert.equal(records[1].data.paragraphs[0].rows[0].actual, 18);
  assert.equal(records.at(-1).data[0].measured[0].i, 2);
  const lines = log.mock.calls.map(call => call.arguments[0]);
  assert.match(lines[0], /webkit 样张 悬挂 整格 +待齐 6 +贴边 3 +未到 2 +越线 1 +最大偏差 1px/);
  assert.match(lines[1], /原行长 +待齐 1 +贴边 0 +未到 1 +越线 0 +最大偏差 18px/);
  assert.match(lines[2], /DOM 213.5px 整格 +待齐 3 +贴边 1 +未到 1 +越线 1/);
});

test('缺测和 JSON 中被转为 null 的无穷值不能悄悄算成齐边', async t => {
  const { reporter, emit } = reporting(t);
  t.mock.method(console, 'log', () => {});
  const error = t.mock.method(console, 'error', () => {});
  emit(gallery(true), gallery(false, Infinity), gallery(true, 0, undefined));
  assert.deepEqual(await reporter.onEnd(), { status: 'failed' });
  assert.equal(error.mock.callCount(), 3);
  assert.equal(reporter.groups.size, 0);
});

test('方块字报告保留无缝短行，漏行、重复行或错行不能算作贴边', async t => {
  const { reporter, emit } = reporting(t);
  const log = t.mock.method(console, 'log', () => {});
  const errors = t.mock.method(console, 'error', () => {});
  function sweep(...indices) {
    const rows = indices.map(i => ({ i, start: 0, actual: i === 1 ? 16 : 0 }));
    const data = { series: '版本对照', snap: true, paragraphs: [{ count: 3, checked: [0, 1], rows }] };
    return { name: 'sweep-geometry', body: Buffer.from(JSON.stringify(data)) };
  }
  emit(sweep(0, 1), sweep(0), sweep(0, 0), sweep(0, 3), sweep(0, 2));
  assert.deepEqual(await reporter.onEnd(), { status: 'failed' });
  assert.equal(errors.mock.callCount(), 4);
  assert.match(log.mock.calls[0].arguments[0], /webkit 版本对照 整格 +待齐 2 +贴边 1 +未到 1 +越线 0 +最大偏差 16px/);
});
