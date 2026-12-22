import { paragraphFor } from '../../src/katsuji/modules/core/paragraph-state.js';
import { squareCollision } from './typesetting-snapshot.js';

// WebKit can round an inline em declaration while cloning the element.
// Restore the authored number before the browser resolves it on the ruler.
function frameCopy(el) {
  const copy = el.cloneNode(false);
  if (!el.attributeStyleMap) return copy;
  for (const name of ['padding-inline-start', 'padding-inline-end']) {
    const value = el.attributeStyleMap.get(name);
    if (!value?.unit || copy.attributeStyleMap.get(name)?.value === value.value) continue;
    const unit = value.unit === 'percent' ? '%' : value.unit;
    copy.style.setProperty(name, value.value + unit, el.style.getPropertyPriority(name));
  }
  return copy;
}

// Under zoom, a 1px border may still use one physical pixel. Some engines
// return the specified 1px even when multiplying by zoom would give 1.125.
// Keep the authored width on a zero-width copy. Re-applying a rounded
// computed value (e.g. 2.22222px) can snap to a different device pixel.
function usedInset(el, css, side) {
  const zoom = el.currentCSSZoom || 1;
  const padding = parseFloat(css['paddingInline' + side]);
  const border = parseFloat(css['borderInline' + side + 'Width']);
  if ((!border || (zoom === 1 && Number.isInteger(border))) && Number.isInteger(padding * zoom)) {
    return (padding + border) * zoom;
  }
  // Preserve the containing block. With absolute positioning a percentage
  // can resolve against the viewport instead of the original parent.
  const ruler = frameCopy(el);
  const other = side === 'Start' ? 'end' : 'start';
  for (const [prop, value] of Object.entries({
    position: 'static', visibility: 'hidden', display: 'block', 'box-sizing': 'content-box', flex: 'none', margin: '0',
    'inline-size': '0', 'min-inline-size': '0', 'block-size': '0', 'min-block-size': '0', transform: 'none',
    ['padding-inline-' + other]: '0', ['border-inline-' + other + '-width']: '0',
  })) ruler.style.setProperty(prop, value, 'important');
  el.after(ruler);
  try {
    const probe = getComputedStyle(ruler);
    if (parseFloat(probe['borderInline' + side + 'Width']) !== border ||
        Math.abs(parseFloat(probe['paddingInline' + side]) - padding) > 0.0001 || (ruler.currentCSSZoom || 1) !== zoom) {
      throw Error('缩放边框的对照样本没有保留原样式 ' + JSON.stringify([side, css.writingMode, border, padding, zoom,
        probe['borderInline' + side + 'Width'], probe['paddingInline' + side], ruler.currentCSSZoom]));
    }
    const rect = ruler.getBoundingClientRect();
    return css.writingMode === 'horizontal-tb' ? rect.width : rect.height;
  } finally {
    ruler.remove();
  }
}

// Browser-side measurements. Read viewport coordinates before asking the engine
// for its diagnostics. A positive distance is inside the text area at either end.
export function rails(p) {
  const css = getComputedStyle(p);
  const mode = css.writingMode;
  const horizontal = mode === 'horizontal-tb';
  const reverse = mode === 'sideways-lr';
  const start = r => horizontal ? r.left : reverse ? -r.bottom : r.top;
  const end = r => horizontal ? r.right : reverse ? -r.top : r.bottom;
  const cross = r => horizontal ? (r.top + r.bottom) / 2 : (r.left + r.right) / 2;
  const zoom = p.currentCSSZoom || 1;
  const bounds = p.getBoundingClientRect();
  const first = start(bounds) + usedInset(p, css, 'Start');
  const last = end(bounds) - usedInset(p, css, 'End');
  return {
    cross, zoom,
    leading: r => (start(r) - first) / zoom,
    trailing: r => (last - end(r)) / zoom,
    hanging: r => (last - start(r)) / zoom,
    size: r => (end(r) - start(r)) / zoom,
    width: (last - first) / zoom,
  };
}

export const EDGE_TOLERANCE = 0.05;

// Reject missing data before doing arithmetic. Math.abs(null) would pass as zero.
export function requireEdge(value, context, expected = 0, tolerance = EDGE_TOLERANCE) {
  if (!Number.isFinite(value) || !Number.isFinite(expected) ||
      !Number.isFinite(tolerance) || tolerance <= 0 || Math.abs(value - expected) >= tolerance) {
    throw Error(`${context}，应为 ${expected}px，实测 ${value}px`);
  }
}

// The fit and its reported residual are the subjects of the test. Use only the
// input widths and the limits in PLANNING.md to predict an unavoidable shortfall.
export function expectedFit(delta, gaps, allowHan) {
  // Independent numerical root, using the original font and space widths.
  const compress = delta < 0;
  const slots = [];
  let capacity = 0;
  for (const g of gaps) {
    const text = g.type === 'word' || g.type === 'script';
    const width = text ? g.width : compress ? g.shrink : g.stretch * 4 / 3;
    const em = text && g.type === 'word' ? g.space.piece.em : 6 * width;
    if (text && g.shrink > 0) {
      const floor = g.type === 'word' ? Math.max(em / 6, width * 0.6) : em / 12;
      requireEdge(g.shrink, '词距或交界压缩上限', width - floor, 1e-6);
    }
    const cap = compress ? g.shrink : text ?
      Math.max(4.25 * width, Math.min(em, 6 * width)) - width : 2 * width;
    if (cap > 0) {
      slots.push({ width, cap, text });
      capacity += cap;
    }
  }
  const han = allowHan && gaps.some(g => g.hanWeight > 0);
  const short = !compress && !han && delta > capacity + 1 / 64;
  const target = short ? 0 : Math.min(Math.abs(delta), capacity);
  let low = 0, high = 5;
  for (let i = 0; target && i < 48; i++) {
    const mid = (low + high) / 2;
    let total = 0;
    for (const g of slots) total += Math.min(g.cap, mid * g.width);
    if (total < target) low = mid;
    else high = mid;
  }
  let tight = 0, wide = 0, energy = 0;
  for (const { width, cap, text } of slots) {
    const x = Math.min(cap, low * width);
    energy += x * x / (8 * width);
    if (text) {
      energy += Math.max(0, x - width * (compress ? 0.25 : 0.75));
      if (compress) tight += Math.max(0, x - width / 4);
      else wide += Math.max(0, x - 3.25 * width);
    }
  }
  const residual = compress ? delta + target : han ? 0 : delta - target;
  return { residual, wide, tight, energy };
}

