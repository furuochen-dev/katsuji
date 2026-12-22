/** 段落 → 行项序列（char/gap）+ 视觉分行 + 按界收 gap */
import { doc } from '../env.js';
import { combinedUpright, outsideTextFlow, shouldSkipTextParent } from '../core/dom-util.js';
import { rectLinePos, rectLineThick, hasVerticalInlineAxis, writingModeOf } from '../core/flow.js';
import { paragraphFor } from '../core/paragraph-state.js';

export function flattenParagraph(block) {
  var items = [];
  const view = block.ownerDocument?.defaultView;
  const source = paragraphFor(block)?.source;
  let afterBreak = false;

  function walk(node, combined) {
    if (node.nodeType === Node.TEXT_NODE) {
      if (shouldSkipTextParent(node.parentElement, !!source)) return;
      // DOM Range 要 UTF-16 偏移，行项本身按码点计。
      var offset = 0;
      for (var ch of node.nodeValue) {
        const item = { type: 'char', node: node, offset: offset, ch: ch };
        if (combined) item.combined = combined;
        if (afterBreak && isHeadChar(ch)) {
          item.breakBefore = true;
          afterBreak = false;
        }
        if (!combined && ch === '\n' && view && !node.parentElement.closest('[data-ts-plan-gap]')) {
          const css = view.getComputedStyle(node.parentElement);
          if (/^(pre|pre-wrap|pre-line|break-spaces)$/.test(css.whiteSpace) ||
              /^(preserve|preserve-breaks|break-spaces)$/.test(css.whiteSpaceCollapse)) afterBreak = true;
        }
        items.push(item);
        offset += ch.length;
      }
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    var tag = node.tagName;
    if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'TEXTAREA' || tag === 'NOSCRIPT') return;
    if (tag === 'RT' || tag === 'RP' || tag === 'RTC') return;
    if (view && !node.classList?.contains('ts-gap')) {
      const style = view.getComputedStyle(node);
      if (outsideTextFlow(style)) return;
      // An unbreakable planning unit (e.g. inline code) need not be a
      // separate formatting context. Only real boxes own their inner lines.
      const independent = /^(inline-block|inline-flex|inline-grid|inline-table|inline (flow-root|flex|grid|table))$/.test(style.display);
      if (!combined && (combinedUpright(style) || (independent &&
          !node.matches('.ts-half-punct,.ts-line-end-half,[data-ts-line-start-nowrap],[data-ts-plan-punct],[data-ts-plan-gap]')))) {
        combined = node;
      }
      if (!combined && (node.hasAttribute('data-ts-plan-break') || node.hasAttribute('data-ts-soft-break'))) afterBreak = true;
    }
    if (tag === 'BR') {
      // 作者 <br>：硬断行界。引擎自插的 br.ts-br 不记入 item 流。
      if (!combined && !(node.classList && node.classList.contains('ts-br'))) {
        items.push({ type: 'br', el: node });
      }
      return;
    }
    if (node.classList && node.classList.contains('ts-gap')) {
      items.push({ type: 'gap', el: node });
      return;
    }
    var c = node.firstChild;
    while (c) {
      walk(c, combined);
      c = c.nextSibling;
    }
  }

  var ch = block.firstChild;
  while (ch) {
    walk(ch);
    ch = ch.nextSibling;
  }
  return items;
}

function isHeadChar(ch) {
  return ch !== '\n' && ch !== '\r' && ch !== ' ' && ch !== '\t' && ch !== '\u00a0' && ch !== '\u3000';
}

export function significantCharCountBefore(items, itemIndex) {
  var n = 0;
  var end = itemIndex < 0 ? items.length : Math.min(itemIndex, items.length);
  for (var i = 0; i < end; i++) {
    if (items[i].type !== 'char') continue;
    if (!isHeadChar(items[i].ch)) continue;
    n++;
  }
  return n;
}

export function itemIndexAtSignificantChar(items, charCount) {
  var n = 0;
  for (var i = 0; i < items.length; i++) {
    if (items[i].type !== 'char') continue;
    if (!isHeadChar(items[i].ch)) continue;
    if (n === charCount) return i;
    n++;
  }
  return -1;
}

export function headCharCountsFromHeads(items, heads) {
  const out = [];
  let item = 0, count = 0;
  for (const head of heads) {
    while (item < head && item < items.length) {
      const entry = items[item++];
      if (entry.type === 'char' && isHeadChar(entry.ch)) count++;
    }
    out.push(count);
  }
  return out;
}

