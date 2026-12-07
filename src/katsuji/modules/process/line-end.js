/** 第 5 步：行尾禁则（5.1）或撑行（5.2） */
import {
  lineItemBounds,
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
  unwrapHalfSpan,
} from '../core/punct-wrap.js';
import { willMergeJukugoOnLine } from '../core/jukugo.js';
import { applyMarginToGaps, decideHangOnGaps, punctHit } from './postprocess/edge-shared.js';
import { applyComboPairsOnPullRun, planComboPair } from './preprocess/combo.js';
import { planLineEndCandidates } from './break-groups.js';
import {
  buildBlockLayout,
  measureLineVisualMetricsPx,
  measureProjectedLineWidthPx,
  getBlockEmPx,
  blockLineMaxEm,
  charItemRubyEl,
} from '../measure/line-width.js';
import { addGapPaddingEm } from '../measure/gap-padding-margin.js';
import {
  isLayoutWhitespace,
  resolveHangingPunctuation,
  isHangable,
  shouldWrapMovedLastHalf,
  shouldLockLineEndAfterGap,
  shouldLockLineEndBeforeGap,
  restoreLineCharsIfComboSplit,
  lineLostIntendedRun,
  GAP_SHARE_MIN_EM,
  gapsShareWeightSum,
  gapShareWeight,
} from './typeset-rules.js';
import { clearGapEdge, resetGapEdge } from '../core/flow.js';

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

function withoutGap(gaps, el) {
  if (!el) return gaps;
  var out = [];
  for (var i = 0; i < gaps.length; i++) {
    if (gaps[i] !== el) out.push(gaps[i]);
  }
  return out;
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

function projectedLineEm(layout, start, end, pull, previousEnd, hangRight) {
  if (end < start) return 0;
  var items = layout.items;
  var halfBoxes = new Map();
  var removedGaps = new Set();
  var item = items[end];
  if (shouldWrapMovedLastHalf([item.ch], hangRight) && !charItemRubyEl(item)) {
    var hung = isHangable(item.ch, hangRight);
    halfBoxes.set(end, hung ? 0 : 0.5 * getBlockEmPx(item.node.parentElement));
    if (shouldLockLineEndBeforeGap(item.ch, hangRight)) removedGaps.add(gapElAdjacentBeforeChar(items, end));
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
  return measureProjectedLineWidthPx(layout, start, end, halfBoxes, removedGaps) / layout.emPx;
}

function unlockEdgeGap(el) {
  if (!el || !el.getAttribute || el.getAttribute('data-ts-line-end-gap') !== '1') return;
  el.removeAttribute('data-ts-line-end-gap');
  resetGapEdge(el);
}

/** 挂出去的行尾标点若已折到下行行头：拆盒、解锁缝。 */
function layoutOptsFrom(layout, L, frozenHeadCharCounts) {
  var frozen =
    frozenHeadCharCounts ||
    (layout && layout.headCharCounts ? layout.headCharCounts.slice(0, (L == null ? 0 : L) + 1) : null);
  if (!layout) return { frozenHeadCharCounts: frozen };
  return {
    frozenHeadCharCounts: frozen,
    emPx: layout.emPx,
    maxPx: layout.maxPx,
    indentEm: layout.indentEm,
    hangPadEm: layout.hangPadEm,
    vertical: layout.flow && layout.flow.vertical,
    flow: layout.flow,
  };
}

export function restoreDisplacedHangs(block, frozenHeadCharCounts) {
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
    unwrapHalfSpan(spans[s]);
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
  var interior = collectLineEndHangGaps(next.items, range, lastIdx, lastIdx).pushGaps;
  if (!interior.length) return { gaps: [], addEm: 0 };
  var current = charsOf(
    next.items,
    significantCharIndices(next.items, range.startIndex, range.endIndex + 1),
  );
  if (lineLostIntendedRun(current, intendedThisChars)) return { gaps: [], addEm: 0 };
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

/** 抽完或抽不动：还在行尾的可挂字仍要挂（抽上来的若是宽 ruby，UA 折不回来）。 */
function hangRemainingLineEnd(layout, L, hp) {
  if (!layout || !layout.block) return null;
  var next = buildBlockLayout(layout.block, layoutOptsFrom(layout, L));
  if (!next || L < 0 || L >= next.heads.length) return null;
  var range = lineItemBounds(next.items, next.heads, L);
  var lastIdx = lastSignificantCharIndexOnLine(next.items, range.startIndex, range.endIndex + 1);
  if (lastIdx < 0) return null;
  var item = next.items[lastIdx];
  if (!item || item.type !== 'char' || !isHangable(item.ch, hp.hangRight)) return null;
  var span = wrapLineEndPunct(item, hp.hangRight);
  if (!span) return null;
  if (span.getAttribute('data-ts-hang-end') === '1') return null;
  protrudeHalfPunctEnd(span);
  lockLineEndPunctGaps(next.items, lastIdx, hp.hangRight, true);
  return span;
}

export function applyLineEndOnLine(layout, L, hangOpts, lineCharsHint) {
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
  var pullBaseEm = lastPull >= 0
    ? projectedLineEm(layout, range.startIndex, lastPull, plan.pull, lastIdx, hp.hangRight) - lineEm
    : Infinity;
  var pushBaseEm = lineEm - projectedLineEm(layout, range.startIndex, newEndIdx, [], lastIdx, hp.hangRight);
  var hangGaps = collectLineEndHangGaps(items, range, lastIdx, newEndIdx);
  var pullGaps = hangGaps.pullGaps;
  var pushGaps = hangGaps.pushGaps;
  if (newEndIdx >= 0 && items[newEndIdx] && items[newEndIdx].type === 'char') {
    if (shouldLockLineEndBeforeGap(items[newEndIdx].ch, hp.hangRight)) {
      pushGaps = withoutGap(pushGaps, gapElAdjacentBeforeChar(items, newEndIdx));
    }
  }

  var margin = decideHangOnGaps(layout, range.startIndex, range.endIndex, hangOpts, {
    pullBaseEm: pullBaseEm,
    pushBaseEm: pushBaseEm,
    pullGapCount: pullGaps.length,
    pushGapCount: pushGaps.length,
    pullGapWeight: gapsShareWeightSum(pullGaps),
    pushGapWeight: gapsShareWeightSum(pushGaps),
    lineIndex: L,
    lineEm: lineEm,
  });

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
  if (wrapNewEnd) {
    hangCh = items[newEndIdx].ch;
    charEl = wrapLineEndPunct(items[newEndIdx], hp.hangRight) || null;
  } else if (margin && !margin.usedPushFallback) {
    if (lastPull >= 0 && !charItemIsHalfPunctWrapped(items[lastPull]) &&
      shouldWrapMovedLastHalf([items[lastPull].ch], hp.hangRight)) {
      hangCh = items[lastPull].ch;
      charEl = wrapLineEndPunct(items[lastPull], hp.hangRight) || null;
      lockIdx = lastPull;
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
    fill = fillLineLeftover(layout, L, ((restored || lineCharsHint) && (restored || lineCharsHint).thisChars) || thisChars);
    for (var f = 0; f < fill.gaps.length; f++) {
      if (appliedGaps.indexOf(fill.gaps[f]) < 0) appliedGaps.push(fill.gaps[f]);
    }
  }
  if (layout.block) void layout.block.offsetHeight;
  var remain = hangRemainingLineEnd(layout, L, hp);
  if (remain) {
    charEl = remain;
    hung = true;
  }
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
