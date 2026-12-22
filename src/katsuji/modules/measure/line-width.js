/** 量一行视觉宽：缝之间连续正文整段 Range + 空（gap pm）− 半角 span 修正；hang/surplus 用此结果 */
import { win, defaultRoot } from '../env.js';
import { parseCssLengthToEm } from '../core/dom-util.js';
import { naturalAdvance } from '../core/probe-dom.js';
import {
  hasVerticalInlineAxis,
  writingModeOf,
  flowOf,
  rectInline,
  contentInlinePx,
  readCssPx,
  HANG_START_MAR,
} from '../core/flow.js';
import {
  flattenParagraph,
  findLineFirstCharIndices,
  headCharCountsFromHeads,
  lineStartsAfterBrFromHeads,
  lineEndsBeforeBrFromStarts,
  isHardLineEnd,
  lineItemBounds,
  lastSignificantCharIndexOnLine,
  lineCharsFromItems,
  getItemRect,
  charItemRubyEl,
  rubyFragmentRect,
} from './paragraph-items.js';
import { gapPmPx, lineGapPmSumsPx } from './gap-padding-margin.js';
import {
  hangAmountsEm,
  hangShareEm,
  pullLimitEm,
  selectHang,
  lineMaxEm,
  isLayoutWhitespace,
} from '../process/typeset-rules.js';
import { hangPadEmFromBlock } from '../process/hanging-pad.js';
import { hangConfig } from '../core/config.js';
import { paragraphFor } from '../core/paragraph-state.js';
import { blockInlineEnd, inlineStart, inlineEnd, markerInlineEnd } from '../process/paragraph/dom.js';
import {
  resolveJukugoName,
  closestJukugoWrapper,
  rubyHasJukugoAttr,
  rubyPairs,
  probeJukugoRunWidthPx,
  contiguousJukugoRunOnLine,
} from '../core/jukugo.js';

export { lineMaxEm };

export function getBlockEmPx(block) {
  if (!block || !win?.getComputedStyle) return 16;
  var fs = parseFloat(win.getComputedStyle(block).fontSize);
  return isFinite(fs) && fs > 0 ? fs : 16;
}

export function getBlockContentWidthPx(block) {
  return contentInlinePx(block);
}

export function getBlockIndentEm(block, emPx) {
  if (!block || !win || !win.getComputedStyle || !(emPx > 0)) return 0;
  var indent = parseCssLengthToEm(win.getComputedStyle(block).textIndent, emPx);
  return indent > 0 ? indent : 0;
}

function charItemHalfSpanEl(item) {
  if (!item || item.type !== 'char') return null;
  var el = item.node && item.node.parentElement;
  while (el) {
    if (el.classList && (el.classList.contains('ts-half-punct') || el.classList.contains('ts-line-end-half'))) {
      return el;
    }
    el = el.parentElement;
  }
  return null;
}

function halfEmSpanLayoutPx(span, emPx, glyphPx) {
  if (!span) return glyphPx;
  if (span.getAttribute('data-ts-hang-end') === '1') return readCssPx(span, HANG_START_MAR);
  if (span.getAttribute('data-ts-hang-start') === '1') {
    return 0;
  }
  if (span.classList.contains('ts-half-punct')) {
    return 0.5 * getBlockEmPx(span);
  }
  if (span.classList.contains('ts-line-end-half')) {
    var marPx = span.style.getPropertyValue(HANG_START_MAR)
      ? parseCssLengthToEm(span.style.getPropertyValue(HANG_START_MAR), emPx) * emPx
      : readCssPx(span, HANG_START_MAR) || -0.5 * emPx;
    return glyphPx + marPx;
  }
  return glyphPx;
}

function measureCharGlyphWidthPx(item, vertical) {
  return rectInline(getItemRect(item), vertical);
}

/** 连续正文（不含缝）首字→末字一条 Range；避免逐字累加在 WebKit 上虚高。 */
function measureCharRunWidthPx(firstItem, lastItem, vertical) {
  if (!firstItem || firstItem.type !== 'char') return 0;
  if (!lastItem || lastItem.type !== 'char') lastItem = firstItem;
  if (firstItem === lastItem || (firstItem.node === lastItem.node && firstItem.offset === lastItem.offset)) {
    return measureCharGlyphWidthPx(firstItem, vertical);
  }
  var documentRef = firstItem.node.ownerDocument;
  if (!documentRef || !documentRef.createRange) {
    return measureCharGlyphWidthPx(firstItem, vertical);
  }
  var range = documentRef.createRange();
  range.setStart(firstItem.node, firstItem.offset);
  range.setEnd(lastItem.node, lastItem.offset + lastItem.ch.length);
  return rectInline(range.getBoundingClientRect(), vertical);
}

