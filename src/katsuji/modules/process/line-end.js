/** 第 5 步：行尾禁则（5.1）或撑行（5.2） */
import {
  lineItemBounds,
  findLineFirstCharIndices,
  getItemRect,
  lastSignificantCharIndexOnLine,
  collectLineEndHangGaps,
  isHardLineEnd,
  gapElAdjacentBeforeChar,
  gapElAdjacentAfterChar,
} from '../measure/paragraph-items.js';
import {
  wrapLineEndPunct,
  charItemIsHalfPunctWrapped,
  charItemHalfPunctSpan,
  protrudeHalfPunctEnd,
  wrapHalfSpan,
  unwrapHalfSpan,
} from '../core/punct-wrap.js';
import {
  collectJukugoMergeRuns, mergeJukugoRubies, resolveJukugoName, rubyPairs, unmergeOne, willMergeJukugoOnLine,
} from '../core/jukugo.js';
import { applyMarginToGaps, decideHangOnGaps, punctHit } from './postprocess/edge-shared.js';
import { applyComboPairsOnPullRun, planComboPair } from './preprocess/combo.js';
import { joinsGroup, planLineEndCandidates } from './break-groups.js';
import { isSpaceOnEdgeStart } from '../text/punctuation-rules.js';
import {
  buildBlockLayout,
  measureLineVisualMetricsPx,
  measureProjectedLineWidthPx,
  getBlockEmPx,
  blockLineMaxEm,
  charItemRubyEl,
  liveLineEdge,
} from '../measure/line-width.js';
import { addGapPaddingEm } from '../measure/gap-padding-margin.js';
import { sectionHead } from './paragraph/recheck.js';
import {
  isCannotLineStart,
  isLayoutWhitespace,
  bracketOuterSide,
  resolveHangingPunctuation,
  endAction,
  isHangable,
  shouldWrapMovedLastHalf,
  shouldLockLineEndAfterGap,
  shouldLockLineEndBeforeGap,
  restoreLineCharsIfComboSplit,
  lineLostIntendedRun,
  lineMaxEm,
  pullLimitEm,
  HANG_STRATEGY_TIE_EPS,
  GAP_SHARE_MIN_EM,
  gapsShareWeightSum,
  gapShareWeight,
} from './typeset-rules.js';
import { clearGapEdge, rectInline, resetGapEdge } from '../core/flow.js';
import { blockInlineEnd, blockInset, createEditor, inlineStart, inlineEnd, insertSoftBreak, layoutScale } from './paragraph/dom.js';

function significantCharIndices(items, start, endExcl) {
  var out = [];
  for (var i = start; i < endExcl && i < items.length; i++) {
    if (items[i].type !== 'char') continue;
    if (isLayoutWhitespace(items[i].ch)) continue;
    out.push(i);
  }
  return out;
}

function charsOf(items, idxs) {
  var out = [];
  for (var i = 0; i < idxs.length; i++) out.push(items[idxs[i]].ch);
  return out;
}

export function snapshotLinePair(layout, L) {
  if (!layout || L < 0 || L + 1 >= layout.heads.length) return null;
  var items = layout.items;
  var thisStart = layout.heads[L];
  var nextStart = layout.heads[L + 1];
  var nextEnd = L + 2 < layout.heads.length ? layout.heads[L + 2] : items.length;
  return {
    thisChars: charsOf(items, significantCharIndices(items, thisStart, nextStart)),
    nextChars: charsOf(items, significantCharIndices(items, nextStart, nextEnd)),
  };
}

function findCharRunIndices(items, start, endExcl, run) {
  if (!run || !run.length) return [];
  var idxs = significantCharIndices(items, start, endExcl);
  for (var at = 0; at + run.length <= idxs.length; at++) {
    if (run.every((ch, i) => ch === items[idxs[at + i]].ch)) return idxs.slice(at, at + run.length);
  }
  return [];
}

function lockEdgeGap(el) {
  if (!el) return null;
  clearGapEdge(el);
  el.setAttribute('data-ts-line-end-gap', '1');
  return el;
}

function isLockedGap(el) {
  return !!(el && el.getAttribute && el.getAttribute('data-ts-line-end-gap') === '1');
}

function lockLineEndPunctGaps(items, charIdx, hangRight, hung) {
  if (charIdx == null || charIdx < 0 || !items[charIdx] || items[charIdx].type !== 'char') return;
  var ch = items[charIdx].ch;
  if (shouldLockLineEndAfterGap(ch, hangRight)) {
    lockEdgeGap(gapElAdjacentAfterChar(items, charIdx));
  }
  if (hung || shouldLockLineEndBeforeGap(ch, hangRight)) {
    lockEdgeGap(gapElAdjacentBeforeChar(items, charIdx));
  }
}

// If the browser still split a group, move its last possible boundary
// backwards. Keep a real character on this line and preserve authored breaks.
export function keepGroupTogether(layout, L, hang, paragraph) {
  const { heads, items } = layout;
  const next = heads[L + 1];
  if (next == null || isHardLineEnd(layout, L)) return;
  if (!paragraph?.editor || paragraph.naturalHeads?.has(layout.headCharCounts[L])) return;
  const last = lastSignificantCharIndexOnLine(items, heads[L], next);
  if (last < 0 || (!isCannotLineStart(items[next].ch) && !isSpaceOnEdgeStart(items[last].ch))) return;
  paragraph.bind?.(items);
  const before = significantCharIndices(items, heads[L], next);
  const after = significantCharIndices(items, next, heads[L + 2] ?? items.length);
  const { push, stayEnd, branch } = planLineEndCandidates(layout, before, after, hang);
  if (stayEnd < heads[L] || !push.length) return;
  const first = items[push[0]];
  const box = first.combined || first.node.parentElement.closest(
    'ruby,[data-ts-none-run],[data-ts-line-start-nowrap],.ts-half-punct,.ts-line-end-half');
  if (box?.contains(items[stayEnd].node)) return;
  const editor = paragraph.editor;
  const at = box ? { node: box, side: 'before' } : { node: first.node, offset: first.offset };
  insertSoftBreak(editor, at);
  return punctHit('line-end', L, [], { branch, usedPushFallback: true });
}