var measureRange = null;

export function getItemRect(item, startOffset = item.offset) {
  if (item.type === 'char') {
    // An atomic inline occupies a single position in the outer flow, even
    // when its contents run in a different direction (e.g. text-combine).
    if (item.combined) return item.combined.getBoundingClientRect();
    var documentRef = item.node.ownerDocument || doc;
    if (!measureRange || measureRange.startContainer.ownerDocument !== documentRef) {
      measureRange = documentRef.createRange();
    }
    var range = measureRange;
    range.setStart(item.node, startOffset);
    range.setEnd(item.node, item.offset + item.ch.length);
    if (startOffset !== item.offset) {
      // A trial fit can move the last glyph into a different line.
      const fragments = range.getClientRects();
      if (fragments.length) return fragments[fragments.length - 1];
    }
    return range.getBoundingClientRect();
  }
  return item.el.getBoundingClientRect();
}

export function charItemRubyEl(item) {
  if (!item || item.type !== 'char' || !item.node || !item.node.parentElement) return null;
  var el = item.node.parentElement;
  const ruby = el.closest ? el.closest('ruby') : null;
  const parent = ruby?.parentElement;
  return parent?.hasAttribute('data-ts-jukugo-base') ? parent.parentElement : ruby;
}

export function rubyFragmentRect(ruby, sampleItem, vertical = hasVerticalInlineAxis(ruby)) {
  var rects = ruby.getClientRects();
  if (!rects.length) return ruby.getBoundingClientRect();
  if (rects.length === 1) return rects[0];
  var sample = getItemRect(sampleItem);
  var mid = rectLinePos(sample, vertical) + rectLineThick(sample, vertical) / 2;
  var i;
  for (i = 0; i < rects.length; i++) {
    var pos = rectLinePos(rects[i], vertical);
    var thick = rectLineThick(rects[i], vertical);
    if (mid >= pos && mid <= pos + thick) return rects[i];
  }
  var best = rects[0];
  var bestDist = Math.abs(rectLinePos(rects[0], vertical) + rectLineThick(rects[0], vertical) / 2 - mid);
  for (i = 1; i < rects.length; i++) {
    var d = Math.abs(rectLinePos(rects[i], vertical) + rectLineThick(rects[i], vertical) / 2 - mid);
    if (d < bestDist) {
      best = rects[i];
      bestDist = d;
    }
  }
  return best;
}

// A Range in one text node has a fragment for each line it crosses.
// Use one cell per ideograph to guess the cut, never to certify it.
// Keep the two edge measurements for the normal line-transition test.
const ideograph = /^\p{Unified_Ideograph}$/u;

function sameLineEnd(items, i, last, range, cell, vertical) {
  const node = items[i].node;
  range.setStart(node, items[i].offset);
  const fragmentsTo = end => {
    range.setEnd(node, items[end].offset + items[end].ch.length);
    return range.getClientRects();
  };
  const fragments = fragmentsTo(last);
  if (fragments.length === 1) return last;
  if (!fragments.length || !cell) return i;
  const extent = vertical ? fragments[0].height : fragments[0].width;
  const guess = Math.min(last - 1, i + Math.round(extent / cell) - 1);
  return guess > i + 1 && fragmentsTo(guess).length === 1 ? guess : i;
}