function measureHalfEmCharAdjustPx(items, startIndex, endIndex, emPx, vertical, zoom, halfBoxes) {
  var total = 0;
  var spanSeen = [];
  for (var i = startIndex; i <= endIndex && i < items.length; i++) {
    if (items[i].type !== 'char') continue;
    if (halfBoxes && halfBoxes.has(i)) continue;
    var span = charItemHalfSpanEl(items[i]);
    if (!span) continue;
    if (spanSeen.indexOf(span) >= 0) continue;
    spanSeen.push(span);
    var glyphPx = 0;
    for (var j = startIndex; j <= endIndex && j < items.length; j++) {
      if (items[j].type !== 'char') continue;
      if (charItemHalfSpanEl(items[j]) !== span) continue;
      glyphPx += measureCharGlyphWidthPx(items[j], vertical) / zoom;
    }
    var layoutW = halfEmSpanLayoutPx(span, emPx, glyphPx);
    total += glyphPx - layoutW;
  }
  return total;
}

// A hung mark starts at the text edge. A half-width box or a ruby fragment
// ends there. For plain text use the Range ending at the last character.
export function liveLineEdge(layout, range, includeNatural = false) {
  const last = lastSignificantCharIndexOnLine(layout.items, range.startIndex, range.endIndex + 1);
  if (last < 0) return null;
  const item = layout.items[last];
  const span = charItemHalfSpanEl(item);
  const hanging = span?.hasAttribute('data-ts-hang-end') ? span : null;
  // Pulling the last stop can consume the next line. The previous soft
  // line still owns a hanging edge, even at paragraph end or before a br.
  const natural = !hanging && isHardLineEnd(layout, range.lineIndex);
  if (!includeNatural && natural) return null;
  const ruby = charItemRubyEl(item);
  // WebKit rounds partial ranges in vertical text, at the top in sideways-lr
  // and sometimes at the bottom in bold runs. Keep the current line fragment.
  let from = last;
  if (!span && !ruby && !item.combined && layout.flow.vertical) {
    while (from > range.startIndex && layout.items[from - 1].node === item.node) from--;
  }
  const measure = span ? () => span.getBoundingClientRect()
    : ruby ? () => rubyFragmentRect(ruby, item) : () => getItemRect(item, layout.items[from].offset);
  return { last, measure, hanging, natural };
}

function rubyFragmentWidthPx(ruby, sampleItem) {
  return rectInline(rubyFragmentRect(ruby, sampleItem), hasVerticalInlineAxis(ruby));
}

function jukugoRunWidthPx(rubies, sampleItem, name) {
  if (!rubies || !rubies.length) return 0;
  if (rubies.length === 1 && rubyPairs(rubies[0]).length < 2) {
    return rubyFragmentWidthPx(rubies[0], sampleItem);
  }
  return probeJukugoRunWidthPx(rubies, name);
}