// Walk the actual siblings, not the planned source offsets. An inline break
// can stay at the rail while the preceding inline-block is painted elsewhere.
function previousContent(node, p) {
  while (node && node !== p) {
    if (!node.previousSibling) {
      node = node.parentNode;
      continue;
    }
    node = node.previousSibling;
    if (node.nodeType === Node.TEXT_NODE) {
      // A stand-alone ideographic space (and e.g. NBSP) still has advance.
      if (/[^ \t\n\r\f\u00ad\u200b]/u.test(node.data)) return node;
      continue;
    }
    if (node.nodeType !== Node.ELEMENT_NODE || node.matches('wbr,rt,rp,.ts-gap,[data-ts-plan-gap]:not([data-ts-plan-gap="tab"])')) continue;
    if (node.matches('br,[data-ts-plan-break]')) return null;
    const css = getComputedStyle(node);
    if (css.display === 'none' || css.position === 'absolute' || css.position === 'fixed') continue;
    if (css.display === 'contents' && node.lastChild) return node.lastChild;
    return node;
  }
  return null;
}

// An inline can yield several fragments on the same line (e.g. an italic
// phrase split by a word gap). Use the requested edge on the nearest line.
function lineFragment(part, anchor, rail, first = false) {
  let best;
  let distance = Infinity;
  for (const box of part.getClientRects()) {
    const d = Math.abs(rail.cross(box) - rail.cross(anchor));
    if (d < distance || (!first && d === distance)) {
      distance = d;
      best = box;
    }
  }
  return best;
}

function checkRow(box, anchor, rail, thickness, name) {
  const offset = Math.abs(rail.cross(box) - rail.cross(anchor));
  const limit = (box[thickness] + anchor[thickness]) / 2;
  if (!Number.isFinite(offset) || !Number.isFinite(limit) || offset > limit) {
    throw Error(name + ' 末字与断点不在同一行');
  }
}

// A stationary half-width box can conceal movement of the glyph inside.
// Compute the intended offset from the two measured advances and the
// requested alignment, independently of the engine's edits and CSS margins.
function checkPunctuation(cell, glyph, rail, key, planned = false) {
  const box = cell.getBoundingClientRect();
  const ink = glyph.getBoundingClientRect();
  const css = getComputedStyle(cell);
  const full = rail.size(ink);
  if (!(full > 0)) throw Error(key + ' 标点没有字框');
  const ch = cell.textContent;
  // A Range retains its coordinates when the ink is hidden. A full-width
  // mark also has to paint outside its half- or zero-width allocation.
  const element = glyph.nodeType === Node.ELEMENT_NODE ? glyph : cell;
  if (!element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) {
    throw Error(key + '「' + ch + '」标点不可见');
  }
  const overflow = css.writingMode === 'horizontal-tb' ? css.overflowX : css.overflowY;
  if (overflow !== 'visible' && (rail.leading(ink) < rail.leading(box) - 0.05 ||
      rail.trailing(ink) < rail.trailing(box) - 0.05)) {
    throw Error(key + '「' + ch + '」标点被外盒裁切');
  }
  const config = window.Katsuji?.config.punct;
  const opening = (config?.gapBefore ?? '（【「『《〈〔［｛([{“‘').includes(ch);
  const centered = config?.punctAlign === 'center' && '，。、；：·？！'.includes(ch);
  let shift = 0;
  if (planned) {
    const removed = full - rail.size(box);
    if (opening) shift = -removed;
    else if (centered && (!css.writingMode.startsWith('vertical-') || '，。、'.includes(ch))) {
      shift = -Math.min(removed, full / 2) / 2;
    }
  } else {
    const em = parseFloat(css.fontSize) * (cell.currentCSSZoom || 1) / rail.zoom;
    if (opening) shift = -em / 2;
    else if (centered) shift = -em / 4;
  }
  requireEdge(rail.leading(ink) - rail.leading(box), key + '「' + ch + '」标点位置', shift);
  return full;
}

// A compensating change to the opposite margin leaves the break in place.
// Measure the original ruby margins, before the engine can move the box.
function edgeMargin(el, side, rubyMargins) {
  if (el.localName === 'ruby') return rubyMargins?.get(el)?.[side] ?? 0;
  return parseFloat(getComputedStyle(el)['marginInline' + side]) * (el.currentCSSZoom || 1);
}

// A stationary wrapper can conceal a shifted last child. Check successive
// inline boxes, accounting for the border and padding outside the child.
// A fixed-size box or intentionally positioned child need not hug its text.
// Controlled fixtures can explicitly require that tighter contract.
function checkNestedEdge(node, box, anchor, rail, thickness, tightContents, name, rubyMargins, first = false) {
  const side = first ? 'Start' : 'End';
  const edge = first ? rail.leading : rail.trailing;
  const label = first ? ' 首字' : ' 末字';
  while (node.nodeType === Node.ELEMENT_NODE) {
    const css = getComputedStyle(node);
    if (tightContents && css.visibility !== 'visible') throw Error(name + label + '不可见');
    const isolated = node.hasAttribute('data-ts-plan-ruby');
    if (css.display !== 'inline' && !((tightContents || isolated) && css.display === 'inline-block')) return;
    if (node.matches('ruby,[data-ts-plan-punct],[data-ts-plan-hyphen]')) return;
    const generated = getComputedStyle(node, first ? '::before' : '::after').content;
    if (generated !== 'none' && generated !== 'normal') return;
    let child = first ? node.firstChild : node.lastChild;
    let suffix = 0;
    if (tightContents && !first && child?.matches?.('[data-ts-plan-edge-hang="end"]')) {
      // In <a><b>word</b>,</a> the punctuation is a separate text run.
      suffix = parseFloat(getComputedStyle(child).marginInlineEnd) * (child.currentCSSZoom || 1);
      child = child.previousSibling;
      if (child?.nodeType === Node.TEXT_NODE) {
        const range = new Range();
        range.selectNodeContents(child);
        suffix += rail.size(range.getBoundingClientRect()) * rail.zoom;
        child = child.previousSibling;
      }
    }
    if (!child || child.nodeType !== Node.ELEMENT_NODE || child.matches('[data-ts-plan-gap],[data-ts-plan-edge-hang]')) return;
    const inner = getComputedStyle(child);
    if ((inner.display !== 'inline' && child.localName !== 'ruby') ||
        inner.position === 'absolute' || inner.position === 'fixed') return;
    if (!tightContents && (inner.position !== 'static' || inner.transform !== 'none')) return;
    const fragment = lineFragment(child, anchor, rail, first);
    const inset = usedInset(node, css, side);
    const margin = edgeMargin(child, side, rubyMargins);
    requireEdge(fragment && edge(fragment), name + label + '与外层盒',
      edge(box) + (inset + margin + suffix) / rail.zoom);
    checkRow(fragment, anchor, rail, thickness, name);
    node = child;
    box = fragment;
  }
}

