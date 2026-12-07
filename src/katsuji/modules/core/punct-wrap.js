/** 半角标点 span：包/拆 ts-half-punct、ts-line-end-half */
import { getDocument } from '../env.js';
import { isInsideRuby } from './dom-util.js';
import { isHalfPunct, isCenterStop } from '../text/punctuation-rules.js';
import { isHangable } from '../process/typeset-rules.js';
import { applyHalfBoxStyle, setHangEnd, setHangStart, setInlineShift } from './flow.js';

function unwrapHalfSpansInBlock(block, selector) {
  var halfs = block.querySelectorAll(selector);
  for (var i = 0; i < halfs.length; i++) {
    var span = halfs[i];
    var parent = span.parentNode;
    if (!parent) continue;
    var text = span.textContent || '';
    if (!text) {
      parent.removeChild(span);
      continue;
    }
    parent.replaceChild(span.ownerDocument.createTextNode(text), span);
  }
}

function unwrapNamedWraps(block, selector) {
  var wraps = block.querySelectorAll(selector);
  for (var i = 0; i < wraps.length; i++) {
    var wrap = wraps[i];
    var parent = wrap.parentNode;
    if (!parent) continue;
    while (wrap.firstChild) parent.insertBefore(wrap.firstChild, wrap);
    parent.removeChild(wrap);
  }
}

export function unwrapHalfPunctInBlock(block) {
  unwrapHalfSpansInBlock(block, 'span.ts-half-punct, span.ts-line-end-half');
  unwrapNamedWraps(block, 'span[data-ts-line-start-nowrap]');
}

export function unwrapHalfSpan(span) {
  if (!span || !span.parentNode) return;
  var parent = span.parentNode;
  var text = span.textContent || '';
  if (!text) {
    parent.removeChild(span);
    return;
  }
  parent.replaceChild(span.ownerDocument.createTextNode(text), span);
}

export function unwrapNoneRuns(block) {
  unwrapNamedWraps(block, 'span[data-ts-none-run]');
}

function applyLineStartNowrapStyle(wrap) {
  if (!wrap) return wrap;
  wrap.style.display = 'inline-block';
  wrap.style.whiteSpace = 'nowrap';
  wrap.style.textIndent = '0';
  wrap.style.verticalAlign = 'baseline';
  return wrap;
}

function nowrapHasFollowingChar(wrap) {
  if (!wrap) return false;
  var kids = wrap.childNodes;
  for (var i = 0; i < kids.length; i++) {
    var k = kids[i];
    if (k.nodeType === 1 && k.getAttribute && k.getAttribute('data-ts-line-start-open') === '1') continue;
    if (k.nodeType === 1 && k.classList && k.classList.contains('ts-gap')) continue;
    if (k.nodeType === 3 && !(k.nodeValue || '').replace(/\s/g, '')) continue;
    if (k.nodeType === 3 && k.nodeValue) return true;
    if (k.nodeType === 1) return true;
  }
  return false;
}

function appendFollowingCharToNowrap(wrap, doc) {
  var n = wrap.nextSibling;
  while (n && n.classList && n.classList.contains('ts-gap')) n = n.nextSibling;
  if (!n) return false;
  var text = n.textContent || '';
  var ch = text && String.fromCodePoint(text.codePointAt(0));
  var singleText = n.nodeType === 3 && ch;
  var atomicElement = n.nodeType === 1 && n.tagName !== 'BR' &&
    !n.hasAttribute('data-ts-line-start-nowrap') &&
    (n.tagName === 'RUBY' || n.hasAttribute('data-ts-none-run') || (ch && text.length === ch.length));
  if (!singleText && !atomicElement) return false;

  while (wrap.nextSibling !== n) wrap.appendChild(wrap.nextSibling);
  if (singleText && text.length > ch.length) {
    wrap.appendChild(doc.createTextNode(ch));
    n.nodeValue = text.slice(ch.length);
  } else {
    wrap.appendChild(n);
  }
  return true;
}

/** 和后面第一个字绑进 inline-block：0 宽左挂盒不能单独被软折抽回上一行 */
export function glueLineStartOpenToNext(charEl) {
  if (!charEl || !charEl.parentNode) return null;
  var doc = charEl.ownerDocument || getDocument(charEl);
  if (!doc) return null;
  var wrap = charEl.parentElement;
  if (wrap && wrap.getAttribute('data-ts-line-start-nowrap') === '1') {
    applyLineStartNowrapStyle(wrap);
    return nowrapHasFollowingChar(wrap) || appendFollowingCharToNowrap(wrap, doc) ? wrap : null;
  }
  wrap = doc.createElement('span');
  wrap.setAttribute('data-ts-line-start-nowrap', '1');
  applyLineStartNowrapStyle(wrap);
  charEl.parentNode.insertBefore(wrap, charEl);
  wrap.appendChild(charEl);
  if (appendFollowingCharToNowrap(wrap, doc)) return wrap;
  wrap.parentNode.replaceChild(charEl, wrap);
  return null;
}

