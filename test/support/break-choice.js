import { expectedFit } from './alignment.js';

// The gallery disables Han spacing. Reconstruct the achievable residual from
// natural widths and gap capacities, without reading scoreLine or fit.residual.
const tick = 1 / 64;
function evaluate(target, measured, start, end, first, last, em) {
  const { width, gaps, pulledStop, verticalReserve } = measured;
  const delta = target - width;
  const natural = last && !pulledStop;
  const amount = natural ? Math.min(0, delta) : delta;
  let fit = expectedFit(amount, gaps, false);
  if (fit.residual < -tick && verticalReserve) {
    fit = expectedFit(amount, [...new Set([...gaps, ...verticalReserve])], false);
  }
  const { residual, energy } = fit;
  if (residual < -tick) return { gap: Infinity };
  if (!Number.isFinite(residual)) throw Error('候选行缺少有效量宽');
  const gap = residual > tick ? residual : 0;
  let cost = (last ? 0 : 1 / 8) + (gap ? gap / em + 1 / 8 : 0);
  if (end.type === 'auto') cost += start.type === 'auto' ? 2 : 1;
  if (!first && end.type === 'end') {
    cost += Math.max(0, 1 - 3 * width / target) ** 2;
    if ((start.type === 'auto' && start.wordEnd != null && start.wordEnd === end.contentEnd) ||
        (end.endsWithSquare && end.contentEnd === start.nextVisibleStart + 1)) cost++;
  }
  cost += energy / em;
  return { gap, cost };
}

function minimum(rows, limit = Infinity) {
  const best = Array(rows.length);
  best[rows.length - 1] = { splits: 0, value: 0 };
  for (let i = rows.length - 2; i >= 0; i--) {
    for (const { end, gap, cost, split } of rows[i]) {
      const tail = best[end];
      if (!tail || gap > limit) continue;
      const splits = tail.splits + split;
      const value = limit === Infinity ? Math.max(gap, tail.value) :
        tail.value + cost;
      const found = best[i];
      if (!found || splits < found.splits || (splits === found.splits && value < found.value)) {
        best[i] = { splits, value };
      }
    }
  }
  return best[0];
}

export function checkChoice(points, targetFor, measure, em, chosen) {
  const actual = chosen?.map(({ start, end, measured }) =>
    evaluate(targetFor(start), measured, start, end, start === points[0], end === points.at(-1), em));
  const splits = chosen?.filter(line => line.end.type === 'emergency').length;
  const rows = points.map(() => []);
  let count = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const start = points[i];
    const target = targetFor(start);
    // Include starts and ends omitted by reachability or width pruning.
    measure.warm?.(start, points.slice(i + 1), target);
    for (let end = i + 1; end < points.length; end++) {
      const point = points[end];
      const last = end === points.length - 1;
      if (!last && start.nextVisibleStart >= point.visibleEnd) continue;
      const { gap, cost } = evaluate(target, measure(start, point), start, point, i === 0, last, em);
      count++;
      if (Number.isFinite(gap)) rows[i].push({ end, gap, cost, split: Number(point.type === 'emergency') });
    }
  }
  // Check whole words against all measured continuations, independently
  // of the planner's width pruning and forward reachability.
  const suffix = Array(points.length).fill(Infinity);
  suffix[points.length - 1] = 0;
  for (let i = points.length - 2; i >= 0; i--) {
    for (const edge of rows[i]) suffix[i] = Math.min(suffix[i], edge.split + suffix[edge.end]);
    const usable = rows[i].filter(edge => edge.split + suffix[edge.end] === suffix[i]);
    rows[i] = usable.filter(({ end, gap }) => {
      const point = points[end];
      if (!gap || point.type !== 'auto' || !usable.some(other => points[other.end].visibleEnd >= point.wordEnd)) return true;
      if (chosen?.some(line => line.start === points[i] && line.end === point)) throw Error('短行拆开了可容纳的完整单词');
      return false;
    });
  }
  const best = minimum(rows);
  if (!chosen && !best) return count;
  if (!chosen || !best) throw Error('枚举与实际搜索的可行性不一致');
  if (splits !== best.splits) throw Error('应急断点数不符，至少需要 ' + best.splits + ' 处，选了 ' + splits);
  const worst = Math.max(...actual.map(row => row.gap));
  if (worst > best.value + 1e-7) throw Error('最大缺口能从 ' + worst + 'px 降到 ' + best.value + 'px');
  const total = actual.reduce((sum, row) => sum + row.cost, 0);
  const expected = minimum(rows, best.value);
  if (Math.abs(total - expected.value) > 1e-6) {
    throw Error('整段代价应为 ' + expected.value + '，实为 ' + total);
  }
  return count;
}