function bodyDistance(marker, p, rail, tightContents, name, rubyMargins) {
  const anchor = marker.getClientRects()[0];
  if (!anchor) return null;
  let node = previousContent(marker, p);
  const margin = el => edgeMargin(el, 'End', rubyMargins) / rail.zoom;
  // A terminal punctuation cell can itself be the marker. Its leading edge
  // touches the preceding content, but its trailing edge is measured below.
  let offset = marker.hasAttribute('data-ts-plan-punct') ? rail.size(anchor) : 0;
  if (node?.matches?.('[data-ts-plan-edge-hang="end"]')) {
    offset += margin(node);
    node = previousContent(node, p);
  }
  // A zero-advance stop starts at the body edge. Check its predecessor too.
  if (node?.matches?.('[data-ts-plan-punct]') && rail.size(node.getBoundingClientRect()) === 0) {
    node = previousContent(node, p);
  }
  if (!node) return null;
  let part = node;
  if (node.nodeType === Node.TEXT_NODE) {
    part = new Range();
    part.setStart(node, 0);
    part.setEnd(node, node.data.replace(/[\u00ad\u200b]+$/gu, '').length);
  } else {
    offset += margin(node);
  }
  const box = lineFragment(part, anchor, rail);
  if (!box) return null;
  const thickness = getComputedStyle(p).writingMode === 'horizontal-tb' ? 'height' : 'width';
  checkRow(box, anchor, rail, thickness, name);
  checkNestedEdge(node, box, anchor, rail, thickness, tightContents, name, rubyMargins);
  return rail.trailing(box) - offset;
}

function markerDistance(marker, p, rail) {
  const rect = marker.getClientRects()[0];
  if (!rect) return null;
  let gap = rail.trailing(rect);
  // A cloned decoration follows every break. A sliced decoration follows
  // only the final fragment. For a pulled stop, start at the actual cell,
  // independently of where the engine put its alignment marker.
  const stop = marker.hasAttribute('data-ts-plan-punct');
  for (let el = marker.parentElement; el !== p; el = el.parentElement) {
    const css = getComputedStyle(el);
    if (css.display !== 'inline') continue;
    const clone = (css.boxDecorationBreak || css.webkitBoxDecorationBreak) === 'clone';
    if (!clone && !stop) continue;
    const fragment = lineFragment(el, rect, rail);
    if (!fragment) return null;
    if (!clone && rail.cross([...el.getClientRects()].at(-1)) !== rail.cross(fragment)) continue;
    gap = rail.trailing(fragment) - parseFloat(css.marginInlineEnd) * (el.currentCSSZoom || 1) / rail.zoom;
  }
  return gap;
}

// A generated break and the last body character can both be correct while
// a whole hanging punctuation cell has moved. Check the cell itself too.
function checkFinalCell(p, cell, marker, rail, name, glyph) {
  const box = cell.getBoundingClientRect();
  const anchor = marker.getClientRects()[0];
  if (!anchor) throw Error(name + ' 缺少标点断点');
  const thickness = getComputedStyle(p).writingMode === 'horizontal-tb' ? 'height' : 'width';
  checkRow(box, anchor, rail, thickness, name);
  let inset = 0;
  // A link that ends before the break can have trailing decorations.
  for (let el = cell.parentElement; el !== p && !el.contains(marker); el = el.parentElement) {
    const css = getComputedStyle(el);
    if (css.display !== 'inline') continue;
    inset += (usedInset(el, css, 'End') + parseFloat(css.marginInlineEnd) * (el.currentCSSZoom || 1)) / rail.zoom;
  }
  if (glyph) {
    const hyphen = cell.nextSibling;
    const rect = hyphen?.getClientRects?.()[0];
    if (hyphen?.dataset?.tsPlanHyphen !== glyph || !rect || !(rail.size(rect) > 0)) {
      throw Error(name + ' 标点后缺少断字符');
    }
    checkRow(rect, anchor, rail, thickness, name);
    requireEdge(rail.trailing(box), name + ' 标点盒与断字符', rail.hanging(rect));
    requireEdge(rail.trailing(rect) - inset, name + ' 断字符与断点', rail.trailing(anchor));
  } else requireEdge(rail.trailing(box) - inset, name + ' 标点盒与断点', rail.trailing(anchor));
}

// A split inline repeats its decoration only with box-decoration-break:clone.
// Read the fragment on this line, not the full bounding box of its ancestors.
function unitEdge(p, state, unit, first, anchor, rail, tightContents, name, rubyMargins) {
  const side = first ? 'Start' : 'End';
  const label = first ? '首字' : '末字';
  const cell = first ? unit.leadingBox : unit.trailingBox;
  const part = first ? unit.parts[0] : unit.parts.at(-1);
  const point = cell ? { node: cell } : state.editor.point(part, first ? 'from' : 'to');
  let node = point.node;
  const text = node.nodeType === Node.TEXT_NODE;
  if (!text) node = node.closest('ruby[data-ts-jukugo-merged]') || node;
  if (!p.contains(node)) throw Error(name + ' 找不到' + label);
  const contents = !text && getComputedStyle(node).display === 'contents';
  let run = node;
  if (contents) {
    run = new Range();
    run.selectNodeContents(node);
  } else if (text) {
    run = new Range();
    if (!anchor) {
      // The same text node may contain further authored lines. In vertical
      // WebKit a single letter following a tab can have an empty Range.
      // Find the last visible fragment up to this offset, then use the
      // whole fragment on that line for the fractional edge.
      run.setStart(node, 0);
      run.setEnd(node, point.offset);
      anchor = [...run.getClientRects()].findLast(rect => rect.width && rect.height);
      if (!anchor) throw Error(name + ' 找不到末字所在的行');
    }
    // WebKit rounds the edges of partial text ranges outwards.
    run.selectNodeContents(node);
  }
  const box = anchor ? lineFragment(run, anchor, rail, first) : [...run.getClientRects()].at(-1);
  if (!box || !(box.width || box.height)) throw Error(name + ' 找不到' + label + '字框');
  const thickness = getComputedStyle(p).writingMode === 'horizontal-tb' ? 'height' : 'width';
  if (anchor) checkRow(box, anchor, rail, thickness, name);
  checkNestedEdge(node, box, anchor || box, rail, thickness, tightContents, name, rubyMargins, first);
  const margin = el => edgeMargin(el, side, rubyMargins);
  let distance = first ? rail.leading(box) : rail.trailing(box);
  if (!text && !contents) distance -= margin(node) / rail.zoom;
  for (let el = node.parentElement; el !== p; el = el.parentElement) {
    const css = getComputedStyle(el);
    if (css.display !== 'inline') continue;
    const fragments = el.getClientRects();
    const edge = fragments[first ? 0 : fragments.length - 1];
    if (!edge) throw Error(name + ' 找不到' + label + '外层盒');
    const clone = (css.boxDecorationBreak || css.webkitBoxDecorationBreak) === 'clone';
    if (!clone && Math.abs(rail.cross(edge) - rail.cross(box)) > edge[thickness] / 2) continue;
    distance -= (usedInset(el, css, side) + margin(el)) / rail.zoom;
  }
  return { distance, box };
}

