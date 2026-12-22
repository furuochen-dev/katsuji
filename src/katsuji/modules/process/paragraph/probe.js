/** 隔离候选 DOM，按真实字形、作者样式、行边编辑及断字符量行。 */
import { jukugoRuns, mergeJukugoRubies } from '../../core/jukugo.js';
import {
  cloneProbeElement, copyLine, hasCustomDescendants, inlineProperties, isCustomElement, metricProperties,
} from '../../core/probe-dom.js';
import { endAction } from '../typeset-rules.js';
import { gapStyle, punctStyle } from './boxes.js';
import {
  blockInset, clonesDecoration, inlineEnd, inlineStart, inlineWidth, layoutScale, sourceRange, span, visualMarker,
} from './dom.js';
import { fitIsolatedReadings, isolateRubies, outerRubies, wrapsRubyUnderNowrap } from './ruby.js';
import { halfWidth, lineRecipe, shiftOf } from './recipe.js';
import { createWidthIndex, measureTextRows } from './width-index.js';

const sideProperties = ['margin-inline-', 'padding-inline-', 'border-inline-'];
const replacedContent = /^(IMG|VIDEO|CANVAS|SVG|MATH|INPUT|BUTTON|SELECT|TEXTAREA|IFRAME|OBJECT|EMBED)$/i;
const pseudoProperties = [...inlineProperties, 'box-sizing', 'inline-size', 'block-size'];

function snapshot(css, properties) {
  return properties.map((name) => [name, css.getPropertyValue(name)]).filter((entry) => entry[1]);
}

function setProbeProperties(style, properties) {
  for (const [name, value] of properties) style.setProperty(name, value, 'important');
}

function borderBoxSize(element, css) {
  const size = (axis, start, end) => {
    const value = parseFloat(css[axis]);
    if (!Number.isFinite(value)) return axis === 'width' ? element.offsetWidth : element.offsetHeight;
    if (css.boxSizing === 'border-box') return value;
    return value + parseFloat(css['padding' + start]) + parseFloat(css['padding' + end]) +
      parseFloat(css['border' + start + 'Width']) + parseFloat(css['border' + end + 'Width']);
  };
  const rect = element.getBoundingClientRect();
  if (css.transform === 'none' && css.rotate === 'none' && css.scale === 'none' && css.translate === 'none') {
    const zoom = element.currentCSSZoom || 1;
    return { width: rect.width / zoom, height: rect.height / zoom };
  }
  return { width: size('width', 'Left', 'Right'), height: size('height', 'Top', 'Bottom') };
}

export function prepareProbeStyles(blockElement, source, editor) {
  const block = snapshot(source.css, [...metricProperties, 'zoom']);
  const indices = hasCustomDescendants(blockElement) ? new Map() : null;
  const reference = editor.document.createElement('span').style;
  const template = (css, properties) => {
    reference.cssText = '';
    setProbeProperties(reference, snapshot(css, properties));
    return reference.cssText;
  };
  const elements = source.elements.map((entry, index) => {
    if (indices) indices.set(entry.node, index);
    else editor.attribute(entry.node, 'data-ts-plan-probe-style', String(index));
    if (entry.omitted) return entry;
    const surrogate = replacedContent.test(entry.node.tagName) || (entry.atomic &&
      (isCustomElement(entry.node) ||
        /^(inline-block|inline-flex|inline-grid|inline-table|inline (flow-root|flex|grid|table))/.test(entry.style.display)));
    const pseudoelements = [];
    if (!entry.atomic) {
      for (const side of ['before', 'after']) {
        const css = editor.document.defaultView.getComputedStyle(entry.node, '::' + side);
        if (css.display !== 'none' && !/^(normal|none)$/.test(css.content)) {
          pseudoelements.push({ side, content: css.content, metrics: template(css, pseudoProperties) });
        }
      }
    }
    return {
      ...entry, size: surrogate ? borderBoxSize(entry.node, entry.style) : null,
      slice: !clonesDecoration(entry.style),
      metrics: template(entry.style, inlineProperties), pseudoelements,
    };
  });
  const cloneElement = indices && ((element) => {
    const copy = cloneProbeElement(element);
    if (indices.has(element)) copy.dataset.tsPlanProbeStyle = indices.get(element);
    return copy;
  });
  const rubyIndices = new Map();
  elements.forEach(({ node }, i) => {
    if (node.localName === 'ruby') rubyIndices.set(node, i);
  });
  if (rubyIndices.size) source.isolateRuby ||= wrapsRubyUnderNowrap(editor.document);
  return { block, elements, cloneElement, rubyIndices, isolateRuby: source.isolateRuby };
}