function wrapCharInHalfSpan(item, className, dataAttr) {
  if (!item || item.type !== 'char') return false;
  var node = item.node;
  var offset = item.offset;
  var ch = item.ch;
  if (!node || !node.parentNode) return false;
  if (isInsideRuby(node.parentElement)) return false;
  if (closestNamedSpan(node, className)) return false;

  var doc = getDocument(node);
  if (!doc) return false;
  var span = doc.createElement('span');
  span.setAttribute('class', className);
  span.setAttribute(dataAttr, '1');
  span.textContent = ch;

  var tv = node.nodeValue;
  if (tv.length === ch.length && offset === 0) {
    node.parentNode.replaceChild(span, node);
    return span;
  }
  if (offset < 0 || offset >= tv.length) return false;
  var before = tv.slice(0, offset);
  var after = tv.slice(offset + ch.length);
  var frag = doc.createDocumentFragment();
  if (before) frag.appendChild(doc.createTextNode(before));
  frag.appendChild(span);
  if (after) frag.appendChild(doc.createTextNode(after));
  node.parentNode.replaceChild(frag, node);
  return span;
}

export function protrudeHalfPunctEnd(span) {
  if (!span) return span;
  setHangEnd(span);
  span.setAttribute('data-ts-hang-end', '1');
  return span;
}

export function protrudeHalfPunctStart(span) {
  if (!span) return span;
  setHangStart(span);
  span.setAttribute('data-ts-hang-start', '1');
  return span;
}

export function wrapCharAsHalfPunct(item) {
  var span = wrapCharInHalfSpan(item, 'ts-half-punct', 'data-ts-half-punct');
  return span ? applyHalfBoxStyle(span) : span;
}

function isLayoutWhitespace(ch) {
  return ch === '\n' || ch === '\r' || ch === ' ' || ch === '\t' || ch === '\u00a0' || ch === '\u3000';
}

/**
 * 行尾连续 `后有空` 里优先包 `」` 等闭括，否则包最后一个。
 * 推出整字宽时若只动缝、不收行尾 `」`，剩半格会溢出，浏览器再把 `」` 和前一个字一起折走。
 */
export function wrapTrailingAfterPunctOnLine(items, startIndex, endExcl) {
  var last = -1;
  var closer = -1;
  for (var i = Math.min(endExcl, items.length) - 1; i >= startIndex; i--) {
    if (items[i].type !== 'char') continue;
    var ch = items[i].ch;
    if (isLayoutWhitespace(ch)) continue;
    if (!isHalfPunct(ch)) break;
    if (last < 0) last = i;
    if ('」』）】｝〉》)]}'.indexOf(ch) !== -1) closer = i;
  }
  var target = closer >= 0 ? closer : last;
  if (target < 0 || charItemIsHalfPunctWrapped(items[target])) return null;
  return wrapCharAsHalfPunct(items[target]) || null;
}

/** 行首开括号：0.5em 盒与行尾半角相同；里边只拉 margin，露出右边的墨 */
/** 挂置中点号：0.5em 盒，字居中，再由调用方推出 0.5em */
export function wrapCharAsCenterHang(item) {
  var span = wrapCharInHalfSpan(item, 'ts-half-punct', 'data-ts-center-hang');
  if (!span) return span;
  applyHalfBoxStyle(span);
  var inner = span.ownerDocument.createElement('span');
  inner.setAttribute('data-ts-center-hang-glyph', '1');
  setInlineShift(inner, -0.25);
  inner.textContent = span.textContent;
  span.textContent = '';
  span.appendChild(inner);
  return span;
}

export function wrapLineEndPunct(item, hangRight) {
  if (!item || item.type !== 'char') return null;
  var existing = charItemHalfPunctSpan(item);
  if (existing) return existing;
  if (isCenterStop(item.ch)) return wrapCharAsCenterHang(item) || null;
  if (isHangable(item.ch, hangRight) || isHalfPunct(item.ch)) {
    return wrapCharAsHalfPunct(item) || null;
  }
  return null;
}

export function wrapCharAsLineStartOpen(item) {
  var span = wrapCharInHalfSpan(item, 'ts-half-punct', 'data-ts-line-start-open');
  if (!span) return span;
  applyHalfBoxStyle(span);
  var inner = span.ownerDocument.createElement('span');
  inner.setAttribute('data-ts-line-start-open-glyph', '1');
  setInlineShift(inner, -0.5);
  inner.textContent = span.textContent;
  span.textContent = '';
  span.appendChild(inner);
  return span;
}

function closestNamedSpan(node, className) {
  var el = node && node.parentElement;
  while (el) {
    if (el.classList && el.classList.contains(className)) return el;
    el = el.parentElement;
  }
  return null;
}

export function charItemHalfPunctSpan(item) {
  if (!item || item.type !== 'char') return null;
  return closestNamedSpan(item.node, 'ts-half-punct');
}

export function charItemIsHalfPunctWrapped(item) {
  return !!charItemHalfPunctSpan(item);
}