function startGap(p, state, line, anchor, rail, tightContents, name, rubyMargins) {
  const first = state.source.units[line.start.nextVisibleStart];
  const { distance } = unitEdge(p, state, first, true, anchor, rail, tightContents, name, rubyMargins);
  let indent = rail.width - line.target;
  if (!line.marker && Math.abs(indent) > 1e-6) {
    // When comparing both halves of a centred line, count the indent
    // actually laid out by the browser, including zoom and rounding.
    const sample = frameCopy(p);
    sample.style.setProperty('text-indent', indent + 'px', 'important');
    sample.style.setProperty('text-align', 'start', 'important');
    sample.style.setProperty('text-align-last', 'start', 'important');
    sample.style.visibility = 'hidden';
    sample.textContent = '字';
    p.after(sample);
    try {
      const range = new Range();
      range.selectNodeContents(sample);
      const used = rails(sample).leading(range.getBoundingClientRect());
      requireEdge(used, name + ' 缩进', indent);
      indent = used;
    } finally {
      sample.remove();
    }
  }
  return distance - indent + (line.measured.westStartAdvance || 0);
}

export function authoredAlignment(p) {
  const { textAlign, textAlignLast, textIndent } = getComputedStyle(p);
  const rubyMargins = new Map();
  for (const el of p.querySelectorAll('ruby')) {
    const css = getComputedStyle(el);
    const scale = el.currentCSSZoom || 1;
    rubyMargins.set(el, { Start: parseFloat(css.marginInlineStart) * scale, End: parseFloat(css.marginInlineEnd) * scale });
  }
  return { normalAlign: textAlign, lastAlign: textAlignLast === 'auto' ? textAlign : textAlignLast, textIndent, rubyMargins };
}

// Read the browser's treatment of the author's indent before inferring any
// offsets from the plan. The oversized middle box forces a soft line break.
function nativeIndents(p, rail, textIndent) {
  if (textIndent === '0px') return [0, 0, 0];
  const sample = p.ownerDocument.createElement('div');
  const { writingMode, zoom } = getComputedStyle(p);
  sample.style.cssText = 'all:initial!important;position:fixed!important;visibility:hidden!important;' +
    'display:block!important;inset:0 auto auto 0!important;line-height:20px!important;' +
    'writing-mode:' + writingMode + '!important;zoom:' + zoom + '!important;' +
    'inline-size:' + rail.width + 'px!important;text-indent:' + textIndent + '!important';
  sample.innerHTML = '<span></span><wbr><span></span><br><span></span>';
  const marks = [...sample.querySelectorAll('span')];
  for (const [i, mark] of marks.entries()) {
    mark.style.cssText = 'all:unset!important;display:inline-block!important;block-size:1px!important;' +
      'inline-size:' + (i === 1 ? '200%' : '1px') + '!important';
  }
  p.after(sample);
  try {
    const edge = rails(sample);
    const boxes = marks.map(mark => mark.getBoundingClientRect());
    if (new Set(boxes.map(edge.cross)).size !== 3) throw Error('原生缩进对照段没有排成三行');
    return boxes.map(edge.leading);
  } finally {
    sample.remove();
  }
}

function checkShortLine(p, state, line, rail, tightContents, name, lastAlign, rubyMargins) {
  const last = state.source.units[line.end.visibleEnd - 1];
  const { distance, box } = unitEdge(p, state, last, false, null, rail, tightContents, name, rubyMargins);
  const end = distance + (line.measured.westEndAdvance || 0);
  const start = startGap(p, state, line, box, rail, tightContents, name, rubyMargins);
  if (![start, end].every(Number.isFinite) || Math.min(start, end) <= -0.05) {
    throw Error(name + ' 短行越界或缺少读数 ' + start + ' / ' + end);
  }
  // Use the requested alignment, independently of the planner's interpretation.
  if (lastAlign === 'end' || lastAlign.endsWith('right')) requireEdge(end, name + ' 短行末字');
  else if (lastAlign.endsWith('center')) requireEdge(start, name + ' 短行两侧留白', end);
  else requireEdge(start, name + ' 短行首字');
  // Symmetric insets can still be wrong if both ends were moved inwards.
  requireEdge(start + end, name + ' 短行总余量', Math.max(0, line.target - line.measured.width));
}

function retainedTab(state, unit) {
  if (unit.kind === 'preserved') return unit.text === '\t';
  if (!unit.piece.lock || !unit.piece.label.includes('\t')) return false;
  // Read the original slice after any splits. A locked span can contain
  // several fields in different styles, including a collapsed source tab.
  return unit.parts.some(part => {
    if (!part.text) return false;
    const head = state.editor.point(part, 'from');
    const tail = state.editor.point(part, 'to');
    const mode = getComputedStyle(head.node.parentElement).whiteSpaceCollapse;
    if (mode !== 'preserve' && mode !== 'break-spaces') return false;
    const range = new Range();
    range.setStart(head.node, head.offset);
    range.setEnd(tail.node, tail.offset);
    return range.toString().includes('\t');
  });
}

function effectiveGaps(state, row, name) {
  const { gaps } = row.measured;
  const { units } = state.source;
  for (let i = row.end.visibleEnd - 1; i >= row.start.nextVisibleStart; i--) {
    if (!retainedTab(state, units[i])) continue;
    return gaps.filter(gap => {
      if ((gap.index ?? gap.punct?.index) > i) return true;
      if (gap.stretch || gap.shrink || gap.spaceWeight || gap.hanWeight) throw Error(name + ' 制表位之前有可调缝');
      return false;
    });
  }
  return gaps;
}

