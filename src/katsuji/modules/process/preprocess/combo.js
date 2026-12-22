/** 组合符号：一对包一个半角盒；可调置中进居中半角并去双侧缝 */
import { defaultRoot } from '../../env.js';
import { flattenParagraph, findLineFirstCharIndices, lineItemBounds } from '../../measure/paragraph-items.js';
import {
  isolateText,
  wrapCharAsHalfPunct,
  wrapCharAsLineStartOpen,
  wrapCharAsCenterHang,
  charItemIsHalfPunctWrapped,
  charItemHalfPunctSpan,
} from '../../core/punct-wrap.js';
import { isInsideRuby } from '../../core/dom-util.js';
import { hasVerticalInlineAxis } from '../../core/flow.js';
import { applyPunctForElement, restorePunctFromConfig } from '../../core/punct-config.js';
import { isSpaceOnEdgeStart, isCenterStop, isCenterFixed, twoEmKeepRuns } from '../../text/punctuation-rules.js';
import {
  comboPairKind,
  comboAction,
  isLayoutWhitespace,
} from '../typeset-rules.js';

/** 只把「两字一体」成对绑在一起。按原节点从后往前拆，前面的偏移不变。 */
export function glueTwoEmKeepPairs(block, editor, items) {
  applyPunctForElement(block);
  let changed = false;
  let previous;
  for (const { type, node } of items || flattenParagraph(block)) {
    if (type !== 'char' || node === previous) continue;
    previous = node;
    const parent = node.parentElement;
    if (parent?.hasAttribute('data-ts-none-run') || isInsideRuby(parent)) continue;
    const runs = twoEmKeepRuns(node.data);
    for (const { start, end } of runs.reverse()) {
      const span = node.ownerDocument.createElement('span');
      span.setAttribute('data-ts-none-run', '1');
      span.style.whiteSpace = 'nowrap';
      const text = isolateText(node, start, end + 1, editor);
      text.before(span);
      span.appendChild(text);
      changed = true;
    }
  }
  return changed;
}

export function glueAdjacentNonePunct(block) {
  glueTwoEmKeepPairs(block);
}

function isCenterAlignChar(ch) {
  return isCenterStop(ch) || isCenterFixed(ch);
}

function wrapComboHalf(item) {
  if (!item || item.type !== 'char') return null;
  if (isCenterAlignChar(item.ch)) return wrapCharAsCenterHang(item) || null;
  if (isSpaceOnEdgeStart(item.ch)) return wrapCharAsLineStartOpen(item) || null;
  return wrapCharAsHalfPunct(item) || null;
}

function isOpenGapEl(el) {
  return !!(el && el.getAttribute && el.getAttribute('data-ts-open-gap') === '1');
}

function isLineStartOpenWrapped(item) {
  var span = charItemHalfPunctSpan(item);
  return !!(span && span.getAttribute('data-ts-line-start-open') === '1');
}

function removeGapEl(el) {
  if (el && el.parentNode) el.parentNode.removeChild(el);
}

function comboGaps(items, leftIdx, rightIdx, action) {
  if (action.drop === 'both') {
    var drop = [];
    var g;
    for (g = leftIdx + 1; g < rightIdx; g++) {
      if (items[g].type === 'gap') drop.push(items[g].el);
    }
    var tIdx = action.owner ? rightIdx : leftIdx;
    for (g = tIdx - 1; g >= 0; g--) {
      if (items[g].type === 'char') break;
      if (items[g].type === 'gap') {
        drop.push(items[g].el);
        break;
      }
    }
    for (g = tIdx + 1; g < items.length; g++) {
      if (items[g].type === 'char') break;
      if (items[g].type === 'gap') {
        drop.push(items[g].el);
        break;
      }
    }
    return Array.from(new Set(drop));
  }
  if (!action.drop) return [];
  const before = action.drop === 'before';
  for (let i = before ? rightIdx - 1 : leftIdx + 1; i > leftIdx && i < rightIdx; i += before ? -1 : 1) {
    if (items[i].type === 'gap' && isOpenGapEl(items[i].el) === before) return [items[i].el];
  }
  return [];
}

/**
 * 成对：通常包一个半角盒。置中对：朝内只包缝主字并省置中双侧缝；朝外只包置中。
 */