// A gap belongs to the glyph that supplied its whitespace. In 「『 both
// openers can already be half-width while the first gap is still useful
// for expansion. In ）（ the surviving gap belongs to the full-width （.
function lineGaps(items, range, last, removedGaps, halfBoxes) {
  const { interiorGaps, trailingGaps } = collectLineEndHangGaps(items, range, last, removedGaps);
  function compressible() {
    if (!interiorGaps.length) return interiorGaps;
    const available = new Set(interiorGaps);
    for (let i = range.startIndex; i < last; i++) {
      const { el, type } = items[i];
      if (type !== 'gap' || !available.has(el)) continue;
      const owner = i + (el.hasAttribute('data-ts-open-gap') ? 1 : -1);
      if (halfBoxes?.has(owner) || charItemIsHalfPunctWrapped(items[owner])) available.delete(el);
    }
    return [...available];
  }
  return { interiorGaps, trailingGaps, compressible };
}

// Measure and distribute against the same proposed line. A surviving
// seam becomes an interior gap only in a candidate that crosses it.
function projectLine(layout, start, end, pull, previousEnd, hangRight) {
  if (end < start) return { widthEm: () => 0, gaps: [] };
  var items = layout.items;
  var halfBoxes = new Map();
  var removedGaps = new Set();
  var item = items[end];
  var action = endAction(item.ch, hangRight);
  if (action && !charItemRubyEl(item)) {
    halfBoxes.set(end, action.hang ? 0 : 0.5 * getBlockEmPx(item.node.parentElement));
    if (action.lockBefore) removedGaps.add(gapElAdjacentBeforeChar(items, end));
  }

  var left = previousEnd;
  for (var right of pull) {
    var combo = planComboPair(items, left, right);
    if (combo && !halfBoxes.has(combo.targetIndex)) {
      halfBoxes.set(combo.targetIndex, 0.5 * getBlockEmPx(items[combo.targetIndex].node.parentElement));
      for (var gap of combo.gaps) removedGaps.add(gap);
    }
    left = right;
  }
  const gaps = lineGaps(items, { startIndex: start, endIndex: end }, end, removedGaps, halfBoxes);
  return {
    changesBoxes: halfBoxes.size > 0,
    widthEm: (joinText = false) =>
      measureProjectedLineWidthPx(layout, start, end, halfBoxes, removedGaps, joinText) / layout.emPx,
    gaps: pull.length ? gaps.compressible() : gaps.interiorGaps,
  };
}

function canAdjustEdge(css) {
  return css.direction === 'ltr' && css.transform === 'none' &&
    /^(start|left|-webkit-left|justify)$/.test(css.textAlign);
}

function lineRubies(items, start, end) {
  const rubies = new Set();
  for (let i = start; i < end; i++) {
    const ruby = charItemRubyEl(items[i]);
    if (ruby) rubies.add(ruby);
  }
  return rubies;
}

function breakCheck({ block, flow, items, heads }, refresh) {
  const axis = flow.vertical ? 'width' : 'height';
  const size = block.getBoundingClientRect()[axis];
  return () => {
    refresh?.();
    if (Math.abs(block.getBoundingClientRect()[axis] - size) >= 1) return false;
    const current = findLineFirstCharIndices(items, flow.vertical);
    return current.length === heads.length && current.every((head, i) => head === heads[i]);
  };
}

function tryWithoutRubyOverhang(block, rubies, editor, sameBreaks, verify) {
  const probe = createEditor(block);
  let fits = false;
  try {
    for (const ruby of rubies) probe.style(ruby, 'ruby-overhang', 'none');
    fits = sameBreaks() && verify();
    return fits;
  } finally {
    if (fits) editor.undo(probe.reset);
    else {
      probe.reset();
      sameBreaks();
    }
  }
}

// A zero-advance stop can fit after the individual rubies, yet the newly
// shaped base alone can exceed the rail. Only original ruby boundaries
// are candidates. Keep the suffix available to the next line's own pass.
export function mergeJukugoOnLine(layout, L, hang, editor) {
  const runs = collectJukugoMergeRuns(layout, L, hang, charItemRubyEl);
  if (!runs.length) return false;
  const name = resolveJukugoName(hang);
  const { block } = layout;
  const view = block.ownerDocument.defaultView;
  const css = view.getComputedStyle(block);
  const check = editor && css.direction === 'ltr' && css.transform === 'none';
  const rail = check && blockInlineEnd(block, css);
  const start = check && !canAdjustEdge(css)
    ? inlineStart(block.getBoundingClientRect(), css.writingMode) + blockInset(block, css, 'Start') * (block.currentCSSZoom || 1)
    : -Infinity;
  const inside = rect => inlineEnd(rect, css.writingMode) - rail < 0.05 &&
    start - inlineStart(rect, css.writingMode) < 0.05;
  const fits = ruby => {
    const rects = ruby.getClientRects();
    if (rects.length !== 1) return false;
    // A whole ruby can wrap intact. Its new line has the same inline
    // limits, so check the actual row before accepting the rectangle.
    const live = buildBlockLayout(block);
    if (live?.heads[L] == null) return false;
    const rubies = lineRubies(live.items, live.heads[L], live.heads[L + 1] ?? live.items.length);
    if (!rubies.has(ruby)) return false;
    if (inside(rects[0])) return true;
    // Another reading on this line can displace a perfectly fitting base.
    if (!canAdjustEdge(css)) return false;
    return tryWithoutRubyOverhang(block, rubies, editor, breakCheck(live), () => {
      const current = ruby.getClientRects();
      return current.length === 1 && inside(current[0]);
    });
  };
  for (const run of runs) {
    let marker, bases;
    for (let end = run.length; end > 0; end--) {
      if (end < run.length) {
        if (joinsGroup(bases[end - 1].at(-1), bases[end][0])) continue;
        if (marker) run[end].before(marker);
        else marker = insertSoftBreak(editor, { node: run[end], side: 'before' });
      }
      const prefix = run.slice(0, end);
      const merged = mergeJukugoRubies(prefix, name);
      if (!check || end === 1 || !merged || fits(merged)) break;
      unmergeOne(merged);
      // Keeping the base elements can preserve fractional advances that
      // the browser rounds differently in a single shaped text run.
      const retained = mergeJukugoRubies(prefix, name, true);
      if (view.getComputedStyle(run[0]).display === 'inline' && fits(retained)) break;
      unmergeOne(retained);
      bases ??= run.map(ruby => [...rubyPairs(ruby).map(pair => pair.base).join('')]);
    }
    if (marker) break;
  }
  return true;
}

