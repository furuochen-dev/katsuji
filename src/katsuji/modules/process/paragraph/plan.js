import { selectHang } from '../typeset-rules.js';
import { alignmentTolerance, capacities, distribute, fitLine } from './fit.js';

function candidateRows(points, targetFor, measure, allowOverflow, em, local) {
  const rows = points.map(() => []);
  const reachable = new Uint8Array(points.length);
  const rejected = local ? [] : null;
  reachable[0] = 1;
  for (let i = 0; i < points.length - 1; i++) {
    if (!reachable[i]) continue;
    const start = points[i];
    const target = targetFor(start);
    let limit = points.length;
    if (measure.lowerBound) {
      let lo = i + 1;
      let hi = limit;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (measure.lowerBound(start, points[mid]) > target + alignmentTolerance) hi = mid;
        else lo = mid + 1;
      }
      // A local decider also needs the actual overrun of the next group.
      limit = local ? Math.min(points.length, lo + 1) : allowOverflow ? Math.max(i + 2, lo) : lo;
    }
    if (measure.warm) measure.warm(start, points.slice(i + 1, limit), target);
    for (let j = i + 1; j < limit; j++) {
      const end = points[j];
      const terminal = j === points.length - 1;
      if (!terminal && end.visibleEnd != null && start.nextVisibleStart >= end.visibleEnd) continue;
      let measured = measure(start, end);
      let available = capacities(measured.gaps, em);
      const canOverflow = allowOverflow && j === i + 1;
      if (measured.verticalReserve && measured.width - available.shrink > target + alignmentTolerance) {
        measured = { ...measured, gaps: measured.gaps.concat(measured.verticalReserve), usesVerticalReserve: true };
        available = capacities(measured.gaps, em);
      }
      // A pulled stop ends the section, but the line it came back to
      // must still be fitted and compared against the text edge.
      const naturalTail = terminal && !measured.pulledStop;
      const fit = fitLine(target, measured.width, available, naturalTail, canOverflow, em);
      if (!fit) {
        if (local && !rejected[i]) rejected[i] = measured;
        continue;
      }
      const fits = [fit];
      if (!naturalTail && fit.residual > alignmentTolerance && available.hanWeight > 0) {
        fits.push(fitLine(target, measured.width, available, naturalTail, canOverflow, em, true));
      }
      for (const option of fits) {
        const gap = option.gap;
        const emergency = Number(end.type === 'emergency');
        rows[i].push({ j, terminal, gap, emergency, line: { start, end, target, measured, first: i === 0, fit: option } });
      }
      reachable[j] = 1;
    }
  }
  return { rows, rejected };
}

// Work backwards so each candidate already has a complete continuation.
// Keep every path with the minimum number of emergency splits. A locally
// larger gap can still win when an earlier line sets the paragraph maximum.
function pruneRows(rows, local) {
  const splits = rows.map(() => Infinity);
  const worst = rows.map(() => Infinity);
  const last = rows.length - 1;
  splits[last] = worst[last] = 0;
  for (let i = last - 1; i >= 0; i--) {
    for (const { j, emergency } of rows[i]) {
      splits[i] = Math.min(splits[i], emergency + splits[j]);
    }
    if (!Number.isFinite(splits[i])) {
      rows[i] = [];
      continue;
    }
    const viable = rows[i].filter(({ j, emergency }) => emergency + splits[j] === splits[i]);
    rows[i] = local ? viable : preferWholeWords(viable);
    for (const { j, gap } of rows[i]) {
      worst[i] = Math.min(worst[i], Math.max(gap, worst[j]));
    }
  }
  return worst[0];
}

function preferWholeWords(edges) {
  // Endpoints are in source order. An overflow is not a whole-word alternative.
  if (!edges.some(({ line }) => line.end.type === 'auto' && line.fit.residual > alignmentTolerance)) return edges;
  const last = edges.findLast(({ line }) => line.fit.residual >= -alignmentTolerance);
  const through = last?.line.end.visibleEnd;
  return edges.filter(({ line: { end, fit } }) =>
    !(end.type === 'auto' && fit.residual > alignmentTolerance && end.wordEnd <= through));
}