export function planComboPair(items, leftIdx, rightIdx) {
  if (leftIdx < 0 || rightIdx < 0) return null;
  var left = items[leftIdx];
  var right = items[rightIdx];
  if (!left || left.type !== 'char' || !right || right.type !== 'char') return null;
  var action = comboAction(left.ch, right.ch, charItemIsHalfPunctWrapped(left),
    charItemIsHalfPunctWrapped(right), isLineStartOpenWrapped(left));
  if (!action) return null;
  var target = action.target ? right : left;
  if (!target.node || !target.node.parentNode) return null;
  if (isInsideRuby(target.node.parentElement)) return null;
  return {
    targetIndex: target === left ? leftIdx : rightIdx,
    gaps: comboGaps(items, leftIdx, rightIdx, action),
  };
}

export function applyComboPair(items, leftIdx, rightIdx) {
  var plan = planComboPair(items, leftIdx, rightIdx);
  if (!plan) return null;
  var hit = wrapComboHalf(items[plan.targetIndex]);
  if (!hit) return null;
  for (var i = 0; i < plan.gaps.length; i++) removeGapEl(plan.gaps[i]);
  return hit;
}

/** 压入：接缝 + 串内成对都先收。还没折上来也收，折行器才能看见少的 0.5em。 */
export function applyComboPairsOnPullRun(items, lastIdx, pullIdxs) {
  var applied = [];
  if (lastIdx >= 0 && pullIdxs && pullIdxs[0] != null) {
    var junction = applyComboPair(items, lastIdx, pullIdxs[0]);
    if (junction) applied.push(junction);
  }
  if (!pullIdxs) return applied;
  for (var i = 0; i < pullIdxs.length - 1; i++) {
    var a = pullIdxs[i];
    var b = pullIdxs[i + 1];
    if (a == null || b == null) continue;
    var hit = applyComboPair(items, a, b);
    if (hit) applied.push(hit);
  }
  return applied;
}

function significantCharIndicesInRange(items, startIndex, endIndex) {
  var out = [];
  for (var i = startIndex; i <= endIndex && i < items.length; i++) {
    if (items[i].type !== 'char') continue;
    if (isLayoutWhitespace(items[i].ch)) continue;
    out.push(i);
  }
  return out;
}

/** 只看本行。一次只收一对，调用方再扫。 */
export function applyComboSymbolsOnLine(layout, L) {
  if (!layout || L < 0 || L >= layout.heads.length) return [];
  var items = layout.items;
  var range = lineItemBounds(items, layout.heads, L);
  var chars = significantCharIndicesInRange(items, range.startIndex, range.endIndex);
  for (var c = 0; c < chars.length - 1; c++) {
    var pi = chars[c];
    var ni = chars[c + 1];
    if (!comboPairKind(items[pi].ch, items[ni].ch)) continue;
    var hit = applyComboPair(items, pi, ni);
    if (hit) return [hit];
  }
  return [];
}

export function applyComboSymbolsBlock(block, limit) {
  applyPunctForElement(block);
  glueTwoEmKeepPairs(block);
  void block.offsetHeight;
  var applied = [];
  var guard = 0;
  while (guard++ < 64) {
    var items = flattenParagraph(block);
    var heads = findLineFirstCharIndices(items, hasVerticalInlineAxis(block));
    if (!heads.length) {
      for (var j = 0; j < items.length; j++) {
        if (items[j].type === 'char') {
          heads = [j];
          break;
        }
      }
      if (!heads.length) return applied;
    }
    var layout = { items: items, heads: heads };
    var found = false;
    for (var L = 0; L < layout.heads.length; L++) {
      var more = applyComboSymbolsOnLine(layout, L);
      if (!more.length) continue;
      for (var i = 0; i < more.length; i++) {
        applied.push(more[i]);
        if (limit != null && applied.length >= limit) return applied;
      }
      found = true;
      break;
    }
    if (!found) break;
  }
  return applied;
}

export function applyComboSymbols(root) {
  root = defaultRoot(root);
  if (!root) return;
  var blocks = root.querySelectorAll('p, h1, h2, h3, h4, h5, h6, li');
  for (var b = 0; b < blocks.length; b++) {
    var block = blocks[b];
    if (block.closest && block.closest('script, style, textarea, noscript, pre, code')) continue;
    applyComboSymbolsBlock(block);
  }
  restorePunctFromConfig();
}