// Each of the two text fragments at the old break can round by a pixel.
const FRAGMENT_ERROR_PX = 2;

function weightedGapPx(block, gaps) {
  const view = block.ownerDocument.defaultView;
  return gaps.reduce((sum, gap) => sum + gapShareWeight(gap) *
    parseFloat(view.getComputedStyle(gap).fontSize) * (gap.currentCSSZoom || 1), 0);
}

// The provisional wrap allowance is not part of the punctuation gap.
// At its limit, compare both candidates against the actual remaining space.
function checkedPull(layout, range, { lineEm, cost, weight, joinedCost, gaps, changesBoxes, choice, alternatives, head }) {
  if (!(cost > 0) || !Number.isFinite(cost)) return;
  const capacity = pullLimitEm(weight);
  const limit = lineMaxEm(layout.maxEm, layout.indentEm, range.lineIndex, layout.hangPadEm, lineEm);
  if (cost + lineEm - limit <= Math.min(0.5 * weight, capacity)) return;
  if (weight > 0 && choice === 'reserve') return;
  const { block } = layout;
  const css = block.ownerDocument.defaultView.getComputedStyle(block);
  if (!canAdjustEdge(css)) return;
  const edge = liveLineEdge(layout, range);
  if (!edge) return;
  const end = (edge.hanging ? inlineStart : inlineEnd)(edge.measure(), css.writingMode);
  const rail = blockInlineEnd(block, css);
  const zoom = block.currentCSSZoom || 1;
  let slack = (rail - end) / zoom / layout.emPx;
  if (weight > 0) {
    // The browser can reserve the full reading for wrapping yet paint
    // the following text underneath it. That space cannot be spent twice.
    const start = inlineStart(block.getBoundingClientRect(), css.writingMode);
    const width = (rail - start) / zoom - blockInset(block, css, 'Start');
    const indent = range.lineIndex === 0 ? layout.indentEm : 0;
    slack = Math.min(slack, width / layout.emPx - indent - lineEm);
    // Splitting a Range at the old wrap can add a rounded pixel on either side.
    if ((cost - slack - capacity) * layout.emPx * zoom <= FRAGMENT_ERROR_PX) cost = joinedCost();
  }
  if (cost - slack <= capacity + HANG_STRATEGY_TIE_EPS) {
    // Re-measuring a joined text run can change the cost as well as
    // the available width. Recheck both together against the first wrap.
    if (weight > 0) alternatives?.reserve.add(head);
    return { maxEm: lineEm + Math.max(slack, cost - capacity), pullBaseEm: cost };
  }
  // Either fragment of the old break can include up to a rounded pixel.
  // With no compressible gap, try just the new boxes. Keep the trial only
  // if the browser's actual breaks and edges improve the section.
  if (!weight && changesBoxes && (cost - slack) * layout.emPx * zoom <= FRAGMENT_ERROR_PX) {
    if (choice === 'capacity') return { pullBaseEm: cost, margin: { em: '0em', usedPushFallback: false } };
    alternatives?.capacity.add(head);
    return;
  }
  // A whole line can exceed the local pull threshold yet cost much less
  // than half an em per mark. Only try that path if a gap actually remains.
  if (weight <= 1 || (!alternatives && choice !== 'capacity')) return;
  const full = weightedGapPx(block, gaps);
  const share = (cost - slack) * layout.emPx * zoom / full;
  if (!(share > 0 && share <= 0.5 + HANG_STRATEGY_TIE_EPS)) return;
  if (choice === 'capacity') {
    const em = -Math.min(0.5, share + 0.001) + 'em';
    return { pullBaseEm: cost, margin: { em, usedPushFallback: false } };
  }
  alternatives.capacity.add(head);
}

function unlockEdgeGap(el) {
  if (!el || !el.getAttribute || el.getAttribute('data-ts-line-end-gap') !== '1') return;
  el.removeAttribute('data-ts-line-end-gap');
  resetGapEdge(el);
}

function layoutOptsFrom(layout, L, frozenHeadCharCounts) {
  var frozen =
    frozenHeadCharCounts ||
    (layout && layout.headCharCounts ? layout.headCharCounts.slice(0, (L == null ? 0 : L) + 1) : null);
  if (!layout) return { frozenHeadCharCounts: frozen };
  return {
    frozenHeadCharCounts: frozen,
    headLimit: L + 3,
    emPx: layout.emPx,
    maxPx: layout.maxPx,
    indentEm: layout.indentEm,
    hangPadEm: layout.hangPadEm,
    vertical: layout.flow && layout.flow.vertical,
    flow: layout.flow,
  };
}

// A glyph and its inline-block can round in opposite directions. Deduct
// the actual box advance, so the next group cannot reclaim a layout tick.
function hangEndMargin(box, advance, size) {
  const scale = layoutScale(box.ownerDocument);
  const ticks = Math.round((advance - size) * scale);
  const zoom = box.currentCSSZoom || 1;
  const margin = (ticks + (zoom === 1 ? 0 : Math.sign(ticks) * 0.25)) / scale / zoom;
  return margin + 'px';
}

function reserveHangAdvance(box, advance, size) {
  box.style.setProperty('margin-inline-end', hangEndMargin(box, advance, size), 'important');
}

