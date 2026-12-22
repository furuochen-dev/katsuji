import { selectHang } from '../typeset-rules.js';
import { alignmentTolerance, capacities, distribute, fitLine } from './fit.js';

function candidateRows(points, targetFor, measure, allowOverflow, em, local) {
  const rows = points.map(() => []);
  const rejected = local ? [] : null;
  // An unvisited row has no entry. For a visited row, retain only
  // endpoints that still need a whole-line probe and their lower bounds.
  const remaining = Array(points.length);
  function endpoints(i, start, target, take) {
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
    const ends = points.slice(i + 1, limit);
    const overflows = !local && !allowOverflow && measure.overflows?.(start, ends, target);
    const deferred = take && measure.deferLines?.(start,
      overflows?.size ? ends.filter(end => !overflows.has(end)) : ends, target);
    const now = [], later = new Map();
    for (let j = i + 1; j < limit; j++) {
      const end = points[j];
      if (overflows && overflows.has(end)) continue;
      if (take) {
        const { gap = 0, cost = 0 } = deferred?.get(end) ?? {};
        const bound = { gap, cost: j === points.length - 1 ? cost : breakCost(start, end, cost) };
        if (!take(bound, j)) {
          later.set(j, bound);
          continue;
        }
      }
      now.push(j);
    }
    remaining[i] = later;
    return now;
  }

  function expand(i, take) {
    const rest = remaining[i];
    if (rest && !rest.size) return rows[i];
    const start = points[i];
    const target = targetFor(start);
    const indices = rest ? [] : endpoints(i, start, target, take);
    if (rest) {
      for (const [j, bound] of rest) {
        if (take && !take(bound, j)) continue;
        indices.push(j);
        rest.delete(j);
      }
    }
    if (measure.warm && indices.length) measure.warm(start, indices.map(j => points[j]), target);
    for (const j of indices) {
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
    }
    if (rest && indices.length) rows[i].sort((a, b) => a.j - b.j);
    return rows[i];
  }
  return { rows, rejected, expand, remaining };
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

// All aligned paths outrank those with a gap. Search their prefixes by
// (number of lines using Han spacing, cost). An unopened batch is itself
// a queue entry ordered by the cheapest possible aligned edge in it.
const costTolerance = 1e-9;
// Only the lower bound orders the queue. This interval groups nearby
// costs in a single browser read and has no effect on the objective.
const batchCost = 1 / 4;

function findAlignedPath({ rows, expand, remaining }) {
  const count = rows.length;
  const last = count - 1;
  const cost = new Float64Array(count).fill(Infinity);
  const han = new Float64Array(count).fill(Infinity);
  cost[0] = han[0] = 0;
  const open = new Map([[0, { i: 0, lines: 0, price: 0 }]]);
  // Each relaxation in the final pass can prefer a near-tie. Bound the
  // accumulated drift by one tolerance per possible edge.
  const margin = count * count * costTolerance;
  function dominated(j, n, c) {
    return n > han[j] || (n === han[j] && c > cost[j] + margin);
  }
  while (open.size) {
    let next;
    for (const entry of open.values()) {
      if (!next || entry.lines < next.lines ||
          (entry.lines === next.lines && entry.price < next.price)) next = entry;
    }
    const { i, lines, price, limit = batchCost } = next;
    if (dominated(last, lines, price)) break;
    open.delete(i);
    // Every route to j has the same possible continuations. Keep ties
    // for the source-order pass, including its accumulated tolerance.
    const take = (bound, j) => han[i] + Number(bound.gap > 0) === lines &&
      bound.cost <= limit && !dominated(j, lines, cost[i] + bound.cost);
    for (const { j, gap, line } of expand(i, take)) {
      if (gap) continue;
      const n = han[i] + Number(line.fit.hanAdjustment > 0);
      const c = cost[i] + lineCost(line);
      if (n > han[j] || (n === han[j] && c >= cost[j])) continue;
      han[j] = n;
      cost[j] = c;
      if (j !== last) open.set(j, { i: j, lines: n, price: c });
    }
    let min = Infinity, extra = Infinity;
    for (const [j, bound] of remaining[i]) {
      const n = Number(bound.gap > 0);
      if (dominated(j, han[i] + n, cost[i] + bound.cost)) continue;
      if (n < extra || (n === extra && bound.cost < min)) {
        extra = n;
        min = bound.cost;
      }
    }
    if (Number.isFinite(min)) {
      open.set(i, { i, lines: han[i] + extra, price: cost[i] + min, limit: min + batchCost });
    }
  }
  return Number.isFinite(cost[last]);
}

// Only a path whose every edge fits the current gap limit can win once
// one such path reaches the end. A short automatic split is the exception:
// a wider-gap continuation may keep the whole word viable and veto it.
// In that case restore full reachability before applying preferWholeWords.
function minimax({ rows, expand, remaining }, limit, local) {
  const last = rows.length - 1;
  for (;;) {
    const reachable = new Uint8Array(rows.length);
    reachable[0] = 1;
    let next = Infinity;
    let checkWords = false;
    const take = Number.isFinite(limit) ? bound => bound.gap <= limit || Number.isFinite(bound.cost) : null;
    for (let i = 0; i < last; i++) {
      if (!reachable[i]) continue;
      for (const { j, gap, line } of expand(i, take)) {
        if (gap > limit) {
          next = Math.min(next, gap);
          continue;
        }
        reachable[j] = 1;
        if (line.end.type === 'auto' && line.fit.residual > alignmentTolerance) checkWords = true;
      }
      for (const bound of remaining[i].values()) next = Math.min(next, bound.gap);
    }
    if (!take || (!checkWords && (reachable[last] || !Number.isFinite(next)))) return pruneRows(rows, local);
    limit = checkWords ? Infinity : Math.max(next, 2 * limit);
  }
}

export function planLines(points, targetFor, measure, { allowOverflow = false, em = 16, strategyDecider } = {}) {
  const graph = candidateRows(points, targetFor, measure, allowOverflow, em, !!strategyDecider);
  const { rows, rejected } = graph;
  const ordinary = !strategyDecider && !allowOverflow && points.length > 1 && !points.some(p => p.type === 'emergency');
  const aligned = ordinary && findAlignedPath(graph);
  const limit = ordinary && measure.deferLines ? em : Infinity;
  const worst = aligned ? 0 : minimax(graph, limit, !!strategyDecider);
  if (!Number.isFinite(worst)) return null;
  const lines = strategyDecider ? localLines(rows, rejected, em, strategyDecider) : optimalLines(rows, worst);
  if (!lines) return null;
  for (const line of lines) line.fit = distribute(line.measured.gaps, line.fit);
  return lines;
}

// The start is the preceding break. All information needed to charge for
// consecutive splits and an isolated ending belongs to this edge.
function breakCost(start, end, cost) {
  return cost + 1 / 8 + (end.type === 'auto' ? 1 + Number(start.type === 'auto') : 0);
}

export function lineCost({ start, end, first, measured, fit, target }) {
  if (end.type !== 'end' && end.type !== 'hard') {
    return breakCost(start, end, fit.cost);
  }
  if (first || end.type === 'hard') return fit.cost;
  const fragment = start.type === 'auto' && start.wordEnd != null && start.wordEnd === end.contentEnd;
  const single = end.endsWithSquare && end.contentEnd === start.nextVisibleStart + 1;
  const shortage = Math.max(0, 1 - 3 * measured.width / target);
  return fit.cost + Number(fragment || !!single) + shortage ** 2;
}

function better(a, b) {
  if (!b) return true;
  if (a.hanLines !== b.hanLines) return a.hanLines < b.hanLines;
  if (Math.abs(a.cost - b.cost) > costTolerance) return a.cost < b.cost;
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