function measureHeadsFrom(items, vertical, startAt, prefixHeads, mode, lineEm, headLimit) {
  var heads = prefixHeads ? prefixHeads.slice() : [];
  var prevPos = null;
  var prevThick = 0;
  var prevStart = null;
  var prevEnd = null;
  var vert = !!vertical;
  const reverse = vert && (mode || writingModeOf(items[startAt]?.node?.parentElement)) === 'sideways-lr';
  let hard = false;
  let node, ruby;
  let runEnd = -1;
  for (var i = startAt; i < items.length; i++) {
    if (items[i].type === 'br') hard = true;
    if (items[i].type !== 'char') continue;
    if (!isHeadChar(items[i].ch)) continue;
    // A short base centered under a long reading can start exactly where
    // the preceding line ended. Use the fragment that owns this base.
    if (node !== items[i].node) {
      node = items[i].node;
      ruby = !items[i].combined && charItemRubyEl(items[i]);
    }
    const r = ruby ? rubyFragmentRect(ruby, items[i], vert) : getItemRect(items[i]);
    if (!r.width && !r.height) continue;
    var start = !vert ? r.left : reverse ? -r.bottom : r.top;
    if (prevPos === null || hard) {
      heads.push(i);
    } else {
      var thick = rectLineThick(r, vert);
      var tol = Math.max(5, Math.max(thick, prevThick) * 0.35);
      // Superscripts, subscripts and font changes can move in the cross
      // axis while advancing on one line. A real break can also be followed
      // by indentation, so compare its physical line position independently.
      const pos = rectLinePos(r, vert);
      const overlap = pos < prevPos + prevThick && prevPos < pos + thick;
      // A large vertical-align can put adjacent glyphs entirely outside
      // each other's box. Their inline edges still meet (Range may snap).
      const advancing = start > prevStart && (overlap || Math.abs(start - prevEnd) < 1);
      if (items[i].breakBefore ? pos !== prevPos : !advancing && Math.abs(pos - prevPos) > tol) heads.push(i);
    }
    // Stop only at a verified head. Its predecessor is the last line
    // for which both bounds and the hard-break flag are now known.
    if (heads.length >= headLimit) break;
    hard = false;
    prevPos = rectLinePos(r, vert);
    prevStart = start;
    prevEnd = !vert ? r.right : reverse ? -r.top : r.bottom;
    prevThick = rectLineThick(r, vert);
    if (!ruby && !items[i].combined) {
      if (i > runEnd) {
        runEnd = i;
        if (ideograph.test(items[i].ch)) {
          while (runEnd + 1 < items.length) {
            const next = items[runEnd + 1];
            if (next.node !== node || next.breakBefore || !ideograph.test(next.ch)) break;
            runEnd++;
          }
        }
      }
      const last = lineEm ? Math.min(runEnd, i + Math.ceil(lineEm) - 1) : runEnd;
      if (last > i + 2) {
        const end = sameLineEnd(items, i, last, measureRange, prevEnd - start, vert);
        if (end > i) i = end - 1;
      }
    }
  }
  var kept = [];
  for (var L = 0; L < heads.length; L++) {
    var lineEnd = L + 1 < heads.length ? heads[L + 1] : items.length;
    if (firstSignificantCharIndexOnLine(items, heads[L], lineEnd) >= 0) kept.push(heads[L]);
  }
  return kept;
}

/** frozenHeadCharCounts：已排完行的行头（第几个实字）。从最后一项起重新量。 */
export function findLineFirstCharIndices(items, vertical, frozenHeadCharCounts, mode, lineEm, headLimit = Infinity) {
  var frozen = frozenHeadCharCounts && frozenHeadCharCounts.length ? frozenHeadCharCounts : null;
  if (frozen) {
    var prefix = [];
    let count = 0;
    for (let i = 0; i < items.length && prefix.length < frozen.length; i++) {
      if (items[i].type !== 'char' || !isHeadChar(items[i].ch)) continue;
      if (count === frozen[prefix.length]) prefix.push(i);
      count++;
    }
    if (prefix.length === frozen.length) {
      const startAt = prefix.pop();
      return measureHeadsFrom(items, vertical, startAt, prefix, mode, lineEm, headLimit);
    }
  }
  return measureHeadsFrom(items, vertical, 0, [], mode, lineEm, headLimit);
}

export function lineItemBounds(items, heads, lineIndex) {
  var startIndex = lineIndex <= 0 ? 0 : heads[lineIndex];
  var endIndex = lineIndex + 1 < heads.length ? heads[lineIndex + 1] - 1 : items.length - 1;
  return { lineIndex: lineIndex, startIndex: startIndex, endIndex: endIndex };
}

export function isParagraphFirstLine(L) {
  return L === 0;
}

export function isParagraphLastLine(layout, L) {
  for (var i = layout.heads.length - 1; i >= 0; i--) {
    var range = lineItemBounds(layout.items, layout.heads, i);
    if (firstSignificantCharIndexOnLine(layout.items, range.startIndex, range.endIndex + 1) >= 0) {
      return L === i;
    }
  }
  return false;
}

/** 行头之前的 item 流里是否夹着作者 <br>（相对上一行头）。 */
export function lineStartsAfterBrFromHeads(items, heads) {
  var out = [];
  for (var L = 0; L < heads.length; L++) {
    var from = L === 0 ? 0 : heads[L - 1];
    var to = heads[L];
    var after = false;
    for (var i = from; i < to; i++) {
      if (items[i].type === 'br') {
        after = true;
        break;
      }
    }
    out.push(after);
  }
  return out;
}