function applyProbeStyles(probe, styles, from, to, runs) {
  for (const node of probe.querySelectorAll('[data-ts-plan-probe-style]')) {
    const entry = styles.elements[Number(node.dataset.tsPlanProbeStyle)];
    if (entry.omitted) {
      node.remove();
      continue;
    }
    // Once the original bases move under a combined ruby, their inherited
    // font can change. Let the copies inherit from that same new parent.
    if (node.localName === 'ruby' && runs.some(run => run.includes(entry.node))) continue;
    let el = node;
    if (entry.size) {
      el = probe.ownerDocument.createElement('span');
      node.replaceWith(el);
    }
    el.style.cssText += ' ' + entry.metrics;
    if (entry.size) {
      el.style.setProperty('display', 'inline-block', 'important');
      el.style.setProperty('width', entry.size.width + 'px', 'important');
      el.style.setProperty('height', entry.size.height + 'px', 'important');
      el.style.setProperty('box-sizing', 'border-box', 'important');
    }
    if (!entry.atomic && entry.slice) {
      for (const [side, sliced] of [['start', from > entry.from], ['end', to < entry.to]]) {
        if (!sliced) continue;
        for (const property of sideProperties) {
          const name = property + side + (property.startsWith('border') ? '-width' : '');
          el.style.setProperty(name, '0', 'important');
        }
      }
    }
    if (entry.pseudoelements.length) {
      el.setAttribute('data-ts-plan-probe-has-generated', '');
      for (const { side, content, metrics } of entry.pseudoelements) {
        if (side === 'before' ? from > entry.from : to < entry.to) continue;
        const generated = span(probe.ownerDocument, 'data-ts-plan-probe-generated');
        generated.style.cssText = metrics;
        generated.style.setProperty('--ts-plan-probe-content', content, 'important');
        if (side === 'before') el.prepend(generated);
        else el.append(generated);
      }
    }
  }
  for (const el of probe.querySelectorAll('script,style,link,iframe,object,embed,video,audio,template,noscript')) {
    el.remove();
  }
}

function appendHyphen(block, probe, range, glyph) {
  // copyLine preserves the path to the end of the range. Follow it
  // before replacing elements or adding generated content. Descending
  // to the last text node could put the glyph inside a ruby or a cell.
  let parent = range.endContainer;
  if (parent.nodeType === 3) parent = parent.parentElement;
  let copy = probe;
  while (parent !== block) {
    parent = parent.parentElement;
    copy = copy.lastChild;
  }
  copy.append(visualMarker(probe.ownerDocument, 'data-ts-plan-hyphen', glyph));
}

// Compare two complete shapes, e.g. "AV," and "AV". A one-glyph Range can
// include the wrong side of a kern pair and round both edges outwards.
function withoutEdge(candidate, mark, atStart, hyphen = false) {
  if (!mark && !hyphen) return null;
  // The candidate has already had custom elements replaced by surrogates.
  const probe = candidate.cloneNode(true);
  const document = candidate.ownerDocument;
  const { Node } = document.defaultView;
  let edge;
  if (hyphen) {
    edge = probe.querySelector('[data-ts-plan-hyphen]');
  } else {
    const walker = document.createTreeWalker(probe, 4);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (!node.length || node.parentElement.closest('[data-ts-plan-gap]')) continue;
      edge = node;
      if (atStart) break;
    }
  }
  if (!edge) return null;
  const outside = atStart ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING;
  for (const generated of probe.querySelectorAll('[data-ts-plan-probe-generated]')) {
    if (edge.compareDocumentPosition(generated) & outside) return null;
  }
  if (hyphen) {
    edge.remove();
  } else {
    const offset = atStart ? 0 : edge.length - mark.length;
    if (edge.data.slice(offset, offset + mark.length) !== mark) return null;
    edge.deleteData(offset, mark.length);
  }
  return probe;
}