// The browser may rewrap during 5 and 5′. Once the break is known, return
// the provisional allowance to the line, using its actual edge in CSS pixels.
function edgeAdjustment(block, measure, line, hangingBox, nextItem) {
  const css = block.ownerDocument.defaultView.getComputedStyle(block);
  const mode = css.writingMode;
  if (!canAdjustEdge(css)) return;
  const rect = measure();
  if (!rect.width && !rect.height) return;
  const edge = hangingBox ? inlineStart : inlineEnd;
  const space = blockInlineEnd(block, css) - edge(rect, mode);
  // Pulling skips amounts under the minimum share. Splitting a text run
  // around a mark can still move its end across a layout grid boundary.
  // Recover only that small overshoot, using unlocked punctuation gaps.
  const shrink = space < 0;
  if (shrink && -space >= GAP_SHARE_MIN_EM * parseFloat(css.fontSize) * (block.currentCSSZoom || 1)) return;
  const scale = layoutScale(block.ownerDocument);
  const ticks = Math.round(Math.abs(space) * scale);
  if (!ticks) return;
  let { interiorGaps: gaps, trailingGaps } = line;
  if (shrink) {
    const available = line.compressible();
    gaps = available.filter(gap => {
      const style = block.ownerDocument.defaultView.getComputedStyle(gap);
      const room = parseFloat(style.marginInlineStart) + 0.5 * gapShareWeight(gap) * parseFloat(style.fontSize);
      return room * (gap.currentCSSZoom || 1) * scale >= ticks;
    });
    // The group already fits. Independently rounded half cells can put
    // the painted edge one layout tick past the rail. Correct that single
    // tick once per line, without granting any capacity to the pull.
    if (!available.length && ticks === 1) gaps = line.interiorGaps;
    if (!gaps.length) return;
  }
  const crossEdge = mode === 'horizontal-tb' ? 'top' : mode.endsWith('-rl') ? 'right' : 'left';
  const origin = block.getBoundingClientRect()[crossEdge];
  const initial = rect[crossEdge] - origin;
  const nextCross = nextItem && getItemRect(nextItem)[crossEdge] - origin;
  const weight = gapsShareWeightSum(gaps);
  // A former interior gap can now lie between the final mark and the
  // collapsed source indentation. Return its space to the actual body.
  const trailing = trailingGaps.filter(gap =>
    parseFloat(gap.style.paddingInlineStart) > 0 || parseFloat(gap.style.marginInlineStart) > 0
  ).map(gap => [gap, gap.style.paddingInlineStart, gap.style.marginInlineStart]);
  let sum = 0;
  const shares = gaps.map(gap => {
    sum += gapShareWeight(gap);
    const box = gap.getBoundingClientRect();
    return { gap, original: gap.style.paddingInlineStart, margin: gap.style.marginInlineStart,
      base: Math.round((mode === 'horizontal-tb' ? box.width : box.height) * scale),
      zoom: gap.currentCSSZoom || 1, fraction: sum / weight };
  });
  function write(amount) {
    for (const [gap, padding, margin] of trailing) {
      gap.style.setProperty('padding-inline-start', amount ? '0px' : padding, 'important');
      gap.style.setProperty('margin-inline-start', amount ? '0px' : margin, 'important');
    }
    // Round cumulative amounts so fractions do not accumulate across gaps.
    let previous = 0;
    if (!shares.length) {
      // A rebounding stop still needs to keep the next group on its line.
      // Reserve that space *after* the stop so it stays attached to the body.
      reserveHangAdvance(hangingBox, amount / scale, rectInline(rect, mode !== 'horizontal-tb'));
    }
    for (const { gap, original, margin, base, fraction, zoom } of shares) {
      const next = Math.round(amount * fraction);
      // After undoing zoom, float conversion can fall just below a whole
      // tick. Both truncation and rounding choose k in [k, k + 0.5).
      const ticks = (shrink ? 0 : base) + next - previous;
      const px = zoom === 1 ? ticks / scale : (ticks + 0.25) / scale / zoom;
      if (shrink) {
        gap.style.setProperty('margin-inline-start', next === previous ? margin : 'calc(' + (margin || '0px') + ' - ' + px + 'px)', 'important');
      } else {
        gap.style.setProperty('padding-inline-start', next === previous ? original : px + 'px', 'important');
      }
      previous = next;
    }
  }
  function stayedOnLine() {
    // The block itself can grow towards the left in vertical-rl.
    const start = block.getBoundingClientRect()[crossEdge];
    if (Math.abs(measure()[crossEdge] - start - initial) >= 1) return false;
    if (nextItem && Math.abs(getItemRect(nextItem)[crossEdge] - start - nextCross) >= 1) return false;
    return true;
  }
  return { ticks, write, stayedOnLine };
}

function fitEdge(adjustment, verify) {
  if (!adjustment) return;
  const { ticks, write, stayedOnLine } = adjustment;
  function distribute(amount) {
    write(amount);
    return (!verify || verify()) && stayedOnLine();
  }
  if (distribute(ticks)) return;
  let low = 0;
  let high = ticks;
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2);
    if (distribute(mid)) low = mid;
    else high = mid;
  }
  distribute(low);
}

function softLineAdjustment(layout, L, rubyLines, bracketLines) {
  const { block, items, heads } = layout;
  const range = lineItemBounds(items, heads, L);
  const edge = liveLineEdge(layout, range);
  if (!edge) return;
  const { last, measure, hanging } = edge;
  // Reducing an end mark to half width can pull another character back.
  // A former edge gap is now interior and can take its share again.
  for (let i = range.startIndex; i < last; i++) {
    if (items[i].type !== 'gap' || !isLockedGap(items[i].el)) continue;
    if (i === last - 1 && (hanging || shouldLockLineEndBeforeGap(items[last].ch, 'none'))) continue;
    unlockEdgeGap(items[i].el);
  }
  const line = lineGaps(items, range, last);
  if (bracketLines && !line.interiorGaps.length) bracketLines.push({ range, edge });
  if (!line.interiorGaps.length && !rubyLines) return;
  const adjust = line.interiorGaps.length
    ? () => edgeAdjustment(block, measure, line, hanging, items[heads[L + 1]])
    : null;
  if (rubyLines) {
    const rubies = lineRubies(items, heads[L], last + 1);
    if (rubies.size) rubyLines.push({ rubies, adjust, measure, hanging });
  }
  return adjust?.();
}