// Select the rows by break type, including a stop pulled up before a hard end.
// Never use a non-null residual, a passing measurement or a percentage as a filter.
export function plannedEdges(p, lines, {
  allowHan = false, flush = false, natural = false, allowShort = false, tightContents = false, label = '',
  normalAlign = getComputedStyle(p).textAlign, lastAlign = normalAlign, textIndent, rubyMargins, hangStops,
} = {}) {
  const state = paragraphFor(p);
  const rail = rails(p);
  const breaks = [...p.querySelectorAll('[data-ts-plan-break]')];
  const key = label || p.parentElement.dataset.fixture || p.textContent.slice(0, 18);
  if (!lines.length || lines.length !== state?.lines?.length) throw Error(key + ' 缺少计划行');
  const indents = textIndent == null ? null : nativeIndents(p, rail, textIndent);
  // A correctly placed zero-width marker says nothing about how far the
  // glyph inside was moved. Its whole inline fragment gives the advance.
  for (const { el, width } of state.boxes.punctuation.values()) {
    const glyph = el.querySelector('[data-ts-plan-glyph]');
    if (!glyph || !p.contains(el)) throw Error(key + ' 缺少标点字形');
    requireEdge(width, key + '「' + glyph.textContent + '」字幅', checkPunctuation(el, glyph, rail, key, true));
  }
  const rows = [];
  let next = 0;
  for (const [i, line] of lines.entries()) {
    const { measured, target, end } = state.lines[i];
    const terminal = line.breakType === 'end' || line.breakType === 'hard';
    const name = key + ' 第 ' + (i + 1) + ' 行「' + line.text + '」';
    if (line.breakType !== end.type) throw Error(name + ' 断点类型不符');
    // Check what should hang even when no zero-width cell was created.
    // A hyphen or a mark inside an atomic inline is not a free end stop.
    let hang;
    if ((!terminal || measured.pulledStop) &&
        !line.hyphen && /[，。、]$/u.test(line.text) && state.source.units[end.visibleEnd - 1]?.piece.kind === 'text') {
      const mark = line.text.at(-1);
      const cell = state.boxes.punctuation.get(end.visibleEnd - 1)?.el;
      hang = cell?.textContent === mark && rail.size(cell.getBoundingClientRect()) === 0;
      if (hangStops !== undefined && hang !== hangStops) throw Error(name + (hangStops ? '漏挂' : '误挂') + mark);
    }
    requireEdge(line.target, name + ' 目标宽度', target, 1e-6);
    if (indents) {
      const used = indents[i === 0 ? 0 : lines[i - 1].breakType === 'hard' ? 2 : 1];
      requireEdge(target, name + ' 原生缩进后行长', Math.max(0.125, rail.width - used));
    }
    requireEdge(line.width, name + ' 原始宽度', measured.width, 1e-6);
    const westEnd = terminal && measured.westEndAdvance > 0;
    if (westEnd && line.width + measured.westEndAdvance > target + EDGE_TOLERANCE && !measured.pulledStop) {
      throw Error(name + ' 收回西文标点后漏测正文边');
    }
    if (terminal && !measured.pulledStop) {
      if (line.renderedResidual !== null) throw Error(name + ' 短行不应报告齐边');
      const units = state.source.units.slice(state.lines[i].start.nextVisibleStart, end.visibleEnd);
      if (units.some(unit => /[^\s\u00ad\u200b]/u.test(unit.text))) {
        checkShortLine(p, state, state.lines[i], rail, tightContents, name, lastAlign, rubyMargins);
      }
      continue;
    }
    const marker = !terminal ? breaks[next++] : westEnd ? state.lines[i].marker
      : p.querySelector('[data-ts-plan-punct="' + (end.visibleEnd - 1) + '"]');
    if (!marker) throw Error(name + ' 缺少行尾');
    const actual = markerDistance(marker, p, rail);
    const body = bodyDistance(marker, p, rail, tightContents, name, rubyMargins);
    const raw = marker.getClientRects()[0];
    const position = raw ? rail.trailing(raw) : null;
    requireEdge(body, name + ' 末字与断点', position);
    if (westEnd) {
      const last = state.source.units[end.visibleEnd - 1];
      const { distance } = unitEdge(p, state, last, false, raw, rail, tightContents, name, rubyMargins);
      requireEdge(distance + measured.westEndAdvance, name + ' 收回后正文边', actual);
    }
    const cell = state.boxes.punctuation.get(end.visibleEnd - 1)?.el;
    if (cell && cell !== marker) checkFinalCell(p, cell, marker, rail, name, end.glyph);
    if (!Number.isFinite(line.adjustment)) throw Error(name + ' 缺少调整量');
    const delta = line.target - line.width;
    const gaps = effectiveGaps(state, state.lines[i], name);
    const fit = expectedFit(delta, gaps, allowHan);
    const expected = flush ? 0 : natural ? delta : fit.residual;
    if (expected > 1 / 64) {
      requireEdge(line.adjustment, name + ' 短行不拉伸');
      requireEdge(line.scriptAdjustment, name + ' 短行保留自然交界缝');
    }
    if (!natural) {
      requireEdge(line.wideSpace, name + ' 最后一档补齐量', fit.wide);
      requireEdge(line.tightSpace, name + ' 追加压缩量', fit.tight);
    }
    const decorated = body + (actual - position);
    if (Math.min(actual, decorated) <= -0.05) throw Error(name + ' 超出正文边 ' + -Math.min(actual, decorated) + 'px');
    if (!allowHan) requireEdge(line.hanAdjustment, name + ' 汉字间补白', 0, 1e-6);
    requireEdge(line.residual, name + ' 计划余量', expected);
    const atEnd = normalAlign === 'end' || normalAlign.endsWith('right');
    const before = atEnd ? expected : normalAlign.endsWith('center') ? expected / 2 : 0;
    const start = startGap(p, state, state.lines[i], raw, rail, tightContents, name, rubyMargins);
    requireEdge(start, name + ' 行首', before);
    requireEdge(actual, name + ' 正文边距', expected - before);
    requireEdge(decorated, name + ' 含行尾装饰的正文边距', expected - before);
    if (Math.abs(expected) <= 1 / 64) {
      requireEdge(actual, name + ' 实际行尾');
      requireEdge(decorated, name + ' 实际正文');
    }
    requireEdge(line.renderedResidual, name + ' 余量读数', actual, 0.03125);
    rows.push({ i, text: line.text, expected, start, actual, body, hang, han: line.hanAdjustment,
      crossEdge: getComputedStyle(p).writingMode === 'horizontal-tb' ? raw.bottom : raw.left });
  }
  if (next !== breaks.length || (!rows.length && !allowShort)) throw Error(key + ' 断点数和应测行数不符');
  return rows;
}

// Let the browser fill the content box. Keep the copy in normal flow so
// percentage padding has the same reference as the original paragraph.
export function checkContentBox(p, label) {
  const control = frameCopy(p);
  control.style.visibility = 'hidden';
  const fill = document.createElement('span');
  fill.style.cssText = 'display:block;block-size:1em;inline-size:auto';
  control.append(fill);
  p.after(control);
  try {
    const rail = rails(p);
    const inside = fill.getBoundingClientRect();
    const end = rail.trailing(p.getBoundingClientRect()) + rail.trailing(inside) -
      rail.trailing(control.getBoundingClientRect());
    const plan = window.Katsuji.measurePlannedLines(p);
    const rows = plannedEdges(p, plan, { label });
    for (const { i, actual, expected } of rows) {
      const gap = actual - end;
      const key = label + ' 第 ' + (i + 1) + ' 行';
      requireEdge((plan[i].target - rail.size(inside)) * rail.zoom, key + ' 栏宽', 0, 0.002);
      requireEdge((plan[i].renderedResidual - gap) * rail.zoom, key + ' 行边读数', 0, 0.002);
      requireEdge((gap - expected) * rail.zoom, key + ' 实际余量', 0, 0.025);
    }
    if (!rows.some(row => Math.abs(row.expected) < 1e-6)) throw Error(label + ' 缺少能贴边的行');
    return rows.length;
  } finally {
    control.remove();
  }
}

export async function afterPaint() {
  await document.fonts.ready;
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
}