function makeProbe(block, template, range, recipe, glyph, styles, from, to) {
  const probe = template.cloneNode(false);
  // A slice of one bare text node has no inline boxes to clone, style
  // or edit. Let the browser shape the complete candidate as usual.
  const text = range.startContainer;
  if (!glyph && text.nodeType === 3 && text === range.endContainer && text.parentNode === block) {
    probe.textContent = text.data.slice(range.startOffset, range.endOffset);
    return probe;
  }
  probe.appendChild(copyLine(range, block, styles.cloneElement));
  if (glyph) appendHyphen(block, probe, range, glyph);
  applyProbeStyles(probe, styles, from, to, recipe.runs);
  for (const run of recipe.runs) {
    const copies = run.map(node => probe.querySelector('[data-ts-plan-probe-style="' + styles.rubyIndices.get(node) + '"]'));
    if (!copies.every(node => node?.localName === 'ruby')) continue;
    mergeJukugoRubies(copies, recipe.jukugo, true);
  }
  for (const edit of recipe.edited.values()) {
    const el = probe.querySelector('[data-ts-plan-punct="' + edit.punct.index + '"]');
    if (el) punctStyle(el, edit.width, edit.shift, edit.punct.scale);
  }
  for (const gap of recipe.gaps) {
    if (gap.punct) {
      // Short lines have no break marker for settleRenderedFit. Match
      // the uncompressed width applyFit will write, including CSS zoom
      // rounding, which can differ from max-content by a layout tick.
      if (recipe.terminal) {
        const el = probe.querySelector('[data-ts-plan-punct="' + gap.punct.index + '"]');
        if (el) punctStyle(el, gap.punct.width, 0, gap.punct.scale);
      }
      continue;
    }
    if (!gap.boxes.length) continue;
    const el = probe.querySelector('[data-ts-plan-gap="' + gap.index + '"]');
    if (el) gapStyle(el, gap.width, gap.width, gap.scale);
  }
  return probe;
}

// A half cell with an odd number of full-width layout steps can round
// up while the available measure rounds down. Use the other nearest
// step only when it makes the candidate fit. Never reduce an exact half.
function fitRoundedHalves(probe, item, excess, vertical, zoom, scale) {
  if (excess <= 0 || !item.edited.size || item.firstTab >= 0) return 0;
  const shrink = item.gaps.reduce((sum, gap) => sum + gap.shrink, 0);
  const needed = Math.round((excess - shrink) * scale);
  if (needed <= 0 || needed > item.edited.size) return 0;
  const edits = [];
  for (const edit of item.edited.values()) {
    const { punct } = edit;
    if (punct.verticalGlyph || edit.width !== halfWidth(punct)) continue;
    const steps = Math.round(punct.width * scale);
    if (steps % 2 === 0) continue;
    const cell = probe.querySelector('[data-ts-plan-punct="' + punct.index + '"]');
    if (!cell) continue;
    const actual = inlineWidth(cell.getBoundingClientRect(), vertical) / zoom;
    if (Math.round(actual * scale) !== (steps + 1) / 2) continue;
    edits.push({ edit, width: (steps - 1) / 2 / scale });
    if (edits.length === needed) break;
  }
  if (edits.length !== needed) return 0;
  for (const { edit, width } of edits) {
    edit.width = width;
    edit.shift = shiftOf(edit.punct, edit.punct.width - width);
  }
  return needed / scale;
}