// A live column may have used more of the brackets' outer bearings than
// the final break needs. Give them back up to the original width, even
// on a short line. The body and any hanging stop must still touch.
function restoreBracketSpace({ items, heads, block }, { range, edge }, sameBreaks) {
  const { last, hanging, measure } = edge;
  const body = hanging ? lastSignificantCharIndexOnLine(items, range.startIndex, last) : last;
  const boxes = [];
  // The first range may start with an empty gap or source indentation.
  for (let i = heads[range.lineIndex] + 1; i < body; i++) {
    const item = items[i];
    if (item.type !== 'char') continue;
    const side = bracketOuterSide(item.ch);
    if (!side) continue;
    const box = charItemHalfPunctSpan(item);
    if (!box || box.hasAttribute('data-ts-hang-start') || box.hasAttribute('data-ts-hang-end')) continue;
    boxes.push({ box, side });
  }
  if (!boxes.length) return;
  const css = block.ownerDocument.defaultView.getComputedStyle(block);
  const mode = css.writingMode;
  if (!mode.startsWith('vertical-') || !canAdjustEdge(css)) return;
  const zoom = block.currentCSSZoom || 1;
  const end = hanging ? inlineStart : inlineEnd;
  const remaining = () => blockInlineEnd(block, css) - end(measure(), mode);
  const room = remaining();
  if (!(room >= 0.05 * zoom)) return;
  const scale = layoutScale(block.ownerDocument);
  let total = 0;
  for (const part of boxes) {
    total += Math.round(part.box.getBoundingClientRect().height * scale);
    part.through = total;
    part.zoom = part.box.currentCSSZoom || 1;
  }
  // Half cells are rounded separately. Use at most the space actually
  // removed, then verify the combined advances on the browser's grid.
  const ticks = Math.min(total, Math.round(room * scale));
  if (!ticks) return;
  const expected = Math.max(0, room - ticks / scale);
  const trial = createEditor(block);
  // Only release the part of the wrap reserve that the restored
  // bearings replace. A short column can still need the rest.
  if (hanging) {
    const size = hanging.getBoundingClientRect().height;
    const margin = parseFloat(block.ownerDocument.defaultView.getComputedStyle(hanging).marginInlineEnd);
    const reserve = size + margin * (hanging.currentCSSZoom || 1);
    const keep = Math.min(expected, reserve - ticks / scale);
    trial.style(hanging, 'margin-inline-end', keep > 0 ? hangEndMargin(hanging, keep, size) : '-0.5em');
  }
  let used = 0;
  for (const { box, side, through, zoom } of boxes) {
    const next = Math.round(ticks * through / total);
    const px = (next - used + (zoom === 1 ? 0 : 0.25)) / scale / zoom;
    trial.style(box, 'margin-inline-' + side, px + 'px');
    used = next;
  }
  if (!sameBreaks() || Math.abs(remaining() - expected) >= 0.05 * zoom) {
    trial.reset();
    sameBreaks();
  }
}

// Ruby overhang can change when its neighbours move, even with identical
// line breaks. Re-read the actual end and use a fresh adjustment. Some
// engines reserve the full reading for wrapping but paint the base elsewhere.
function tryRubyFit({ rubies, adjust, measure, hanging }, block, editor, sameBreaks) {
  const css = block.ownerDocument.defaultView.getComputedStyle(block);
  if (!canAdjustEdge(css)) return;
  const edge = hanging ? inlineStart : inlineEnd;
  const remaining = () => (blockInlineEnd(block, css) - edge(measure(), css.writingMode)) / (block.currentCSSZoom || 1);
  const flush = () => Math.abs(remaining()) < 0.05;
  function refit() {
    // A dense line has no adjustable gap. Only correct an overrun.
    if (!adjust) return remaining() > -0.05;
    if (flush()) return true;
    const fit = adjust();
    if (!fit) return false;
    fit.write(fit.ticks);
    if (sameBreaks() && fit.stayedOnLine() && flush()) return true;
    fit.write(0);
    sameBreaks();
    return false;
  }
  if (refit()) return;
  tryWithoutRubyOverhang(block, rubies, editor, sameBreaks, refit);
}

export function alignSoftLines(block, naturalHeads, editor) {
  // Incremental layout can lose the height of ruby annotations on earlier
  // lines. Invalidate from the start, then measure without the temporary wbr.
  const ruby = block.querySelector('ruby rt');
  function refreshRuby() {
    if (!ruby) return;
    const wbr = block.ownerDocument.createElement('wbr');
    block.prepend(wbr);
    try {
      void block.offsetHeight;
    } finally {
      wbr.remove();
    }
  }
  refreshRuby();
  const layout = buildBlockLayout(block);
  if (!layout || !layout.heads.length) return;
  const { heads, items } = layout;
  const saved = items.filter(item => item.type === 'gap')
    .map(({ el }) => [el, el.style.paddingInlineStart, el.style.marginInlineStart]);
  const bracketLines = layout.flow.vertical && block.querySelector('.ts-half-punct') ? [] : null;
  if (!saved.length && !(ruby && editor) && !bracketLines) return;
  const sameBreaks = breakCheck(layout, refreshRuby);
  function restore() {
    for (const [gap, padding, margin] of saved) {
      gap.style.setProperty('padding-inline-start', padding, 'important');
      gap.style.setProperty('margin-inline-start', margin, 'important');
    }
    refreshRuby();
  }
  const adjustments = [];
  const rubyLines = ruby && editor ? [] : null;
  for (let L = 0; L < heads.length; L++) {
    if (naturalHeads?.has(layout.headCharCounts[L])) continue;
    const adjustment = softLineAdjustment(layout, L, rubyLines, bracketLines);
    if (adjustment) adjustments.push(adjustment);
  }
  if (!adjustments.length && !rubyLines?.length && !bracketLines?.length) return;
  // A trailing space or empty inline box can change the end of the next
  // line while both adjacent characters stay put. Validate all boundaries
  // once, then retry with paragraph-wide checks only if this happened.
  for (const adjustment of adjustments) adjustment.write(adjustment.ticks);
  if (adjustments.length && (!sameBreaks() || !adjustments.every(adjustment => adjustment.stayedOnLine()))) {
    restore();
    for (const adjustment of adjustments) fitEdge(adjustment, sameBreaks);
    if (!sameBreaks()) restore();
  }
  if (rubyLines) {
    for (const line of rubyLines) tryRubyFit(line, block, editor, sameBreaks);
  }
  if (bracketLines) {
    for (const line of bracketLines) restoreBracketSpace(layout, line, sameBreaks);
  }
}

