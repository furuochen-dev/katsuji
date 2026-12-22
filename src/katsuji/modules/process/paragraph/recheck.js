import { buildBlockLayout, liveLineEdge } from '../../measure/line-width.js';
import {
  collectGapsBetween, getItemRect, itemIndexAtSignificantChar, lineItemBounds,
} from '../../measure/paragraph-items.js';
import { isPunctuationChar, isSpaceOnEdgeEnd } from '../../text/punctuation-rules.js';
import { gapShareWeight, isLayoutWhitespace } from '../typeset-rules.js';
import { blockInlineEnd, inlineEnd, inlineStart, insertSoftBreak } from './dom.js';
import { shortfallCost } from './fit.js';

// The first source position after an authored break survives reflow.
export function sectionHead(layout, line) {
  while (line > 0 && !layout.lineStartsAfterBr[line]) line--;
  return layout.headCharCounts[line];
}

// Fixed lines can spend 3/8 + 3/8 + 1/4 em per full punctuation gap.
// Charge the extra space a live line would otherwise hide in a single gap.
function excessSpace(items, range, view, zoom) {
  let excess = 0;
  for (let j = range.startIndex; j <= range.endIndex; j++) {
    if (items[j].type !== 'gap') continue;
    const gap = items[j].el;
    const css = view.getComputedStyle(gap);
    const width = parseFloat(css.paddingInlineStart) + parseFloat(css.marginInlineStart);
    const limit = gapShareWeight(gap) * parseFloat(css.fontSize);
    if (width > limit) excess += (width - limit) * (gap.currentCSSZoom || 1) / zoom;
  }
  return excess;
}

// Give a short line one intact text group from the preceding line, which
// must still have a gap to refill it. A bound closing mark travels with it.
function earlierBoundary(layout, line, last, room, mode) {
  const { items, heads, headCharCounts } = layout;
  const start = heads[line - 1];
  let first = last;
  for (; first > start; first--) {
    const item = items[first];
    if (item.type !== 'char' || item.joinPrevious == null || isLayoutWhitespace(item.ch) || item.combined) return;
    if (isPunctuationChar(item.ch) &&
        !(first === last && item.joinPrevious && isSpaceOnEdgeEnd(item.ch))) return;
    if (!item.joinPrevious) break;
  }
  const before = items[first - 1];
  if (first <= start || before.type !== 'char' || isLayoutWhitespace(before.ch) ||
      isPunctuationChar(before.ch) || items[first].breakBefore) return;
  if (!collectGapsBetween(items, start, first - 1).length) return;
  const width = inlineEnd(getItemRect(items[last]), mode) - inlineStart(getItemRect(items[first]), mode);
  if (!(width > 0 && width <= room + 0.05)) return;
  return { from: headCharCounts[line - 1], at: headCharCounts[line] - (last - first + 1), room };
}

export function tryEarlierBoundary(layout, line, state) {
  if (!state?.earlier?.size) return false;
  const move = state.earlier.get(sectionHead(layout, line));
  if (!move || layout.headCharCounts[line] !== move.from || !(layout.headCharCounts[line + 1] >= move.at)) return false;
  const i = itemIndexAtSignificantChar(layout.items, move.at);
  const item = layout.items[i];
  if (!item || item.breakBefore) return false;
  state.bind(layout.items);
  if (item.joinPrevious !== false) return false;
  insertSoftBreak(state.editor, { node: item.node, offset: item.offset });
  return true;
}

function readEdges(block, sections, bind) {
  const scores = new Map();
  const layout = buildBlockLayout(block);
  if (!layout) return scores;
  const { items, heads, emPx } = layout;
  bind?.(items);
  const view = block.ownerDocument.defaultView;
  const css = view.getComputedStyle(block);
  const zoom = block.currentCSSZoom || 1;
  const rail = blockInlineEnd(block, css);
  let score;
  let previous;
  for (let i = 0; i < heads.length; i++) {
    if (!i || layout.lineStartsAfterBr[i]) {
      const head = layout.headCharCounts[i];
      previous = null;
      score = !sections || sections.has(head) ? { overflow: 0, worst: 0, cost: 0, excess: 0 } : null;
      if (score) scores.set(head, score);
    }
    if (!score) continue;
    const range = lineItemBounds(items, heads, i);
    const edge = liveLineEdge(layout, range, true);
    const prior = previous;
    previous = edge;
    if (!edge) continue;
    const excess = excessSpace(items, range, view, zoom);
    score.excess += excess;
    score.cost += excess;
    const end = (edge.hanging ? inlineStart : inlineEnd)(edge.measure(), css.writingMode);
    const space = (rail - end) / zoom;
    if (Math.abs(space) < 0.05 || (edge.natural && space > 0)) continue;
    score.overflow = Math.max(score.overflow, -space);
    score.worst = Math.max(score.worst, Math.abs(space));
    score.cost += shortfallCost(Math.abs(space), emPx);
    if (bind && prior && !prior.hanging && space * zoom > (score.move?.room || 0)) {
      const move = earlierBoundary(layout, i, prior.last, space * zoom, css.writingMode);
      if (move) score.move = move;
    }
  }
  return scores;
}

function improves(candidate, current) {
  if (!candidate) return false;
  for (const key of ['overflow', 'worst', 'cost']) {
    if (Math.abs(candidate[key] - current[key]) >= 0.05) return candidate[key] < current[key];
  }
  return false;
}

// Compare in the original formatting context. Each authored section can
// keep its own winner without changing another section's breaks.
export function recheckPulls(block, alternatives, bind, render) {
  const { reserve, capacity, retain } = alternatives;
  if (!reserve.size && !capacity.size && !retain.size && !block.querySelector('.ts-gap')) return;
  const initial = readEdges(block, null, bind);
  const scores = new Map(initial);
  const selected = new Map();
  let restore = false;
  for (const [choice, heads] of Object.entries(alternatives)) {
    const trials = new Set([...heads].filter(head => {
      const score = scores.get(head);
      if (!score) return false;
      // An earlier trial can remove an oversized gap while leaving the
      // next line short. Still try the break suggested by the first pass.
      if (choice === 'retain') return Math.max(initial.get(head).excess, score.excess) >= 0.05;
      return score.worst > 0;
    }));
    if (!trials.size) continue;
    const options = new Map(selected);
    for (const head of trials) options.set(head, choice);
    render(options);
    const other = readEdges(block, trials, bind);
    restore = false;
    for (const head of trials) {
      const candidate = other.get(head);
      if (improves(candidate, scores.get(head))) {
        scores.set(head, candidate);
        selected.set(head, choice);
      } else restore = true;
    }
  }
  const earlier = new Map();
  for (const [head, score] of scores) if (score.move) earlier.set(head, score.move);
  if (earlier.size) {
    render(selected, earlier);
    const other = readEdges(block, earlier);
    restore = false;
    for (const head of earlier.keys()) {
      if (improves(other.get(head), scores.get(head))) continue;
      earlier.delete(head);
      restore = true;
    }
  }
  if (restore) render(selected, earlier);
}