function measureLineCharsPx(block, items, startIndex, endIndex, vertical, projection) {
  var total = 0;
  var rubySeen = [];
  var zoom = block.currentCSSZoom || 1;
  var name = resolveJukugoName(paragraphFor(block)?.hang || hangConfig);
  var vert = !!vertical;
  var i = startIndex;
  while (i <= endIndex && i < items.length) {
    var item = items[i];
    if (item.type === 'gap' || item.type === 'br') {
      i += 1;
      continue;
    }
    if (item.type !== 'char') {
      i += 1;
      continue;
    }
    if (projection && projection.halfBoxes.has(i)) {
      total += projection.halfBoxes.get(i);
      i += 1;
      continue;
    }

    var ruby = charItemRubyEl(item);
    if (ruby) {
      var wrap = closestJukugoWrapper(ruby, name);
      if (wrap || (rubyHasJukugoAttr(ruby, name) && rubyPairs(ruby).length >= 2)) {
        var jrun = wrap
          ? contiguousJukugoRunOnLine(ruby, items, startIndex, endIndex, charItemRubyEl, name)
          : [ruby];
        if (!jrun.length) jrun = [ruby];
        if (!jrun.some(function (r) { return rubySeen.indexOf(r) >= 0; })) {
          for (var ri = 0; ri < jrun.length; ri++) rubySeen.push(jrun[ri]);
          total += jukugoRunWidthPx(jrun, item, name) / zoom;
        }
      } else if (rubySeen.indexOf(ruby) < 0) {
        rubySeen.push(ruby);
        total += rubyFragmentWidthPx(ruby, item) / zoom;
      }
      i += 1;
      continue;
    }

    // 半角盒仍按盒内逐字墨宽计入（供 halfAdj 扣回布局宽）；不并进整段 Range
    var half = charItemHalfSpanEl(item);
    if (half) {
      while (i <= endIndex && i < items.length) {
        if (items[i].type !== 'char') break;
        if (charItemHalfSpanEl(items[i]) !== half) break;
        if (!isLayoutWhitespace(items[i].ch)) {
          total += measureCharGlyphWidthPx(items[i], vert) / zoom;
        }
        i += 1;
      }
      continue;
    }

    // Include spaces at the start of a run, even just after a zero-width
    // gap. Source indentation can collapse to one visible space mid-line.
    // Keep non-collapsing spaces at the end too. A trailing soft newline
    // can have a zero-width fragment on the *next* line.
    var first = item;
    var last = item;
    var joined = false;
    i += 1;
    while (i <= endIndex && i < items.length) {
      var next = items[i];
      if (projection?.halfBoxes.has(i)) break;
      if (joined && next.node !== first.node) break;
      if (projection?.lineHeads.has(i)) {
        if (!projection.joinText || next.node !== first.node || next.combined || isLayoutWhitespace(next.ch)) break;
        joined = true;
      }
      if (next.type === 'gap' || next.type === 'br') break;
      if (next.type !== 'char') break;
      if (charItemRubyEl(next)) break;
      if (charItemHalfSpanEl(next)) break;
      if (!isLayoutWhitespace(next.ch) || next.ch === '\u3000' || next.ch === '\u00a0') last = next;
      i += 1;
    }
    const advance = joined
      ? naturalAdvance({ node: first.node, from: first.offset, to: last.offset + last.ch.length }, vert)
      : measureCharRunWidthPx(first, last, vert);
    total += advance / zoom;
  }
  return total;
}

export { charItemRubyEl };

/** 候选行仍在原 DOM 中。跨原行的正文分段量，熟语按候选范围探测合成盒。 */
export function measureProjectedLineWidthPx(layout, startIndex, endIndex, halfBoxes, removedGaps, joinText = false) {
  var items = layout.items;
  var vertical = layout.flow.vertical;
  var projection = { halfBoxes, lineHeads: new Set(layout.heads), joinText };
  var charPx = measureLineCharsPx(layout.block, items, startIndex, endIndex, vertical, projection);
  var adjustment = measureHalfEmCharAdjustPx(items, startIndex, endIndex, layout.emPx, vertical, layout.block.currentCSSZoom || 1, halfBoxes);
  var gapPx = 0;
  for (var i = startIndex; i <= endIndex; i++) {
    var item = items[i];
    if (item.type === 'gap' && !removedGaps.has(item.el)) gapPx += gapPmPx(item.el);
  }
  return charPx + gapPx - adjustment;
}

export function measureLineVisualMetricsPx(block, items, startIndex, endIndex) {
  var row = lineCharsFromItems(items, startIndex, endIndex);
  var gaps = lineGapPmSumsPx(items, startIndex, endIndex);
  var emPx = getBlockEmPx(block);
  var vertical = hasVerticalInlineAxis(block);
  var charPx = measureLineCharsPx(block, items, startIndex, endIndex, vertical);
  var halfEmAdjustPx = measureHalfEmCharAdjustPx(items, startIndex, endIndex, emPx, vertical, block.currentCSSZoom || 1);
  return {
    text: row.text,
    charCount: row.charCount,
    charWidthPx: charPx,
    gapPmPx: gaps.gapPmPx,
    comboFixedPmPx: gaps.comboFixedPmPx,
    halfEmCharAdjustPx: halfEmAdjustPx,
    lineWidthPx: charPx + gaps.gapPmPx - halfEmAdjustPx,
  };
}

