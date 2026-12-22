import { combinedUpright, outsideTextFlow } from '../../core/dom-util.js';
import { resolveJukugoName } from '../../core/jukugo.js';
import { isPunctuationChar } from '../../text/punctuation-rules.js';

const han = /\p{Script=Han}/u;
const squareScript = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Bopomofo}\u3005\uff10-\uff19\uff21-\uff3a\uff41-\uff5a]/u;
const westScript = /[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}0-9]/u;
const punctuation = /^[\u2000-\u206f\u3000-\u303f\ufe10-\ufe6f\uff01-\uff65]$/u;
const collapsible = /^[\t\n\f\r ]+$/;
const glue = /^[\u00a0\u202f\u2060\ufeff\u2011]$/u;
const textGroupTags = /^(CODE|KBD|SAMP)$/i;
const atomTags = /^(RUBY|IMG|VIDEO|CANVAS|SVG|MATH|INPUT|BUTTON|SELECT|TEXTAREA|IFRAME|OBJECT|EMBED)$/i;
const ignoredTags = /^(RT|RP|RTC|SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/i;
const graphemes = typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  : null;

function segments(text) {
  if (graphemes) return graphemes.segment(text);
  let index = 0;
  return Array.from(text, (segment) => {
    const result = { index, segment };
    index += segment.length;
    return result;
  });
}

function baseText(el) {
  // Even a detached clone can run a custom element's constructor.
  let text = '';
  for (const child of el.childNodes) {
    if (child.nodeType === 3) text += child.data;
    else if (child.nodeType === 1 && !ignoredTags.test(child.tagName)) text += baseText(child);
  }
  return text;
}

function orientation(style, vertical) {
  return vertical && style.writingMode.startsWith('vertical-') && style.textOrientation === 'upright';
}

// A lock protects the inside of a group. Its outer spacing still follows
// the text it contains, including Western words in code, kbd and samp.
function atomKind(text, css, vertical, combine) {
  if (combine) return 'square';
  if (squareScript.test(text)) return 'square';
  if (!westScript.test(text)) return 'atom';
  return orientation(css, vertical) ? 'square' : 'west';
}

function nowrap(style) {
  return style.textWrapMode === 'nowrap' || /^(nowrap|pre)$/.test(style.whiteSpace);
}

// The initial punctuation pass and paragraph collection must agree about
// which descendants own an independent inline layout.
export function independentInline(el, style, writingMode) {
  return atomTags.test(el.tagName) || textGroupTags.test(el.tagName) ||
    /^(inline-block|inline-flex|inline-grid|inline-table|inline (flow-root|flex|grid|table))/.test(style.display) ||
    nowrap(style) || combinedUpright(style) || style.writingMode !== writingMode || el.isContentEditable;
}

function languageOf(el) {
  const language = el.closest('[lang], [xml\\:lang]');
  return language ? language.getAttribute('lang') || language.getAttribute('xml:lang') || '' : '';
}

// A run of collapsible spaces and optional breaks is one boundary. Include
// its full source range, but only wrap actual whitespace in the spacing box.
function appendUnit(units, unit) {
  const previous = units[units.length - 1];
  if (unit.piece.lock && previous?.piece.lock === unit.piece.lock) {
    previous.end = unit.end;
    previous.parts.push(...unit.parts);
    if (unit.tabs) (previous.tabs ??= []).push(...unit.tabs);
    previous.piece.label += unit.piece.label;
    previous.isHan ||= unit.isHan;
    if (unit.kind === 'square' || previous.kind === 'atom') previous.kind = unit.kind;
    return;
  }
  if ((unit.kind !== 'space' && unit.kind !== 'wbr') ||
      (previous?.kind !== 'space' && previous?.kind !== 'wbr')) {
    units.push(unit);
    return;
  }
  previous.end = unit.end;
  previous.explicitBreak ||= previous.kind === 'wbr' || unit.kind === 'wbr';
  if (unit.kind === 'wbr') return;
  if (previous.kind === 'wbr') {
    previous.kind = 'space';
    previous.text = '';
    previous.piece = unit.piece;
    previous.parts = [];
  }
  previous.text += unit.text;
  for (const part of unit.parts) {
    const last = previous.parts.at(-1);
    if (last?.node === part.node && last.to === part.from) last.to = part.to;
    else previous.parts.push(part);
  }
}

export function collectSource(block, hangOptions) {
  const view = block.ownerDocument.defaultView;
  const css = view.getComputedStyle(block);
  const blockZoom = block.currentCSSZoom || 1;
  const scaleOf = el => (el.currentCSSZoom || 1) / blockZoom;
  const vertical = /^(vertical|sideways)-/.test(css.writingMode);
  if (nowrap(css) || css.direction === 'rtl' || /^(flex|grid|table)/.test(css.display) ||
      css.columnCount !== 'auto' || css.columnWidth !== 'auto' ||
      block.isContentEditable || (css.writingMode !== 'horizontal-tb' && !vertical)) return null;
  const generates = (el, pseudo) => {
    const content = view.getComputedStyle(el, pseudo).content;
    return content && content !== 'none' && content !== 'normal';
  };
  if (generates(block, '::before') || generates(block, '::after')) return null;

  let text = '';
  let unsupported = false;
  let measureAdvances = false;
  const pieces = [];
  const inline = [];
  const textGroups = [];
  const elements = [];
  const jukugo = resolveJukugoName(hangOptions).toLowerCase();
  // A child can explicitly restore wrapping inside a locked inline. Stop at
  // boundaries which own their own line breaks, including inline grids.
  function collectGroup(node, style) {
    if (node.isContentEditable || !/^(inline|contents)$/.test(style.display) || combinedUpright(style) ||
        style.writingMode !== css.writingMode || outsideTextFlow(style) || atomTags.test(node.tagName)) return;
    if (!nowrap(style)) textGroups.push(node);
    for (const child of node.children) collectGroup(child, view.getComputedStyle(child));
  }
  function append(node, parent, style, value, kind, label = value, lock, offset) {
    pieces.push({
      node, parent, style, kind, from: text.length, to: text.length + value.length,
      label, lock, offset, lang: languageOf(parent), vertical,
      // Inline dimensions use the block's CSS pixels. A marker next to an
      // atomic box belongs to its parent, while its em belongs to the box.
      em: (parseFloat(style.fontSize) || 16) * scaleOf(parent),
      scale: scaleOf(node.parentElement),
    });
    text += value;
  }
  // A nowrap inline still shares its parent's line boxes. Map each
  // unbreakable slice back to its exact text offsets, including any tabs.
  function lockedText(node, parent, style, lock) {
    const preserveBreaks = /^(preserve|preserve-breaks|break-spaces)$/.test(style.whiteSpaceCollapse);
    const runs = preserveBreaks ? node.data.split(/(\r\n|[\n\r\f])/) : [node.data];
    let offset = 0;
    for (const [i, value] of runs.entries()) {
      if (!value) continue;
      if (i % 2) append(node, parent, style, '\n', 'hard', value, null, offset);
      else append(node, parent, style, '\ufffc', atomKind(value, style, vertical, false), value, lock, offset);
      offset += value.length;
    }
  }
  function walk(el, style, lock) {
    for (const child of el.childNodes) {
      if (child.nodeType === 3 && child.length) {
        if (lock) lockedText(child, el, style, lock);
        else append(child, el, style, child.data, 'text');
        continue;
      }
      if (child.nodeType !== 1 || ignoredTags.test(child.tagName) || child.matches('.ts-gap')) continue;
      const computed = view.getComputedStyle(child);
      if (outsideTextFlow(computed)) {
        elements.push({ node: child, style: computed, omitted: true });
        continue;
      }
      if (lock && child.tagName === 'WBR') continue;
      if (child.tagName === 'BR' || child.tagName === 'WBR') {
        append(child, el, style, child.tagName === 'BR' ? '\n' : '\u200b', child.tagName.toLowerCase());
        continue;
      }
      if (computed.cssFloat !== 'none' || computed.direction === 'rtl' ||
          !/^(inline|contents|ruby)/.test(computed.display)) {
        unsupported = true;
        continue;
      }
      const combine = combinedUpright(computed);
      // A hard break or tab inside an inline-block belongs to the box.
      // Inside a plain code/nowrap run it belongs to the outer line.
      const atom = independentInline(child, computed, css.writingMode);
      const split = atom && /^(inline|contents)$/.test(computed.display) &&
        !combine && computed.writingMode === css.writingMode && child.tagName !== 'RUBY' &&
        (child.querySelector('br') || /[\t\n\r\f]/.test(child.textContent));
      const independent = atom && !split;
      if (split) measureAdvances = true;
      const entry = { node: child, style: computed, from: text.length, atomic: independent, scale: scaleOf(el) };
      elements.push(entry);
      if (independent) {
        const label = baseText(child);
        // These source groups share the paragraph's line boxes. The browser
        // may already have wrapped one between two lines before we start.
        if (textGroupTags.test(child.tagName) || nowrap(computed)) collectGroup(child, computed);
        // Measure a marked box as a whole. Interior punctuation must not
        // become a half-cell, hanging stop or gap of the outer line.
        if (child.tagName !== 'RUBY' && [...label].some(isPunctuationChar)) measureAdvances = true;
        append(child, child, computed, '\ufffc', atomKind(label, computed, vertical, combine), label, lock);
      } else {
        inline.push(child);
        walk(child, computed, lock || (split ? child : null));
      }
      entry.to = text.length;
    }
  }
  walk(block, css);
  if (unsupported || !pieces.length) return null;

  const units = [];
  let pi = 0;
  for (const { index, segment } of segments(text)) {
    const end = index + segment.length;
    while (pieces[pi].to <= index) pi++;
    const p = pieces[pi];
    const parts = [];
    for (let k = pi; k < pieces.length && pieces[k].from < end; k++) {
      const part = pieces[k];
      if (part.offset != null) {
        parts.push({ node: part.node, from: part.offset, to: part.offset + part.label.length, text: true, scale: part.scale });
      } else parts.push({
        node: part.node,
        from: Math.max(0, index - part.from),
        to: Math.min(end, part.to) - part.from,
        text: part.kind === 'text', scale: part.scale,
      });
    }
    const mode = p.style.whiteSpaceCollapse || 'collapse';
    let kind = p.kind;
    if (kind === 'text') {
      if (segment === '\u00ad') kind = 'soft';
      else if (segment === '\u200b') kind = 'wbr';
      else if (glue.test(segment)) kind = 'glue';
      else if (collapsible.test(segment)) {
        if (/\r|\n|\f/.test(segment) && mode !== 'collapse' && mode !== 'preserve-spaces') kind = 'hard';
        else kind = mode === 'collapse' || mode === 'preserve-breaks' ? 'space' : 'preserved';
      } else if (isPunctuationChar(segment)) kind = 'punct';
      else if (squareScript.test(segment)) kind = 'square';
      else if (westScript.test(segment)) kind = orientation(p.style, vertical) ? 'square' : 'west';
      else if (punctuation.test(segment)) kind = 'punct';
      else kind = 'symbol';
    }
    const isHan = kind === 'square' && han.test(p.kind === 'text' ? segment : p.label);
    const unit = { index, end, text: segment, kind, parts, piece: p, isHan };
    if (kind === 'preserved' && segment === '\t') unit.tabs = parts;
    if (p.offset != null && p.lock && (mode === 'preserve' || mode === 'break-spaces')) {
      for (const match of p.label.matchAll(/\t/g)) {
        const from = p.offset + match.index;
        (unit.tabs ??= []).push({ ...parts[0], from, to: from + 1 });
      }
    }
    appendUnit(units, unit);
  }
  return {
    text, units, inline, textGroups, elements, vertical, css, jukugo,
    breaks: new Map(), spacing: new Map(), measureAdvances,
  };
}