function nonnegativeStyle(css) {
  const negative = (name) => parseFloat(css.getPropertyValue(name)) < 0;
  return !negative('letter-spacing') && !negative('word-spacing') && css.textTransform === 'none';
}

function measureAnchors(source, boxes, section, zoom) {
  const { units, css, elements } = source;
  if (!nonnegativeStyle(css) || units.slice(section.start, section.end).some(u => u.kind === 'preserved' || u.tabs)) {
    return null;
  }
  const view = units[section.start]?.piece.node.ownerDocument.defaultView;
  if (!view) return null;
  for (const entry of elements) {
    if (entry.omitted || entry.from >= units[section.end - 1]?.end || entry.to <= units[section.start]?.index) continue;
    const { style, node } = entry;
    if (entry.atomic || !nonnegativeStyle(style) || style.position !== 'static' || style.transform !== 'none' ||
        parseFloat(style.marginInlineStart) < 0 || parseFloat(style.marginInlineEnd) < 0 ||
        ['::before', '::after'].some((side) => !/^(normal|none)$/.test(view.getComputedStyle(node, side).content))) {
      return null;
    }
  }
  const anchors = [];
  // Word spaces are inline text. The run between two independent boxes
  // includes their natural width, so subtract their available shrink once.
  let wordShrink = 0;
  function anchor(index, first, last, width, gap) {
    const a = first.getBoundingClientRect();
    const b = last.getBoundingClientRect();
    anchors.push({ index, wordShrink, before: inlineStart(a, css.writingMode), after: inlineEnd(b, css.writingMode), width, gap });
  }
  // A retained pair of inline-blocks isolates the intervening text from both candidate
  // edges. Its advance is unchanged by shaping at the edges or resizing either box.
  for (let i = section.start + 1; i < section.end; i++) {
    const gap = boxes.gaps.get(i);
    if (gap?.boxes.length && (!gap.space || i >= section.start + 2)) {
      if (gap.type === 'word') wordShrink += gap.shrink;
      else {
        const minimum = gap.type === 'script' || gap.type === 'number' ? gap.width - gap.shrink : 0;
        anchor(i, gap.boxes[0], gap.boxes[gap.boxes.length - 1], minimum, gap);
      }
    }
    const punct = boxes.punctuation.get(i);
    if (punct) anchor(i, punct.el, punct.el, halfWidth(punct));
  }
  if (anchors.length < 2) return { anchors };
  const prefix = [0];
  for (let i = 1; i < anchors.length; i++) {
    const previous = anchors[i - 1];
    const advance = (anchors[i].before - previous.after) / zoom - (anchors[i].wordShrink - previous.wordShrink);
    if (advance < -0.03) return null;
    prefix.push(prefix[i - 1] + Math.max(0, advance + previous.width - 0.03));
  }
  const before = (index) => {
    let lo = 0;
    let hi = anchors.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (anchors[mid].index < index) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const lowerBound = (start, end) => {
    const left = before(start.nextVisibleStart + 2);
    const right = before(end.visibleEnd - 1) - 1;
    if (left >= right) return 0;
    return Math.max(0, prefix[right] - prefix[left] - anchors[left].width);
  };
  return { anchors, lowerBound };
}

const probeGeometry = [
  ['position', 'absolute'], ['visibility', 'hidden'], ['pointer-events', 'none'],
  ['inset', '0 auto auto 0'], ['display', 'block'], ['inline-size', 'max-content'],
  ['min-inline-size', '0'], ['max-inline-size', 'none'], ['block-size', 'auto'],
  ['box-sizing', 'content-box'], ['margin', '0'], ['padding', '0'], ['border', '0'],
  ['text-align', 'start'], ['text-align-last', 'start'], ['text-indent', '0'],
  ['overflow', 'visible'], ['transform', 'none'],
];

function uniformLineStyle(block) {
  const view = block.ownerDocument.defaultView;
  const normal = view.getComputedStyle(block);
  // The block may be an isolated bidi paragraph. Its pseudo-elements
  // default to normal even when every glyph has the same style.
  if (!['normal', 'isolate'].includes(normal.unicodeBidi)) return false;
  for (const pseudo of ['::first-line', '::first-letter']) {
    const css = view.getComputedStyle(block, pseudo);
    for (const name of metricProperties) {
      if (name !== 'unicode-bidi' && css.getPropertyValue(name) !== normal.getPropertyValue(name)) return false;
    }
    if (pseudo === '::first-letter') {
      if (css.float !== 'none') return false;
      for (const side of ['start', 'end']) {
        if (parseFloat(css.getPropertyValue('margin-inline-' + side)) ||
            parseFloat(css.getPropertyValue('padding-inline-' + side)) ||
            parseFloat(css.getPropertyValue('border-inline-' + side + '-width'))) return false;
      }
    }
  }
  return true;
}

// Shape each prospective overflow independently on its own hard line.
// The cell estimate selects the batch. No estimate enters the score.
function plainOverflows(block, template, source, boxes, zoom, start, ends, target, uniform) {
  const from = start.nextVisibleStart;
  const { units, vertical, css } = source;
  const first = units[from];
  if (!first?.isHan || first.piece.kind !== 'text' || first.piece.parent !== block ||
      source.relativeOffset || css.textTransform !== 'none') return;
  const em = first.piece.em;
  const cell = em + (parseFloat(css.letterSpacing) || 0);
  const guard = Math.max(em, 2 / zoom);
  if (!(cell > 0) || (ends.at(-1)?.visibleEnd - from) * cell <= target + guard) return;
  let to = from;
  while (to < units.length) {
    const u = units[to];
    if (u.piece !== first.piece || u.parts.length !== 1 || !/^\p{Unified_Ideograph}$/u.test(u.text) ||
        u.endOffset || (to > from && boxes.gaps.has(to) && boxes.gaps.get(to).type !== 'han')) break;
    to++;
  }
  const candidates = ends.filter(end => !end.glyph && end.visibleEnd <= to &&
    (end.visibleEnd - from) * cell > target + guard);
  if (candidates.length < 2 || !uniform()) return;
  const rejected = new Set();
  const textFor = end => source.text.slice(first.index, units[end.visibleEnd - 1].end);
  measureTextRows(block, template, vertical, zoom, candidates, textFor, (begin, widths) => {
    // Even a fixed-pitch fallback font need not advance by exactly 1em.
    // Calibrate on the longest run, allowing one pixel of Range rounding.
    const last = candidates[begin + widths.length - 1];
    const advance = widths.at(-1) / (last.visibleEnd - from);
    if (widths.some((width, j) => Math.abs(width - (candidates[begin + j].visibleEnd - from) * advance) > 1 / zoom)) return;
    widths.forEach((width, j) => {
      if (width > target + guard) rejected.add(candidates[begin + j]);
    });
  });
  return rejected;
}

function probeTemplate(block, properties) {
  const template = cloneProbeElement(block);
  template.setAttribute('data-ts-plan-probe', '');
  template.removeAttribute('style');
  for (let i = 0; i < block.style.length; i++) {
    const name = block.style[i];
    if (name.startsWith('--')) {
      template.style.setProperty(name, block.style.getPropertyValue(name), block.style.getPropertyPriority(name));
    }
  }
  setProbeProperties(template.style, properties);
  setProbeProperties(template.style, probeGeometry);
  return template;
}

// A native reading may extend over a neighbour. A tab can stop at a
// different position from the one suggested by max-content. In both cases
// use the actual end of the inline run. A final native ruby is its own edge.
function endOfProbe(probe, isolated) {
  if (!isolated && probe.lastChild?.localName === 'ruby') return probe.lastChild;
  const edge = probe.ownerDocument.createElement('span');
  edge.style.cssText = 'all:unset!important;display:inline!important';
  probe.append(edge);
  return edge;
}

function probeAdvance(probe, geometry, source, zoom) {
  const rect = probe.getBoundingClientRect();
  const edge = geometry?.edge;
  const end = edge?.getClientRects()[0];
  const origin = geometry?.origin || 0;
  if (end) {
    const mode = source.css.writingMode;
    const margin = edge.localName === 'ruby'
      ? parseFloat(edge.ownerDocument.defaultView.getComputedStyle(edge).marginInlineEnd) * (edge.currentCSSZoom || 1) : 0;
    const width = inlineEnd(end, mode) + margin - inlineStart(rect, mode);
    if (width > 0) return width / zoom - origin;
  }
  return inlineWidth(rect, source.vertical) / zoom - origin;
}

export function createLineMeasurer({
  block, source, boxes, editor, hanging, alignment, indentAt, firstStart, styles, section,
}) {
  const { units } = source;
  let tabInset;
  const gutter = (parseFloat(source.css.fontSize) || 16) / 2;
  const scale = layoutScale(editor.document) * editor.zoom;
  const template = probeTemplate(block, styles.block);
  const range = editor.document.createRange();
  const cache = new Map();
  const widths = new Map();
  const key = (start, end) => start.index + ':' + end.index + ':' + end.type;
  function prepare(start, end) {
    const id = key(start, end);
    if (cache.has(id)) return cache.get(id);
    const from = start.nextVisibleStart;
    const to = end.visibleEnd;
    if (from >= to) return { width: 0, gaps: [], edited: new Map() };
    const first = start === firstStart;
    const em = units[from].piece.em;
    const terminal = end.type === 'end' || end.type === 'hard';
    const saved = widths.get(id);
    const recipe = lineRecipe(units, boxes, from, to, hanging, first, indentAt(start) / em, gutter,
      { terminal: terminal && !saved?.pulledStop, hyphen: end.glyph });
    recipe.jukugo = source.jukugo;
    recipe.runs = !terminal && styles.rubyIndices.size
      ? jukugoRuns(units.slice(from, to).map(unit => unit.piece.node).filter(node => styles.rubyIndices.has(node)), source.jukugo)
      : [];
    const item = saved ? Object.assign(recipe, saved) : recipe;
    cache.set(id, item);
    return item;
  }

  function warm(start, ends, target) {
    cache.clear();
    const fragment = editor.document.createDocumentFragment();
    const rows = [];
    const isolations = [];
    const geometry = new Map();
    const withTabReadings = [];
    const shift = units[start.nextVisibleStart]?.startOffset || 0;
    const indent = indentAt(start) - shift;
    function setIndent(probe, value) {
      const suffix = geometry.get(probe).afterBreak ? 'px each-line' : 'px';
      probe.style.setProperty('text-indent', value + suffix, 'important');
    }
    function attach(probe, tabs, tailIndex) {
      if (!probe) return;
      if (styles.isolateRuby) isolations.push(...outerRubies(probe));
      else if (tailIndex != null) {
        const tail = probe.querySelector('[data-ts-plan-probe-style="' + tailIndex + '"]');
        if (tail?.localName === 'ruby') isolations.push(tail.closest('ruby[data-ts-jukugo-merged]') || tail);
      }
      const ruby = styles.rubyIndices.size && !styles.isolateRuby && probe.querySelector('ruby');
      const afterBreak = ruby && start !== firstStart;
      if (afterBreak) {
        // WebKit can allow a different overhang on the first line,
        // notably in vertical-lr. Reproduce the preceding break.
        const br = editor.document.createElement('br');
        br.style.cssText = 'all:unset!important;display:inline!important';
        // Retained source characters after the break have zero advance
        // but can still act as neighbours of a native reading.
        const previous = units[start.nextVisibleStart - 1];
        if (previous?.kind === 'space') {
          const gap = span(editor.document, 'data-ts-plan-gap', 'edge');
          gapStyle(gap, 0);
          probe.prepend(gap);
        } else if (previous?.kind === 'soft' || (previous?.kind === 'wbr' && previous.piece.kind === 'text')) {
          probe.prepend(previous.text);
        }
        probe.prepend(br);
      }
      if (tabs) {
        // Vertical tab stops can include the block's start padding and
        // border. Restore that origin without reducing the target twice.
        tabInset ??= blockInset(block, source.css, 'Start');
        const nudge = tabInset ? 0.25 / layoutScale(editor.document) / editor.zoom : 0;
        probe.style.setProperty('padding-inline-start', tabInset + nudge + 'px', 'important');
        if (ruby) withTabReadings.push(probe);
      }
      if (tabs || ruby) {
        const edge = endOfProbe(probe, styles.isolateRuby || tailIndex != null);
        geometry.set(probe, { edge, origin: tabs ? tabInset + indent : 0, afterBreak });
        if (tabs) setIndent(probe, indent);
      }
      fragment.appendChild(probe);
    }
    for (const end of ends) {
      const item = prepare(start, end);
      if (item.width != null) continue;
      sourceRange(range, editor, units, start.nextVisibleStart, end.visibleEnd);
      const from = units[start.nextVisibleStart].index;
      const last = units[end.visibleEnd - 1];
      const probe = makeProbe(block, template, range, item, end.glyph, styles, from, last.end);
      // Match the isolation after composition in render.js. Measuring a
      // native end here could borrow space the rendered line cannot use.
      const terminal = end.type === 'end' || end.type === 'hard';
      const tailIndex = !terminal || alignment.last ? styles.rubyIndices.get(last.piece.node) : undefined;
      const tabs = item.firstTab >= 0;
      let prefix;
      if (tabs && item.westStart) {
        // The tab can absorb the entire width of an opening quote. Compare
        // only the field before it, then measure the full line at that offset.
        sourceRange(range, editor, units, start.nextVisibleStart, item.firstTab);
        prefix = makeProbe(block, template, range, item, '', styles, from, units[item.firstTab].index);
      }
      const noStart = withoutEdge(prefix || probe, item.westStart, true);
      const canHangHyphen = (hanging.hangRight === 'all' || hanging.hangRight === 'exceptCenterFixed') &&
        /^[-‐]$/u.test(end.glyph);
      const noEnd = withoutEdge(probe, item.westEnd, false, canHangHyphen);
      attach(probe, tabs, tailIndex);
      attach(prefix, false);
      attach(noStart, false, prefix ? undefined : tailIndex);
      attach(noEnd, tabs, tailIndex);
      rows.push({ probe, noStart, noEnd, prefix, item, end, id: key(start, end) });
    }
    if (!rows.length) return;
    block.after(fragment);
    try {
      isolateRubies(isolations);
      const advance = el => probeAdvance(el, geometry.get(el), source, editor.zoom);
      const hang = (width, bare) => bare ? Math.min(gutter, Math.max(0, width - advance(bare))) : 0;
      if (withTabReadings.length) {
        // Tab stops can exceed max-content. A trailing ruby can then wrap
        // even under nowrap, leaving the end marker alone on another line.
        // Give the run another line's room. Only its true end is measured.
        const sizes = withTabReadings.map(el => inlineWidth(el.getBoundingClientRect(), source.vertical) / editor.zoom);
        withTabReadings.forEach((el, i) => {
          el.style.setProperty('min-inline-size', sizes[i] + target + Math.abs(indent) + 'px', 'important');
        });
      }
      if (tabInset != null) {
        for (const row of rows) {
          if (row.prefix) row.hung = hang(advance(row.prefix), row.noStart);
        }
        for (const { probe, noEnd, hung } of rows) {
          if (!hung) continue;
          setIndent(probe, indent - hung);
          if (noEnd) setIndent(noEnd, indent - hung);
        }
      }
      for (const { probe, noStart, noEnd, hung, item, end, id } of rows) {
        const full = advance(probe);
        const westStartAdvance = hung ?? hang(full, noStart);

        const displacement = (units[end.visibleEnd - 1].endOffset || 0) - shift;
        const beforeEndHang = full + displacement - (hung == null ? westStartAdvance : 0);
        const westEndAdvance = hang(full, noEnd);
        let width = beforeEndHang - westEndAdvance;
        // A terminal slice can absorb a final stop that would otherwise wrap.
        // Keep natural short lines unchanged. The glyph box isolates the two
        // sides, so the change in its advance is the exact change to the line.
        const terminal = end.type === 'end' || end.type === 'hard';
        const last = end.visibleEnd - 1;
        const cell = boxes.punctuation.get(last);
        // A Western mark is already deducted above. A terminal row that
        // needs this deduction to fit still has a body edge to justify.
        // Wrapping a word space can add one grid step to an exact fit.
        // Compare grid coordinates: CSSOM serializes rounded decimal sizes.
        let pulledStop = terminal && westEndAdvance > 0 &&
          Math.round(beforeEndHang * scale) > Math.round(target * scale) + 1;
        if (terminal && width > target && cell && endAction(cell.unit.text, hanging.hangRight)?.hang) {
          const from = start.nextVisibleStart;
          const pulled = lineRecipe(units, boxes, from, end.visibleEnd, hanging, start === firstStart,
            indentAt(start) / units[from].piece.em, gutter);
          const previous = item.edited.get(last)?.width ?? cell.width;
          const next = pulled.edited.get(last)?.width ?? cell.width;
          width -= previous - next;
          Object.assign(item, pulled);
          pulledStop = true;
        }
        const recovered = fitRoundedHalves(probe, item, width - target, source.vertical, editor.zoom, scale);
        width -= recovered;
        let overhangs;
        if (styles.isolateRuby && width > target) {
          const needed = width - target - item.gaps.reduce((sum, gap) => sum + gap.shrink, 0);
          overhangs = fitIsolatedReadings(probe, styles.elements, needed, editor.zoom, range);
          if (overhangs) width -= needed;
        }
        const measurement = { width, westStartAdvance, westEndAdvance, pulledStop, overhangs };
        if (recovered) measurement.edited = item.edited;
        // A shaped run can end exactly one layout step past the frame.
        // Take that step from an untouched upright stop, never from the
        // run itself. Keep the measured advance and the adjustment separate.
        if (item.cornerStop && !item.verticalReserve && halfWidth(item.cornerStop) * scale >= 1 &&
            Math.round(width * scale) - Math.round(target * scale) === 1 && !item.gaps.some(gap => gap.shrink)) {
          measurement.gaps = item.gaps.concat({ punct: item.cornerStop, shrink: 1 / scale, stretch: 0, width: 0 });
          measurement.usesVerticalReserve = true;
        }
        Object.assign(item, measurement);
        widths.set(id, measurement);
      }
    } finally {
      for (const { probe, noStart, noEnd, prefix } of rows) {
        probe.remove();
        prefix?.remove();
        noStart?.remove();
        noEnd?.remove();
      }
    }
  }

  const measure = (start, end) => prepare(start, end);
  measure.warm = warm;
  let uniform;
  const uniformStyle = () => uniform ??= uniformLineStyle(block);
  measure.overflows = (start, ends, target) =>
    plainOverflows(block, template, source, boxes, editor.zoom, start, ends, target, uniformStyle);
  const index = measureAnchors(source, boxes, section, editor.zoom);
  if (index) {
    measure.lowerBound = index.lowerBound;
    const bare = { runs: [], edited: new Map(), gaps: [] };
    const edgeProbe = (from, to, glyph) => {
      sourceRange(range, editor, units, from, to);
      return makeProbe(block, template, range, bare, glyph, styles, units[from].index, units[to - 1].end);
    };
    measure.deferLines = createWidthIndex({
      block, source, section, boxes, styles, template, edgeProbe, uniformStyle,
      zoom: editor.zoom, anchors: index.anchors,
    });
  }
  return measure;
}