function lineVisualWidthEm(layout, startIndex, endIndex) {
  return (
    measureLineVisualMetricsPx(layout.block, layout.items, startIndex, endIndex).lineWidthPx /
    layout.emPx
  );
}

export function buildBlockLayout(block, opts) {
  opts = opts || {};
  void block.offsetHeight;
  var emPx = opts.emPx > 0 ? opts.emPx : getBlockEmPx(block);
  var maxPx = opts.maxPx > 0 ? opts.maxPx : getBlockContentWidthPx(block);
  if (emPx <= 0 || maxPx <= 0) return null;
  var items = flattenParagraph(block);
  var vertical = opts.vertical != null ? !!opts.vertical : hasVerticalInlineAxis(block);
  var heads = findLineFirstCharIndices(items, vertical, opts.frozenHeadCharCounts,
    writingModeOf(block), maxPx / emPx, opts.headLimit);
  var lineStartsAfterBr = lineStartsAfterBrFromHeads(items, heads);
  return {
    block: block,
    flow: opts.flow || flowOf(block),
    emPx: emPx,
    maxPx: maxPx,
    maxEm: maxPx / emPx,
    indentEm: opts.indentEm != null ? opts.indentEm : getBlockIndentEm(block, emPx),
    hangPadEm: opts.hangPadEm != null ? opts.hangPadEm : hangPadEmFromBlock(block),
    items: items,
    heads: heads,
    headCharCounts: headCharCountsFromHeads(items, heads),
    lineStartsAfterBr: lineStartsAfterBr,
    lineEndsBeforeBr: lineEndsBeforeBrFromStarts(lineStartsAfterBr),
  };
}

export function blockLineMaxEm(layout, lineIndex) {
  var range = lineItemBounds(layout.items, layout.heads, lineIndex);
  var lineEm = lineVisualWidthEm(layout, range.startIndex, range.endIndex);
  return lineMaxEm(layout.maxEm, layout.indentEm || 0, lineIndex, layout.hangPadEm || 0, lineEm);
}

// The plan retains authored empty lines. Only rows with a text head appear in
// the visual measurement. Match the marker to its DOM row, not the plan index.
function fixedLineMarkers(layout) {
  const plan = paragraphFor(layout.block);
  if (!plan?.lines) return null;
  const markers = [];
  let head = 0;
  for (const { marker, start, end } of plan.lines) {
    if (!marker) continue;
    // A textless inline box may occupy an entire soft line. It has its own
    // marker, but no visual text head to own it.
    let hasText = false;
    for (let i = start.nextVisibleStart; i < end.visibleEnd; i++) {
      const unit = plan.source.units[i];
      if (/[^\s\u00ad\u200b]/u.test(unit.piece.kind === 'text' ? unit.text : unit.piece.label)) {
        hasText = true;
        break;
      }
    }
    if (!hasText) continue;
    while (head < layout.heads.length) {
      const first = layout.items[layout.heads[head]].node;
      if (!marker.contains(first) && !(first.compareDocumentPosition(marker) & Node.DOCUMENT_POSITION_FOLLOWING)) break;
      head++;
    }
    if (head) markers[head - 1] = marker;
  }
  return markers;
}

function renderedEdge(layout, range, markers, mode) {
  if (markers) {
    const marker = markers[range.lineIndex];
    return marker ? { rect: marker.getClientRects()[0], end: markerInlineEnd(marker, mode) } : null;
  }
  const edge = liveLineEdge(layout, range);
  if (!edge) return null;
  const { measure, hanging } = edge;
  const rect = measure();
  if (!rect.width && !rect.height) return null;
  return { rect, end: (hanging ? inlineStart : inlineEnd)(rect, mode) };
}

function measureLineVisualMetricsForLine(layout, lineIndex, markers, mode, rail) {
  var range = lineItemBounds(layout.items, layout.heads, lineIndex);
  var m = measureLineVisualMetricsPx(layout.block, layout.items, range.startIndex, range.endIndex);
  const edge = renderedEdge(layout, range, markers, mode);
  return {
    lineIndex: lineIndex,
    endRect: edge?.rect ?? null,
    renderedResidual: Number.isFinite(edge?.end) ? (rail - edge.end) / (layout.block.currentCSSZoom || 1) : null,
    text: m.text,
    charCount: m.charCount,
    charWidthPx: m.charWidthPx,
    gapPmPx: m.gapPmPx,
    comboFixedPmPx: m.comboFixedPmPx,
    halfEmCharAdjustPx: m.halfEmCharAdjustPx,
    adjustableGapPmPx: m.gapPmPx - m.comboFixedPmPx,
    lineWidthPx: m.lineWidthPx,
    lineVisualEm: m.lineWidthPx / layout.emPx,
  };
}