// A long reading can extend beyond the base's advance. In a one-size
// specimen, let an unpositioned inline box show the natural next origin.
function rubyOverhang(p, ruby, mark, atStart) {
  const sample = p.cloneNode(false);
  sample.style.cssText += ';position:absolute;visibility:hidden;white-space:nowrap;inline-size:max-content;padding:0';
  const copy = ruby.cloneNode(true);
  copy.style.setProperty('position', 'static', 'important');
  copy.style.setProperty('transform', 'none', 'important');
  const neighbor = document.createElement('span');
  neighbor.style.cssText = 'display:inline-block;position:static';
  neighbor.textContent = mark;
  // A preceding character changes the available overhang by up to 0.25em.
  if (!atStart) sample.append('字');
  sample.append(copy, neighbor);
  p.after(sample);
  try {
    const rail = rails(sample);
    return rail.hanging(neighbor.getBoundingClientRect()) - rail.trailing(copy.getBoundingClientRect());
  } finally {
    sample.remove();
  }
}

// Independent of flattenParagraph and buildBlockLayout. These specimens have
// one font size and no independent boxes apart from ruby and punctuation.
export function physicalRows(p, visual) {
  const rail = rails(p);
  const css = getComputedStyle(p);
  const vertical = css.writingMode.startsWith('vertical-');
  const halfLine = parseFloat(css.fontSize) * rail.zoom / 2;
  const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  const range = new Range();
  const groups = [];
  const spaces = [];
  let pendingGap = false;
  let row;
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (node.matches?.('.ts-gap:not([data-ts-line-start-open-gap]):not([data-ts-line-end-gap])')) {
      pendingGap = true;
    }
    if (node.nodeName === 'BR' && !node.classList.contains('ts-br')) {
      if (row) row.hard = true;
      spaces.length = 0;
      row = null;
    }
    if (node.nodeType !== Node.TEXT_NODE || node.parentElement.closest('rt,rp,rtc,script,style,[hidden]')) continue;
    // A combined digit can have no individual text rect in WebKit.
    // Keep every character in the text check, but measure the run as one.
    const combined = vertical && getComputedStyle(node.parentElement).textCombineUpright === 'all'
      ? node.parentElement : null;
    if (combined) {
      range.selectNodeContents(node);
      const run = range.getBoundingClientRect();
      if (!run.width || !run.height) throw Error('找不到纵中横正文「' + node.data + '」');
    }
    let offset = 0;
    for (const ch of node.data) {
      const from = offset;
      offset += ch.length;
      if (ch !== '\u3000' && /[\s\u00ad\u200b]/u.test(ch)) continue;
      range.setStart(node, from);
      range.setEnd(node, offset);
      const rect = combined ? combined.getBoundingClientRect() : range.getBoundingClientRect();
      if (!rect.width && !rect.height) throw Error('找不到字框「' + ch + '」');
      const cross = rail.cross(rect);
      if (ch === '\u3000') {
        spaces.push({ node, cross, ch });
        // Some browsers let trailing ideographic spaces hang outside
        // the line. Only a space still inside the rail reserves width.
        if (row && Math.abs(row.cross - cross) <= halfLine && rail.trailing(rect) > -0.05) {
          row.suffix += ch;
        }
        continue;
      }
      const cell = combined || node.parentElement.closest('ruby[data-ts-jukugo-merged]') ||
        node.parentElement.closest('.ts-half-punct,.ts-line-end-half,[data-ts-plan-punct],ruby');
      if (!row || Math.abs(row.cross - cross) > halfLine) {
        // A full-width space can stay on the previous line or move with
        // the opener. A full text fragment already includes its own spaces.
        const prefix = spaces.filter(s => (cell || s.node !== node) && Math.abs(s.cross - cross) <= halfLine)
          .map(s => s.ch).join('');
        row = { cross, chars: [], prefix, adjustable: false };
        groups.push(row);
      } else if (pendingGap) {
        // Only a gap between two glyphs on this physical line is usable.
        // Its own rectangle can be on either side of a line break.
        row.adjustable = true;
      }
      row.suffix = '';
      pendingGap = false;
      spaces.length = 0;
      const box = cell ? [...cell.getClientRects()].sort((a, b) =>
        Math.abs(rail.cross(a) - cross) - Math.abs(rail.cross(b) - cross))[0] : rect;
      const size = rail.size(rect);
      const glyph = combined ? null : { ch, center: rail.leading(rect) + size / 2, size };
      if (squareCollision(row.previous, glyph)) {
        throw Error('第 ' + groups.length + ' 行「' + row.previous.ch + ch + '」重叠或字序颠倒');
      }
      row.previous = glyph;
      row.chars.push({ ch, from, box, cell, node: cell ? null : node, ruby: cell?.tagName === 'RUBY' ? cell : null,
        hang: cell?.hasAttribute('data-ts-hang-end') });
    }
  }
  if (!groups.length || groups.length !== visual.length) {
    throw Error('实测 ' + groups.length + ' 行，报告 ' + visual.length + ' 行');
  }
  return groups.map(({ chars, hard, prefix, suffix, adjustable }, i) => {
    const text = chars.map(c => c.ch).join('');
    const key = '第 ' + (i + 1) + ' 行「' + text + '」';
    if (text !== visual[i].text.replace(/[\s\u00ad\u200b]/gu, '')) throw Error(key + ' 行文不符');
    // WebKit can round the edge of a partial Range by almost a pixel.
    // Use the fragment of the original text, including any offset of a
    // nested span. An extra wrapper would hide that offset.
    function glyphBox(cell, first) {
      if (!cell.node) return cell.box;
      range.selectNodeContents(cell.node);
      const fragment = lineFragment(range, cell.box, rail, first);
      if (!fragment) throw Error(key + ' 缺少正文片段');
      return fragment;
    }
    // A half-width opening mark can be shifted into its neighbour while
    // the line end and the glyph's offset inside the box remain correct.
    // Use whole text fragments at the seam to avoid partial-Range rounding.
    for (let j = 1; j < chars.length; j++) {
      const left = chars[j - 1], right = chars[j];
      if (!right.cell?.matches('[data-ts-line-start-open]') || left.ruby) continue;
      const rigid = /^[\p{Ideographic}\p{sc=Hiragana}\p{sc=Katakana}]$/u.test(left.ch) ||
        (vertical && '？！'.includes(left.ch)) || left.cell?.matches('.ts-half-punct,.ts-line-end-half');
      if (!rigid) continue;
      const space = rail.trailing(glyphBox(left, false)) - rail.hanging(right.box);
      if (!Number.isFinite(space) || space <= -EDGE_TOLERANCE) {
        throw Error(key + '「' + left.ch + right.ch + '」开括号压住前字 ' + space);
      }
    }
    const first = chars[0];
    const start = rail.leading(glyphBox(first, true));
    if (chars.slice(0, -1).some(c => c.hang)) throw Error(key + ' 悬挂标点落入行中');
    const last = chars.at(-1);
    const body = last.hang ? chars.at(-2) : last;
    if (!body) throw Error(key + ' 悬挂标点单独成行');
    // A collected gap can disappear in a punctuation combination. Measure
    // the surviving half cells, even when the engine returned no space.
    let bracketRoom = 0, returned = 0;
    if (vertical) for (const part of chars.slice(1, last.hang ? -2 : -1)) {
      if (!part.cell?.matches('.ts-half-punct:not([data-ts-hang-start])') ||
          !/^[\p{Ps}\p{Pe}]$/u.test(part.ch)) continue;
      const style = getComputedStyle(part.cell);
      const opening = /^\p{Ps}$/u.test(part.ch);
      const outer = parseFloat(opening ? style.marginInlineStart : style.marginInlineEnd);
      const used = outer * (part.cell.currentCSSZoom || 1) / rail.zoom;
      const capacity = rail.size(part.box);
      if (!Number.isFinite(used) || used < -EDGE_TOLERANCE || used > capacity + EDGE_TOLERANCE) {
        throw Error(key + ' 括号外侧空白超过半格 ' + used);
      }
      bracketRoom += capacity;
      returned += used;
    }
    const gap = rail.trailing(glyphBox(body, false));
    if (!last.hang && (hard || i + 1 === groups.length) && (!Number.isFinite(gap) || gap <= -0.05)) {
      throw Error(key + ' 短行末字越界或缺少读数 ' + gap);
    }
    let denseGap;
    if (!prefix && !suffix && first.node?.parentElement === p && first.node === body.node) {
      const data = first.node.data;
      const plain = data.slice(first.from, body.from + body.ch.length);
      if (/^[\p{Ideographic}\p{sc=Hiragana}\p{sc=Katakana}]+$/u.test(plain)) {
        // In a vertical run Firefox can round its first glyph differently
        // from subsequent glyphs. Preserve one preceding code point.
        const lead = [...data.slice(Math.max(0, first.from - 2), first.from)].at(-1) || '';
        const advance = plainAdvance(p, lead + plain) - (lead ? plainAdvance(p, lead) : 0);
        denseGap = rail.width - start - advance;
        requireEdge(gap, key + ' 密排余量', denseGap);
      }
    }
    const beforeStop = !last.hang && last.cell && chars.length > 1 && '，。、'.includes(last.ch)
      ? rail.trailing(glyphBox(chars.at(-2), false)) : null;
    return { key, text, start, prefix, suffix, adjustable, bracketRoom, returned, first, last, body, hard, gap, denseGap, beforeStop };
  });
}