// After eliminating dead ends, only ask about the line we will actually
// place. The natural end is the last fitting group, the pull adds the next
// group if its compression fits. An impossible pull can never force overflow.
function localLines(rows, rejected, em, decider) {
  const lines = [];
  for (let i = 0; i < rows.length - 1;) {
    const byEnd = new Map();
    for (const edge of rows[i]) {
      const previous = byEnd.get(edge.j);
      if (!previous || edge.gap < previous.gap) byEnd.set(edge.j, edge);
    }
    const choices = [...byEnd.values()];
    if (!choices.length) return null;
    const push = choices.findLast(({ line }) => line.measured.width <= line.target + alignmentTolerance);
    const pull = choices.find(({ j }) => !push || j > push.j);
    let chosen = push || pull;
    if (push && !push.terminal) {
      const { measured, target } = push.line;
      const next = pull?.line.measured ?? rejected[i];
      const amounts = {
        pullAmountEm: next ? Math.max(0, next.width - target) / em : 0,
        pushAmountEm: Math.max(0, target - measured.width) / em,
      };
      const pullGaps = pull ? next.gaps.filter(gap => gap.shrink > 0) : [];
      const pushGaps = measured.gaps.filter(gap => gap.stretch > 0);
      const weight = gaps => gaps.reduce((total, gap) => total + (gap.weight ?? 1), 0);
      const decision = selectHang(decider, amounts, pullGaps.length, pushGaps.length, weight(pullGaps), weight(pushGaps));
      if (decision === 'pull' && pull) chosen = pull;
      if (decision === 'none') {
        chosen.line.fit = fitLine(target, measured.width, capacities(measured.gaps, em), true, true, em);
        chosen.line.natural = true;
      }
      chosen.line.usedPushFallback = chosen === push && decision !== 'none';
    }
    lines.push(chosen.line);
    i = chosen.j;
  }
  return lines;
}

export function planLines(points, targetFor, measure, { allowOverflow = false, em = 16, strategyDecider } = {}) {
  const { rows, rejected } = candidateRows(points, targetFor, measure, allowOverflow, em, !!strategyDecider);
  const worst = pruneRows(rows, !!strategyDecider);
  if (!Number.isFinite(worst)) return null;
  const lines = strategyDecider ? localLines(rows, rejected, em, strategyDecider) : optimalLines(rows, worst);
  if (!lines) return null;
  for (const line of lines) line.fit = distribute(line.measured.gaps, line.fit);
  return lines;
}

// The start is the preceding break. All information needed to charge for
// consecutive splits and an isolated ending belongs to this edge.
export function lineCost({ start, end, first, measured, fit, target }) {
  const split = start.type === 'auto';
  if (end.type !== 'end' && end.type !== 'hard') {
    return fit.cost + 1 / 8 + (end.type === 'auto' ? 1 + Number(split) : 0);
  }
  if (first || end.type === 'hard') return fit.cost;
  const fragment = split && start.wordEnd != null && start.wordEnd === end.contentEnd;
  const single = end.endsWithSquare && end.contentEnd === start.nextVisibleStart + 1;
  const shortage = Math.max(0, 1 - 3 * measured.width / target);
  return fit.cost + Number(fragment || !!single) + shortage ** 2;
}

function better(a, b) {
  if (!b) return true;
  if (a.hanLines !== b.hanLines) return a.hanLines < b.hanLines;
  if (Math.abs(a.cost - b.cost) > 1e-9) return a.cost < b.cost;
  return a.automatic < b.automatic;
}

// Only the paragraph-wide bottleneck constrains the second pass. An
// earlier unavoidable gap can leave more freedom to a later line.
function optimalLines(rows, worst) {
  const best = Array(rows.length);
  best[0] = { hanLines: 0, cost: 0, automatic: 0 };
  for (let i = 0; i < rows.length - 1; i++) {
    const previous = best[i];
    if (!previous) continue;
    for (const { j, gap, line } of rows[i]) {
      if (gap > worst) continue;
      const candidate = {
        hanLines: previous.hanLines + Number(line.fit.hanAdjustment > 0),
        cost: previous.cost + lineCost(line),
        automatic: previous.automatic + Number(line.end.type === 'auto'),
        previous, line,
      };
      if (better(candidate, best[j])) best[j] = candidate;
    }
  }
  const lines = [];
  for (let state = best.at(-1); state.line; state = state.previous) lines.push(state.line);
  return lines.reverse();
}