export function measureBlockVisualLines(block) {
  var layout = buildBlockLayout(block);
  if (!layout) {
    return { block: block, emPx: 0, maxPx: 0, maxEm: 0, lines: [] };
  }
  var lines = [];
  const css = block.ownerDocument.defaultView.getComputedStyle(block);
  const rail = blockInlineEnd(block, css);
  const markers = fixedLineMarkers(layout);
  for (var L = 0; L < layout.heads.length; L++) {
    lines.push(measureLineVisualMetricsForLine(layout, L, markers, css.writingMode, rail));
  }
  return {
    block: block,
    emPx: layout.emPx,
    maxPx: layout.maxPx,
    maxEm: layout.maxEm,
    lines: lines,
  };
}

export function measureRootVisualLines(root, selector) {
  root = defaultRoot(root);
  var sel = selector || 'p, h1, h2, h3, h4, h5, h6, li';
  var nodes = root.querySelectorAll(sel);
  var out = [];
  for (var i = 0; i < nodes.length; i++) {
    var block = nodes[i];
    if (block.closest && block.closest('script, style, textarea, noscript, pre, code')) continue;
    out.push(measureBlockVisualLines(block));
  }
  return out;
}

export { defaultStrategyDecider } from '../process/typeset-rules.js';

/** @returns {{ em: string|null, usedPushFallback: boolean }}
 * em 是单位权份额；半倍空再 ×0.5。 */
export function hangMarginEmPerGap(layout, startIndex, endIndex, marginOpts) {
  var none = { em: null, usedPushFallback: false };
  marginOpts = marginOpts || {};
  var pullGapCount =
    marginOpts.pullGapCount != null ? marginOpts.pullGapCount : marginOpts.gapCount;
  var pushGapCount =
    marginOpts.pushGapCount != null ? marginOpts.pushGapCount : marginOpts.gapCount;
  var pullWeight =
    marginOpts.pullGapWeight != null ? marginOpts.pullGapWeight : pullGapCount;
  var pushWeight =
    marginOpts.pushGapWeight != null ? marginOpts.pushGapWeight : pushGapCount;
  if (!layout) return none;
  var pullBaseEm = marginOpts.pullBaseEm != null ? marginOpts.pullBaseEm : 1;
  var pushBaseEm = marginOpts.pushBaseEm != null ? marginOpts.pushBaseEm : 1;
  var lineEm = marginOpts.lineEm ?? lineVisualWidthEm(layout, startIndex, endIndex);
  var maxEm = marginOpts.maxEm != null ? marginOpts.maxEm : layout.maxEm;
  if (marginOpts.maxEm == null && marginOpts.lineIndex != null) {
    maxEm = lineMaxEm(layout.maxEm, layout.indentEm || 0, marginOpts.lineIndex, layout.hangPadEm || 0, lineEm);
  }
  const provisional = hangAmountsEm(lineEm, maxEm, pullBaseEm, pushBaseEm);
  const amounts = marginOpts.measuredMaxEm == null ? provisional
    : hangAmountsEm(lineEm, marginOpts.measuredMaxEm, pullBaseEm, pushBaseEm);
  var decision = selectHang(marginOpts.strategyDecider, amounts, pullGapCount, pushGapCount, pullWeight, pushWeight);
  var usePush = decision === 'push';
  // Keep the wrap allowance while moving the break. Filling to the exact
  // edge too early can evict the last ruby even when it was already there.
  const pull = !pullGapCount || provisional.pullAmountEm > pullLimitEm(pullWeight)
    ? amounts.pullAmountEm : provisional.pullAmountEm;
  var share = hangShareEm(decision, pull, provisional.pushAmountEm, pullGapCount, pushGapCount, pullWeight, pushWeight);
  if (share == null) return none;
  return {
    em: share.toFixed(6).replace(/\.?0+$/, '') + 'em',
    usedPushFallback: usePush,
  };
}