// Derive the expected hanger from the plain text in the default CJK
// fixtures. Looking only at existing hang boxes misses a missing box
// whose full-width punctuation happened to land on the rail.
export function requireSoftHangs(rows, mode, hanging, punct) {
  const policy = hanging?.hangRight || 'none';
  const upright = mode.startsWith('vertical-');
  for (let i = 0; i + 1 < rows.length; i++) {
    const row = rows[i];
    if (row.hard) continue;
    const ch = row.text.at(-1);
    const stop = '，。、'.includes(ch);
    const other = '」』）》〕〉】］｝”’·'.includes(ch) ||
      (!upright && '？！'.includes(ch)) || ('：；'.includes(ch) && (!upright || !!punct.rotateColon));
    const expected = (policy === 'stops' && stop) || (policy === 'all' && (stop || other));
    if (row.hang !== expected) {
      throw Error('第 ' + (i + 1) + ' 行「' + row.text + '」' + (expected ? '漏挂' : '误挂') + ch);
    }
  }
}

export function liveEdges(p, visual = window.Katsuji.measureBlockVisualLines(p).lines) {
  const rail = rails(p);
  // Clipping a hanging inline-block can also change its baseline in WebKit.
  // Diagnose the clipping before grouping text fragments into rows.
  const range = new Range();
  for (const cell of p.querySelectorAll('.ts-half-punct,.ts-line-end-half')) {
    range.selectNodeContents(cell);
    checkPunctuation(cell, cell.firstElementChild || range, rail, p.textContent.slice(0, 18));
  }
  const groups = physicalRows(p, visual);
  return groups.map(({ key, text, start, prefix, suffix, adjustable, bracketRoom, returned, last, body, hard, gap, denseGap, beforeStop }, i) => {
    const edge = last.hang ? rail.hanging(last.box) : gap;
    if (last.hang) {
      const overhang = body.ruby ? rubyOverhang(p, body.ruby, last.ch, groups[i].first.ruby === body.ruby) : 0;
      requireEdge(gap + overhang, key + ' 正文与行尾标点', edge);
    }
    const checked = !!last.hang || (!hard && i + 1 < groups.length);
    if (checked) {
      requireEdge(visual[i].renderedResidual, key + ' 余量读数', edge, 0.03125);
      if (!visual[i].endRect) throw Error(key + ' 缺少行尾坐标');
      const reported = visual[i].endRect;
      requireEdge(last.hang ? rail.hanging(reported) : rail.trailing(reported), key + ' 行尾坐标', edge, 0.03125);
      const thickness = getComputedStyle(p).writingMode === 'horizontal-tb' ? 'height' : 'width';
      checkRow(reported, last.box, rail, thickness, key + ' 行尾坐标');
    } else if (visual[i].renderedResidual !== null || visual[i].endRect !== null) {
      throw Error(key + ' 普通短行不应报告齐边');
    }
    const crossEdge = getComputedStyle(p).writingMode === 'horizontal-tb' ? last.box.bottom : last.box.left;
    const stop = beforeStop == null ? null : { before: beforeStop, start: rail.hanging(last.box), size: rail.size(last.box) };
    const bracketResidual = bracketRoom > 0 && !suffix ? Math.max(0, edge + returned - bracketRoom) : null;
    return { text, checked, hard: !!hard, start, prefix, suffix, adjustable, bracketResidual, gap, denseGap, edge, hang: !!last.hang, crossEdge, stop };
  });
}

export function plainAdvance(p, text) {
  const sample = p.cloneNode(false);
  // The paragraph can carry important inline-size and padding declarations.
  // A cloned frame must not cap the width of this independent measurement.
  for (const [name, value] of Object.entries({
    position: 'absolute', visibility: 'hidden', 'inline-size': 'max-content',
    'max-inline-size': 'none', 'min-inline-size': '0', 'white-space': 'nowrap',
    'text-indent': '0', padding: '0', border: '0',
  })) sample.style.setProperty(name, value, 'important');
  sample.textContent = text;
  p.after(sample);
  try {
    return rails(sample).width;
  } finally {
    sample.remove();
  }
}