// A shaped punctuation run can be one tick wider than the equivalent
// inline-block. Try the real, unwrapped mark before restoring a short line.
function reclaimRoundingTick(layout, L, last) {
  const { block, items, heads, flow } = layout;
  const gap = gapElAdjacentAfterChar(items, last);
  if (!gap || isLockedGap(gap) || gap.style.marginInlineStart) return false;
  const css = block.ownerDocument.defaultView.getComputedStyle(block);
  if (!canAdjustEdge(css)) return false;
  const scale = layoutScale(block.ownerDocument);
  const zoom = gap.currentCSSZoom || 1;
  let keep = false;
  try {
    gap.style.setProperty('margin-inline-start', -(zoom === 1 ? 1 : 1.25) / scale / zoom + 'px', 'important');
    const trial = findLineFirstCharIndices(items, flow.vertical, null, css.writingMode);
    if (heads.slice(0, L + 1).some((head, i) => head !== trial[i])) return false;
    const next = trial[L + 1] ?? items.length;
    const end = lastSignificantCharIndexOnLine(items, last, next);
    if (end < heads[L + 1] || isSpaceOnEdgeStart(items[end].ch)) return false;
    const following = items[next];
    if (following && !items.slice(end, next).some(item => item.type === 'br') &&
        (following.joinPrevious ?? joinsGroup(items[end].ch, following.ch))) return false;
    const space = blockInlineEnd(block, css) - inlineEnd(getItemRect(items[end]), css.writingMode);
    keep = Math.abs(space) * scale <= 1.01;
    return keep;
  } finally {
    if (!keep) gap.style.removeProperty('margin-inline-start');
  }
}

// 拆盒后若同一标点又成为软行尾，零占宽和原字宽会产生相反的断点。
// 把悬挂释放的实际空间分回本行，阻止下一组再次折回。
function settleReboundedHang(block, node, span, paragraph) {
  var layout = buildBlockLayout(block);
  if (!layout) return;
  for (var L = 0; L + 1 < layout.heads.length; L++) {
    var range = lineItemBounds(layout.items, layout.heads, L);
    var last = lastSignificantCharIndexOnLine(layout.items, range.startIndex, range.endIndex + 1);
    if (last < 0 || layout.items[last].node !== node || isHardLineEnd(layout, L)) continue;
    paragraph?.bind?.(layout.items);
    if (reclaimRoundingTick(layout, L, last)) return;
    lockEdgeGap(gapElAdjacentBeforeChar(layout.items, last));
    lockEdgeGap(gapElAdjacentAfterChar(layout.items, last));
    const line = lineGaps(layout.items, range, last);
    // The full-width mark already produced the intended break. With no
    // adjustable gap, keep its advance behind it. Inserting a zero-width
    // mark first can pull in a ruby and change the baseline being tested.
    const advance = !line.interiorGaps.length && rectInline(getItemRect(layout.items[last]), layout.flow.vertical);
    wrapHalfSpan(span, node);
    if (advance) {
      reserveHangAdvance(span, advance, rectInline(span.getBoundingClientRect(), layout.flow.vertical));
    } else {
      fitEdge(edgeAdjustment(block, () => span.getBoundingClientRect(), line, span));
    }
    // A following ruby can still move onto this line. Keep the break
    // measured with the full stop, then let the final pass fill its gaps.
    const heads = findLineFirstCharIndices(layout.items, layout.flow.vertical);
    const next = heads.find(index => index > last) ?? layout.items.length;
    if (lastSignificantCharIndexOnLine(layout.items, last, next) !== last) {
      if (paragraph?.editor) {
        const marker = insertSoftBreak(paragraph.editor, { node: span, side: 'after' });
        const fixed = findLineFirstCharIndices(layout.items, layout.flow.vertical);
        if (fixed[L] === layout.heads[L] && fixed[L + 1] === layout.heads[L + 1]) return;
        marker.remove();
      }
      unwrapHalfSpan(span);
      unlockEdgeGap(gapElAdjacentBeforeChar(layout.items, last));
      unlockEdgeGap(gapElAdjacentAfterChar(layout.items, last));
    }
    return;
  }
}

/** 拆掉行中的悬挂盒并检查恢复原宽后的断点。 */
export function restoreDisplacedHangs(block, frozenHeadCharCounts, currentLine, paragraph) {
  if (!block) return 0;
  var spans = block.querySelectorAll('[data-ts-hang-end="1"]');
  if (!spans.length) return 0;
  var layout = buildBlockLayout(block, { frozenHeadCharCounts: frozenHeadCharCounts });
  if (!layout) return 0;
  var keep = [];
  for (var L = 0; L < layout.heads.length; L++) {
    var range = lineItemBounds(layout.items, layout.heads, L);
    var lastIdx = lastSignificantCharIndexOnLine(layout.items, range.startIndex, range.endIndex + 1);
    if (lastIdx < 0) continue;
    var span = charItemHalfPunctSpan(layout.items[lastIdx]);
    if (span && span.getAttribute('data-ts-hang-end') === '1' && keep.indexOf(span) < 0) {
      keep.push(span);
      // A hanging box occupies zero width. Anchor it now, before the next
      // opening bracket can reclaim that space and displace the mark.
      if (L === currentLine) fitEdge(softLineAdjustment(layout, L));
    }
  }
  var n = 0;
  for (var s = 0; s < spans.length; s++) {
    if (keep.indexOf(spans[s]) >= 0) continue;
    var prev = spans[s].previousSibling;
    var next = spans[s].nextSibling;
    while (prev && prev.nodeType === 3) prev = prev.previousSibling;
    while (next && next.nodeType === 3) next = next.nextSibling;
    if (prev && prev.classList && prev.classList.contains('ts-gap')) unlockEdgeGap(prev);
    if (next && next.classList && next.classList.contains('ts-gap')) unlockEdgeGap(next);
    var text = unwrapHalfSpan(spans[s]);
    if (text) settleReboundedHang(block, text, spans[s], paragraph);
    n += 1;
  }
  return n;
}

