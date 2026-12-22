import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EDGE_TOLERANCE } from './alignment.js';

function measuredRows(paragraph) {
  const { count, checked } = paragraph;
  const rows = paragraph.rows ?? paragraph.measured;
  if (!Number.isInteger(count) || count < 1 || !Array.isArray(checked) || !Array.isArray(rows) ||
      rows.length !== checked.length || rows.some(({ i }, n) =>
        !Number.isInteger(i) || i < 0 || i >= count || i !== checked[n] || (n > 0 && i <= checked[n - 1]))) {
    throw Error('待齐行与实测行号不符');
  }
  return rows;
}

// A test can verify a real shortfall. Count what was measured independently
// of the expected residual, pass/fail result and any rounding in the UI.
export default class GeometryReporter {
  files = new Set();
  groups = new Map();
  errors = [];

  printsToStdio() { return false; }

  onTestEnd(test, result) {
    for (const item of result.attachments) {
      const dom = item.name === 'dom-geometry';
      if (!dom && item.name !== 'gallery-geometry' && item.name !== 'sweep-geometry') continue;
      try {
        const { use, outputDir } = test.parent.project();
        const browser = use.browserName || use.channel || 'chromium';
        const data = JSON.parse((item.body ?? readFileSync(item.path)).toString());
        const record = { browser, name: test.title, kind: item.name, status: result.status, retry: result.retry, data };
        const file = join(outputDir, 'line-edges.jsonl');
        if (!this.files.has(file)) mkdirSync(outputDir, { recursive: true });
        writeFileSync(file, JSON.stringify(record) + '\n', { flag: this.files.has(file) ? 'a' : 'w' });
        this.files.add(file);

        const rows = (dom ? data : data.paragraphs).flatMap(measuredRows);
        if (!rows.length || rows.some(row => !Number.isFinite(row?.actual) || !Number.isFinite(row?.start))) {
          throw Error('行边实测数据为空或无效');
        }
        const snap = dom ? data[0].snapToEm : data.snap;
        const profile = dom ? 'DOM ' + data[0].size + 'px'
          : item.name === 'sweep-geometry' ? data.series : '样张 ' + (data.hang ? '悬挂' : '不悬挂');
        const key = [browser, profile, snap ? '整格' : '原行长'].join(' ');
        const group = this.groups.get(key) ?? { total: 0, flush: 0, short: 0, over: 0, max: 0 };
        for (const { start, actual } of rows) {
          group.total++;
          if (Math.min(start, actual) <= -EDGE_TOLERANCE) group.over++;
          else if (Math.max(start, actual) >= EDGE_TOLERANCE) group.short++;
          else group.flush++;
          group.max = Math.max(group.max, Math.abs(start), Math.abs(actual));
        }
        this.groups.set(key, group);
      } catch (error) {
        this.errors.push(test.title + ' ' + error.message);
      }
    }
  }

  async onEnd() {
    for (const [key, g] of this.groups) {
      console.log(`  ${key}   待齐 ${g.total}   贴边 ${g.flush}   未到 ${g.short}   越线 ${g.over}   最大偏差 ${g.max}px`);
    }
    for (const file of this.files) console.log('  逐行实测 ' + file);
    if (this.errors.length) {
      for (const error of this.errors) console.error(error);
      return { status: 'failed' };
    }
  }
}