// For homogeneous square-script samples, measure a separate, unbroken copy.
// This also detects lost punctuation gaps: eligibility comes from the text.
export function squareEdges(p, visual, { hangStops } = {}) {
  const rail = rails(p);
  const rows = liveEdges(p, visual);
  for (const [i, row] of rows.entries()) {
    const key = '第 ' + (i + 1) + ' 行「' + row.text + '」';
    requireEdge(row.start, key + ' 行首');
    if (!row.checked) continue;
    const stop = /[，。、]$/u.test(row.text);
    if (stop && hangStops !== undefined && row.hang !== hangStops) throw Error(key + ' 悬挂设置与实排不符');
    const halfStop = stop && hangStops === false;
    const body = row.hang || halfStop ? row.text.slice(0, -1) : row.text;
    const dense = /^[\p{Ideographic}\p{sc=Hiragana}\p{sc=Katakana}]+$/u.test(body);
    let expected = dense ? row.denseGap ?? rail.width - plainAdvance(p, body) : 0;
    if (dense) {
      const nextText = row.hard ? '' : (rows[i + 1]?.text ?? '');
      const [next, following] = [...nextText];
      const half = parseFloat(getComputedStyle(p).fontSize) / 2;
      if (halfStop) {
        if (!row.stop || row.adjustable) throw Error(key + ' 缺少独立的密排半角行尾');
        requireEdge(row.stop.size, key + ' 句读占宽', half);
        requireEdge(row.stop.before, key + ' 句读前末字', expected);
        requireEdge(row.stop.start, key + ' 句读起边', expected);
        expected -= half;
      }
      // Count a whole group. Moving a letter in front of a stop would also
      // move the stop. A formerly hanging mark needs room inside the line.
      if (next && '，。、'.includes(next)) throw Error(key + ' 下行以句读开头');
      let cost = next ? plainAdvance(p, next) : Infinity;
      if (row.hang) cost += half;
      if (following && '，。、'.includes(following) && !p.hasAttribute('data-ts-hang-pad')) cost += half;
      if (expected < -0.05 || expected >= cost + 0.05) {
        throw Error(key + ' 密排断点超出可用行宽');
      }
    }
    requireEdge(row.gap, key + ' 正文', expected);
    requireEdge(row.edge, key + ' 行尾', expected);
  }
  return rows;
}


// Cross-check the diagnostic row numbers with the independently measured
// physical lines. Keep both lists so the reporter can detect lost rows.
export function lineCoverage(visual) {
  const checked = [];
  for (const [i, line] of visual.entries()) {
    if (line.endRect === null && line.renderedResidual === null) continue;
    if (!line.endRect || !Number.isFinite(line.renderedResidual)) throw Error('第 ' + (i + 1) + ' 行的行尾读数不完整');
    checked.push(i);
  }
  return { count: visual.length, checked };
}

// The gallery contains both kinds of line. Every paragraph must contribute
// all its physical breaks, even a paragraph with only short authored lines.
export function galleryEdges() {
  const blocks = [...document.querySelectorAll('.paper p')];
  const planned = window.plannedLines();
  const visual = window.visualLines();
  if (!blocks.length || blocks.length !== planned.length || blocks.length !== visual.length) throw Error('样张缺段');
  const clean = text => text.replace(/[\s\u00ad\u200b]/gu, '');
  return blocks.map((p, index) => {
    const lines = planned[index];
    const actual = visual[index];
    const vertical = getComputedStyle(p).writingMode !== 'horizontal-tb';
    if (!lines.length) {
      const rows = squareEdges(p, actual, { hangStops: document.querySelector('#hang')?.checked });
      return { vertical, ...lineCoverage(actual), rows: rows.flatMap((row, i) => row.checked
        ? [{ i, text: row.text, start: row.start, actual: row.gap, crossEdge: row.crossEdge }] : []), fixed: false };
    }
    const key = '样张第 ' + (index + 1) + ' 段';
    if (lines.length !== actual.length || lines.some((l, i) => clean(l.text) !== clean(actual[i].text))) {
      throw Error(key + ' 计划与实测分行不同');
    }
    const hard = p.querySelectorAll('br').length;
    if (lines.filter(l => l.breakType === 'hard').length !== hard || lines.at(-1).breakType !== 'end') {
      throw Error(key + ' 作者断点不符');
    }
    const rows = plannedEdges(p, lines, {
      label: key, tightContents: true, allowShort: lines.length === hard + 1, textIndent: getComputedStyle(p).textIndent,
      hangStops: document.querySelector('#hang')?.checked,
    });
    for (const row of rows) {
      const line = actual[row.i];
      requireEdge(line.renderedResidual, key + '「' + row.text + '」', row.actual, 0.03125);
      requireEdge(line.endRect?.[vertical ? 'left' : 'bottom'], key + ' 行尾所在行', row.crossEdge);
    }
    return { vertical, fixed: true, ...lineCoverage(actual), rows };
  });
}

// Compare the overlay to the page at its current scroll position. A correct
// number beside the wrong paragraph or a line drawn at the goal can mislead.
export function checkGalleryGuides(paragraphs) {
  const blocks = [...document.querySelectorAll('.paper p')];
  const guides = [...document.querySelectorAll('.guides .guide')];
  if (!blocks.length || paragraphs.length !== blocks.length || guides.length !== blocks.length) {
    throw Error('样张辅助线数量不符');
  }
  const visibleBox = el => {
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height || !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) {
      throw Error('样张标注不可见');
    }
    return rect;
  };
  let count = 0;
  paragraphs.forEach(({ rows, vertical }, i) => {
    const rail = rails(blocks[i]);
    const guide = guides[i];
    const key = '样张第 ' + (i + 1) + ' 段';
    if (guide.closest('section') !== blocks[i].closest('section')) throw Error(key + ' 辅助线跨栏');
    const box = blocks[i].getBoundingClientRect();
    const ruler = visibleBox(guide);
    requireEdge(rail.hanging(ruler), key + ' 虚线', 0, 0.025);
    for (const side of vertical ? ['left', 'right'] : ['top', 'bottom']) {
      requireEdge(ruler[side], key + ' 虚线端点', box[side], 0.025);
    }
    let el = guide.nextElementSibling;
    for (const row of rows) {
      const unfilled = Math.abs(row.actual) >= 0.05;
      if (unfilled) {
        if (!el?.classList.contains('shortfall-line')) throw Error(key + ' 缺少缺口线段');
        const rect = visibleBox(el);
        requireEdge(rail.hanging(rect), key + ' 缺口起点', Math.max(0, row.actual), 0.025);
        requireEdge(rail.trailing(rect), key + ' 缺口终点', Math.min(0, row.actual), 0.025);
        requireEdge(vertical ? rect.left : rect.bottom, key + ' 缺口所在行', row.crossEdge, 0.025);
        el = el.nextElementSibling;
      }
      if (!el?.classList.contains('shortfall') || !el.dataset.residual ||
          el.classList.contains('unfilled') !== unfilled) throw Error(key + ' 偏差标记不符');
      const value = Number(el.dataset.residual);
      requireEdge(value, key + ' 行边标注', row.actual, 0.005);
      const labelBox = visibleBox(el);
      requireEdge(rail.hanging(labelBox), key + ' 标注与段边', rail.trailing(box) - 4, 0.025);
      requireEdge(vertical ? labelBox.left : labelBox.top + 10, key + ' 标注所在行', row.crossEdge, 0.025);
      const label = unfilled ? value.toFixed(1) : value === 0 ? '0' : '≈0';
      if (el.textContent !== label || el.title !== value + ' px') throw Error(key + ' 数值显示不符');
      el = el.nextElementSibling;
      count++;
    }
    if (el && !el.classList.contains('guide')) throw Error(key + ' 多余的行边标记');
  });
  return count;
}