/** 压入后合短于行宽：剩余摊进行内缝，顶到正文右缘（不是沟）。
 * 悬挂时盒占内口 0，也靠这一摊才顶在行边进沟。
 * 抽完下行可能变成段末，仍要摊；段末短行本身不会走到第 5 步。 */
export function fillLineLeftover(layout, L, intendedThisChars) {
  var next = buildBlockLayout(layout.block, layoutOptsFrom(layout, L));
  if (!next || L < 0 || L >= next.heads.length) return { gaps: [], addEm: 0 };
  var range = lineItemBounds(next.items, next.heads, L);
  var lastIdx = lastSignificantCharIndexOnLine(next.items, range.startIndex, range.endIndex + 1);
  var interior = collectLineEndHangGaps(next.items, range, lastIdx).interiorGaps;
  if (!interior.length) return { gaps: [], addEm: 0 };
  var current = charsOf(
    next.items,
    significantCharIndices(next.items, range.startIndex, range.endIndex + 1),
  );
  if (lineLostIntendedRun(current, intendedThisChars)) return { gaps: [], addEm: 0, incomplete: true };
  var metrics = measureLineVisualMetricsPx(next.block, next.items, range.startIndex, range.endIndex);
  var leftover = blockLineMaxEm(next, L) - metrics.lineWidthPx / next.emPx;
  if (!(leftover >= GAP_SHARE_MIN_EM)) return { gaps: [], addEm: 0 };
  var weight = gapsShareWeightSum(interior);
  if (!(weight > 0)) return { gaps: [], addEm: 0 };
  var unitEm = leftover / weight - 0.001;
  if (!(unitEm >= GAP_SHARE_MIN_EM)) return { gaps: [], addEm: 0 };
  for (var g = 0; g < interior.length; g++) {
    addGapPaddingEm(interior[g], unitEm * gapShareWeight(interior[g]), next.emPx);
  }
  return { gaps: interior, addEm: unitEm };
}

// Fragment rounding can also understate a pull. Retry the chosen group
// once within the original limit. A different break is never a success.
function refitPull(layout, L, intended, gaps, original) {
  const spent = -parseFloat(original);
  if (!(spent > 0) || !gaps.length) return;
  const { block, headCharCounts, emPx } = layout;
  const full = weightedGapPx(block, gaps);
  if (!(full > 0)) return;
  const zoom = block.currentCSSZoom || 1;
  const limit = pullLimitEm(gapsShareWeightSum(gaps)) * emPx * zoom;
  const trial = Math.min(limit, spent * full + FRAGMENT_ERROR_PX) / full;
  if (!(trial > spent)) return;
  let keep = false;
  try {
    applyMarginToGaps(gaps, -trial);
    const next = buildBlockLayout(block);
    if (!next || next.headCharCounts[L + 1] !== headCharCounts[L] + intended.length) return;
    for (let i = 0; i <= L; i++) if (next.headCharCounts[i] !== headCharCounts[i]) return;
    const edge = liveLineEdge(next, lineItemBounds(next.items, next.heads, L));
    if (!edge) return;
    const css = block.ownerDocument.defaultView.getComputedStyle(block);
    const end = (edge.hanging ? inlineStart : inlineEnd)(edge.measure(), css.writingMode);
    const space = blockInlineEnd(block, css) - end;
    if (!(space > -0.05 * zoom && space <= FRAGMENT_ERROR_PX + 0.05 * zoom)) return;
    keep = true;
    return -trial + 'em';
  } finally {
    if (!keep) applyMarginToGaps(gaps, original);
  }
}

/** 挤推、合注或整组移行后，按新断点复核实际留在行尾的标点。 */
export function hangRemainingLineEnd(layout, L, hp) {
  if (!layout || L < 0 || L >= layout.heads.length) return null;
  var range = lineItemBounds(layout.items, layout.heads, L);
  var lastIdx = lastSignificantCharIndexOnLine(layout.items, range.startIndex, range.endIndex + 1);
  if (lastIdx < 0) return null;
  var item = layout.items[lastIdx];
  if (!item || item.type !== 'char' || !isHangable(item.ch, hp.hangRight)) return null;
  var span = wrapLineEndPunct(item, hp.hangRight);
  if (!span) return null;
  if (span.getAttribute('data-ts-hang-end') === '1') return null;
  protrudeHalfPunctEnd(span);
  lockLineEndPunctGaps(layout.items, lastIdx, hp.hangRight, true);
  return span;
}

