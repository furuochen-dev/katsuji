/** 按禁则在标点外侧插入 ts-gap，把段落切成 char / gap 可遍历结构 */
import { getDocument, defaultRoot } from '../../env.js';
import { shouldSkipSegmenterParent } from '../../core/dom-util.js';
import { flattenParagraph } from '../../measure/paragraph-items.js';
import { independentInline } from '../paragraph/source.js';
import { gapInsertSide } from '../typeset-rules.js';
import { GAP_PAD, GAP_MAR, clearGapEdge } from '../../core/flow.js';
import { clearProgress, resetParagraph, typesetBlocks } from '../../core/paragraph-state.js';
import { applyPunctForElement, restorePunctFromConfig } from '../../core/punct-config.js';

function segmentable(root, blocks) {
  const view = getDocument(root)?.defaultView;
  const cache = new Map();
  function insideBox(el) {
    if (!el || !view || el === root || blocks.has(el) || !el.parentElement) return false;
    if (!cache.has(el)) {
      cache.set(el, insideBox(el.parentElement) ||
        independentInline(el, view.getComputedStyle(el), view.getComputedStyle(el.parentElement).writingMode));
    }
    return cache.get(el);
  }
  return el => !shouldSkipSegmenterParent(el) && !insideBox(el);
}

function collectTextNodes(root, blocks) {
  var list = [];
  var documentRef = getDocument(root);
  if (!documentRef || !root) return list;
  const accepts = segmentable(root, blocks);
  var walker = documentRef.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
  var node;
  while ((node = walker.nextNode())) {
    if (!accepts(node.parentElement)) continue;
    list.push(node);
  }
  return list;
}

const insertedGaps = new WeakSet();

function createGap(documentRef, before, half) {
  const gap = documentRef.createElement('span');
  insertedGaps.add(gap);
  gap.setAttribute('class', 'ts-gap');
  if (before) gap.setAttribute('data-ts-open-gap', '1');
  gap.setAttribute('style', GAP_PAD + ': 0');
  if (half) gap.setAttribute('data-ts-half-gap', '1');
  return gap;
}

function splitTextWithMarkers(text, documentRef) {
  var frag = documentRef.createDocumentFragment();
  var buf = '';
  for (var ch of text) {
    var side = gapInsertSide(ch);
    if (side === 'before' || side === 'both') {
      if (buf) {
        frag.appendChild(documentRef.createTextNode(buf));
        buf = '';
      }
      frag.appendChild(createGap(documentRef, true, side === 'both'));
    }
    buf += ch;
    if (side === 'after' || side === 'both') {
      frag.appendChild(documentRef.createTextNode(buf));
      frag.appendChild(createGap(documentRef, false, side === 'both'));
      buf = '';
    }
  }
  if (buf) frag.appendChild(documentRef.createTextNode(buf));
  return frag;
}

function processTextNode(textNode) {
  var text = textNode.nodeValue;
  if (!text) return;
  var parent = textNode.parentNode;
  if (!parent) return;
  applyPunctForElement(textNode.parentElement);
  var documentRef = getDocument(textNode);
  if (!documentRef) return;
  var frag = splitTextWithMarkers(text, documentRef);
  if (frag.childNodes.length === 1 && frag.firstChild.nodeType === Node.TEXT_NODE) return;
  parent.replaceChild(frag, textNode);
}

export function apply(root) {
  root = defaultRoot(root);
  if (!root) return;
  clearProgress(root);
  segment(root, typesetBlocks(root));
}

export function segment(root, paragraphs) {
  try {
    const blocks = new Set(paragraphs);
    for (const block of blocks) resetParagraph(block);
    // Punctuation settings or author text may have changed since apply().
    // Rebuild only the markers created by this engine.
    for (const gap of root.querySelectorAll('span.ts-gap')) {
      if (insertedGaps.has(gap)) gap.remove();
    }
    for (const node of collectTextNodes(root, blocks)) processTextNode(node);
  } finally {
    restorePunctFromConfig();
  }
}

export function resetGapStyles(block) {
  var spans = block.querySelectorAll('span.ts-gap');
  for (var i = 0; i < spans.length; i++) {
    clearGapEdge(spans[i]);
    spans[i].removeAttribute('data-ts-head-punct-trail');
    spans[i].removeAttribute('data-ts-line-start-open-gap');
    spans[i].removeAttribute('data-ts-line-end-gap');
  }
}

/** 清掉 hang / surplus 写在 gap 上的样式，保留 ts-gap 本身 */
export function resetAllGapStyles(block) {
  resetGapStyles(block);
  for (const gap of block.querySelectorAll('span.ts-gap')) {
    gap.style.removeProperty(GAP_MAR);
    if (gap.style.length === 1) gap.setAttribute('style', GAP_PAD + ': 0');
  }
}

// Work from the end so splitting a text node preserves all earlier offsets.
// A leading gap belongs to the following punctuation, a trailing one to the
// preceding punctuation. Both can occupy the same boundary, even across tags.
function restoreGap(node, offset, before, half) {
  const next = offset === 0 ? node : offset === node.length ? node.nextSibling : node.splitText(offset);
  const sibling = before ? next?.previousSibling : next;
  if (sibling && insertedGaps.has(sibling) && sibling.hasAttribute('data-ts-open-gap') === before) return;
  node.parentNode.insertBefore(createGap(node.ownerDocument, before, half), next);
}

/** 连写删掉的缝，拆半角盒之后补回去，下一轮才能再切 */
export function restoreMissingGaps(block) {
  if (!block) return;
  applyPunctForElement(block);
  const accepts = segmentable(block, new Set());
  const items = flattenParagraph(block);
  for (let i = items.length - 1; i >= 0; i--) {
    const { type, node, ch, offset } = items[i];
    if (type !== 'char') continue;
    const side = gapInsertSide(ch);
    if (!side || !accepts(node.parentElement)) continue;
    if (side !== 'before') restoreGap(node, offset + ch.length, false, side === 'both');
    if (side !== 'after') restoreGap(node, offset, true, side === 'both');
  }
}