export function lineEndsBeforeBrFromStarts(lineStartsAfterBr) {
  var out = [];
  for (var L = 0; L < lineStartsAfterBr.length; L++) {
    out.push(L + 1 < lineStartsAfterBr.length ? !!lineStartsAfterBr[L + 1] : false);
  }
  return out;
}

/** 段末，或作者 <br> 前一行：同硬断行尾，不做第 5 / 5′。 */
export function isHardLineEnd(layout, L) {
  if (!layout) return false;
  if (layout.lineEndsBeforeBr && layout.lineEndsBeforeBr[L]) return true;
  return isParagraphLastLine(layout, L);
}

export function lineCharsFromItems(items, startIndex, endIndex) {
  var text = '';
  var count = 0;
  for (var i = startIndex; i <= endIndex && i < items.length; i++) {
    if (items[i].type !== 'char') continue;
    text += items[i].ch;
    count++;
  }
  return { text: text, charCount: count };
}

export function firstSignificantCharIndexOnLine(items, lineStart, lineEnd) {
  for (var i = lineStart; i < lineEnd && i < items.length; i++) {
    if (items[i].type !== 'char') continue;
    var ch = items[i].ch;
    if (!isHeadChar(ch)) continue;
    return i;
  }
  return -1;
}

export function lastSignificantCharIndexOnLine(items, lineStart, lineEndExcl) {
  var end = Math.min(lineEndExcl, items.length);
  for (var i = end - 1; i >= lineStart; i--) {
    if (items[i].type !== 'char') continue;
    var ch2 = items[i].ch;
    if (!isHeadChar(ch2)) continue;
    return i;
  }
  return -1;
}

export function gapElAdjacentBeforeChar(items, charIndex) {
  if (charIndex > 0 && items[charIndex - 1].type === 'gap') return items[charIndex - 1].el;
  return null;
}

export function gapElAdjacentAfterChar(items, charIndex) {
  if (charIndex + 1 < items.length && items[charIndex + 1].type === 'gap') {
    return items[charIndex + 1].el;
  }
  return null;
}

export function lastAdjustableGapElInRange(items, startIncl, endIncl) {
  for (var j = endIncl; j >= startIncl && j < items.length; j--) {
    if (items[j].type !== 'gap') continue;
    return items[j].el;
  }
  return null;
}

export function collectGapsBetween(items, startIncl, endIncl, opts) {
  opts = opts || {};
  var end = endIncl;
  if (opts.omitLineEnd && end >= startIncl && items[end].type === 'gap') end--;
  if (opts.omitLineStart && startIncl <= end && items[startIncl].type === 'gap') {
    startIncl += 1;
  }
  if (end < startIncl) return [];

  var omitGapEl = opts.omitGapEl || null;
  if (opts.omitBesideCharIndex != null && opts.omitBesideCharIndex >= 0) {
    omitGapEl =
      gapElAdjacentBeforeChar(items, opts.omitBesideCharIndex) ||
      lastAdjustableGapElInRange(items, startIncl, end);
  }

  var out = [];
  for (var j = startIncl; j <= end && j < items.length; j++) {
    if (items[j].type !== 'gap') continue;
    if (items[j].el.getAttribute('data-ts-line-start-open-gap') === '1') continue;
    if (items[j].el.getAttribute('data-ts-line-end-gap') === '1') continue;
    out.push(items[j].el);
  }

  if (opts.requireMinAdjustableGaps != null && out.length < opts.requireMinAdjustableGaps) {
    return [];
  }
  if (!omitGapEl) return out;

  var filtered = [];
  for (var k = 0; k < out.length; k++) {
    if (out[k] === omitGapEl) continue;
    filtered.push(out[k]);
  }
  return filtered;
}

// Use the last character of this candidate for both pulls and pushes.
// Only a real, settled line can also have trailing gaps to clear.
export function collectLineEndHangGaps(items, range, lastIdx, removedGaps) {
  if (!range || lastIdx < range.startIndex) return { interiorGaps: [], trailingGaps: [] };
  const interior = collectGapsBetween(items, range.startIndex, lastIdx, { omitLineStart: true });
  return {
    interiorGaps: removedGaps?.size ? interior.filter(gap => !removedGaps.has(gap)) : interior,
    trailingGaps: collectGapsBetween(items, lastIdx + 1, range.endIndex),
  };
}