export function applyLineEndOnLine(layout, L, hangOpts, lineCharsHint, paragraph) {
  if (!layout || isHardLineEnd(layout, L)) return false;
  var items = layout.items;
  var heads = layout.heads;
  if (L + 1 >= heads.length) return false;

  var thisStart = heads[L];
  var nextStart = heads[L + 1];
  var nextEnd = L + 2 < heads.length ? heads[L + 2] : items.length;
  var thisIdxs = significantCharIndices(items, thisStart, nextStart);
  var nextIdxs = significantCharIndices(items, nextStart, nextEnd);
  var thisChars = charsOf(items, thisIdxs);
  var nextChars = charsOf(items, nextIdxs);
  var restored =
    lineCharsHint &&
    restoreLineCharsIfComboSplit(
      lineCharsHint.thisChars,
      lineCharsHint.nextChars,
      thisChars,
      nextChars,
    );
  if (restored) {
    thisChars = restored.thisChars;
    nextChars = restored.nextChars;
    var foundThis = findCharRunIndices(items, thisStart, items.length, thisChars);
    if (foundThis.length) {
      thisIdxs = foundThis;
      var afterThis = foundThis[foundThis.length - 1] + 1;
      var foundNext = findCharRunIndices(items, afterThis, items.length, nextChars);
      if (foundNext.length) nextIdxs = foundNext;
    }
  }

  var plan = planLineEndCandidates(layout, thisIdxs, nextIdxs, hangOpts);
  var newEndIdx = plan.stayEnd;
  var hp = resolveHangingPunctuation(hangOpts && hangOpts.hangingPunctuation);
  var range = lineItemBounds(items, heads, L);
  var lastIdx = lastSignificantCharIndexOnLine(items, thisStart, nextStart);
  var lastPull = plan.pull.length ? plan.pull[plan.pull.length - 1] : -1;
  var lineEm = measureLineVisualMetricsPx(layout.block, items, range.startIndex, range.endIndex).lineWidthPx / layout.emPx;
  const pull = projectLine(layout, range.startIndex, lastPull, plan.pull, lastIdx, hp.hangRight);
  const push = projectLine(layout, range.startIndex, newEndIdx, [], lastIdx, hp.hangRight);
  const pullGaps = pull.gaps;
  const pushGaps = push.gaps;
  var pullBaseEm = lastPull >= 0 ? pull.widthEm() - lineEm : Infinity;
  var pushBaseEm = lineEm - push.widthEm();
  var pullWeight = gapsShareWeightSum(pullGaps);
  const alternatives = paragraph?.alternatives;
  const head = (alternatives || paragraph?.choices) && sectionHead(layout, L);
  const choice = paragraph?.choices?.get(head);
  const checked = checkedPull(layout, range, {
    lineEm, cost: pullBaseEm, weight: pullWeight, gaps: pullGaps, changesBoxes: pull.changesBoxes,
    choice, alternatives, head,
    joinedCost: () => items[lastIdx]?.node === items[plan.pull[0]].node ? pull.widthEm(true) - lineEm : pullBaseEm,
  });
  if (checked) pullBaseEm = checked.pullBaseEm;
  var margin = checked?.margin || decideHangOnGaps(layout, range.startIndex, range.endIndex, hangOpts, {
    measuredMaxEm: checked?.maxEm,
    pullBaseEm: pullBaseEm,
    pushBaseEm: pushBaseEm,
    pullGapCount: pullGaps.length,
    pushGapCount: pushGaps.length,
    pullGapWeight: pullWeight,
    pushGapWeight: gapsShareWeightSum(pushGaps),
    lineIndex: L,
    lineEm: lineEm,
  });
  if (margin && !margin.usedPushFallback && plan.branch === '5.2' && pullBaseEm > 0) {
    alternatives?.retain.add(head);
    if (choice === 'retain') margin = null;
  }

  var wrapNewEnd =
    (!margin || margin.usedPushFallback) &&
    newEndIdx >= 0 &&
    shouldWrapMovedLastHalf([items[newEndIdx].ch], hp.hangRight);

  if (!margin && !wrapNewEnd) {
    lockLineEndPunctGaps(items, lastIdx, hp.hangRight, false);
    return false;
  }

  var charEl = null;
  var hangCh = null;
  var lockIdx = wrapNewEnd ? newEndIdx : lastIdx;
  if (margin && !margin.usedPushFallback && lastPull >= 0) lockIdx = lastPull;
  if (wrapNewEnd) {
    hangCh = items[newEndIdx].ch;
    charEl = wrapLineEndPunct(items[newEndIdx], hp.hangRight) || null;
  } else if (margin && !margin.usedPushFallback) {
    if (lastPull >= 0 && !charItemIsHalfPunctWrapped(items[lastPull]) &&
      shouldWrapMovedLastHalf([items[lastPull].ch], hp.hangRight)) {
      hangCh = items[lastPull].ch;
      charEl = wrapLineEndPunct(items[lastPull], hp.hangRight) || null;
    }
  }
  var hung = false;
  if (charEl && hangCh && isHangable(hangCh, hp.hangRight)) {
    protrudeHalfPunctEnd(charEl);
    hung = true;
  }
  lockLineEndPunctGaps(items, lockIdx, hp.hangRight, hung);

  var appliedGaps = margin
    ? margin.usedPushFallback
      ? pushGaps
      : pullGaps
    : [];
  if (margin && !margin.usedPushFallback) {
    applyComboPairsOnPullRun(items, lastIdx, plan.pull);
    var still = [];
    for (var gi = 0; gi < appliedGaps.length; gi++) {
      if (appliedGaps[gi] && appliedGaps[gi].parentNode) still.push(appliedGaps[gi]);
    }
    appliedGaps = still;
  }
  var unlocked = [];
  for (var ui = 0; ui < appliedGaps.length; ui++) {
    if (appliedGaps[ui] && appliedGaps[ui].parentNode && !isLockedGap(appliedGaps[ui])) {
      unlocked.push(appliedGaps[ui]);
    }
  }
  appliedGaps = unlocked;
  if (margin && margin.em && margin.em !== '0em') applyMarginToGaps(appliedGaps, margin.em);
  var fill = { gaps: [], addEm: 0 };
  if (margin && !margin.usedPushFallback && !willMergeJukugoOnLine(layout, L, hangOpts, charItemRubyEl)) {
    if (layout.block) void layout.block.offsetHeight;
    // The UA may still reserve the whole reading of an incoming ruby.
    // Filling around the old end mark first can push it off the line.
    const intended = choice === 'reserve' ? thisChars : thisChars.concat(charsOf(items, plan.pull));
    fill = fillLineLeftover(layout, L, intended);
    if (fill.incomplete && checked?.maxEm != null && choice !== 'reserve') {
      const retried = refitPull(layout, L, intended, appliedGaps, margin.em);
      if (retried) {
        margin.em = retried;
        fill = { gaps: [], addEm: 0 };
      }
    }
    if (fill.incomplete) alternatives?.reserve.add(head);
    for (var f = 0; f < fill.gaps.length; f++) {
      if (appliedGaps.indexOf(fill.gaps[f]) < 0) appliedGaps.push(fill.gaps[f]);
    }
  }
  const next = layout.block && hp.hangRight !== 'none' && buildBlockLayout(layout.block, layoutOptsFrom(layout, L));
  if (next) charEl = hangRemainingLineEnd(next, L, hp) || charEl;
  return punctHit('line-end', L, appliedGaps, {
    branch: plan.branch,
    em: margin ? margin.em : null,
    usedPushFallback: !!(margin && margin.usedPushFallback) || !margin,
    pullBaseEm: pullBaseEm,
    pushBaseEm: pushBaseEm,
    fillEm: fill.addEm || null,
    charEl: charEl,
  });
}
