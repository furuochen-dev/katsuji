export function createEditor(block) {
  const document = block.ownerDocument;
  const journal = [];
  const splits = new Map();
  const editedStyles = new Map();

  function fragments(node) {
    if (!splits.has(node)) splits.set(node, [{ node, from: 0, to: node.length }]);
    return splits.get(node);
  }

  function point(part, edge) {
    const { node } = part;
    if (!part.text) return { node, side: edge === 'from' ? 'before' : 'after' };
    const pieces = fragments(node);
    const offset = part[edge];
    const piece = pieces.find((piece) => edge === 'from'
      ? piece.from <= offset && offset < piece.to
      : piece.from < offset && offset <= piece.to);
    return { node: piece.node, offset: offset - piece.from, source: node };
  }

  function splitText(node, offset) {
    const next = node.splitText(offset);
    journal.push(() => {
      if (node.nextSibling === next) {
        node.appendData(next.data);
        next.remove();
      }
    });
    return next;
  }

  function split(position) {
    const { node, offset, source } = position;
    const next = splitText(node, offset);
    if (source) {
      const pieces = fragments(source);
      const index = pieces.findIndex((piece) => piece.node === node);
      const piece = pieces[index];
      const end = piece.to;
      piece.to = piece.from + offset;
      pieces.splice(index + 1, 0, { node: next, from: piece.to, to: end });
    }
    return next;
  }

  function insert(position, marker) {
    const { node } = position;
    if (position.side === 'before' || position.offset === 0) node.before(marker);
    else if (position.side === 'after' || position.offset === node.length) node.after(marker);
    else split(position).before(marker);
    journal.push(() => marker.remove());
    return marker;
  }

  function wrap(part, wrapper, inner = wrapper) {
    const end = point(part, 'to');
    if (part.text && end.offset < end.node.length) split(end);
    const start = point(part, 'from');
    const content = part.text && start.offset > 0 ? split(start) : start.node;
    content.before(wrapper);
    inner.appendChild(content);
    journal.push(() => {
      if (wrapper.contains(content)) wrapper.before(content);
      wrapper.remove();
    });
    return wrapper;
  }

  function style(el, name, value) {
    if (!editedStyles.has(el)) editedStyles.set(el, { original: el.getAttribute('style'), names: new Map() });
    const record = editedStyles.get(el);
    const { names } = record;
    if (!names.has(name)) names.set(name, {
      value: el.style.getPropertyValue(name), priority: el.style.getPropertyPriority(name), applied: value,
    });
    el.style.setProperty(name, value, 'important');
    names.get(name).applied = el.style.getPropertyValue(name);
    // Synchronize the serialized attribute with CSSOM before it is removed.
    // Otherwise an immediate probe/reset can leave a new style="" behind.
    record.applied = el.getAttribute('style');
  }

  function attribute(el, name, value) {
    const previous = el.getAttribute(name);
    el.setAttribute(name, value);
    journal.push(() => {
      if (el.getAttribute(name) !== value) return;
      if (previous == null) el.removeAttribute(name);
      else el.setAttribute(name, previous);
    });
  }

  function reset() {
    for (let i = journal.length - 1; i >= 0; i--) journal[i]();
    for (const [el, { original, applied, names }] of editedStyles) {
      if (el.getAttribute('style') === applied) {
        if (original == null) el.removeAttribute('style');
        else el.setAttribute('style', original);
        continue;
      }
      for (const [name, previous] of names) {
        if (el.style.getPropertyValue(name) !== previous.applied ||
            el.style.getPropertyPriority(name) !== 'important') continue;
        if (previous.value) el.style.setProperty(name, previous.value, previous.priority);
        else el.style.removeProperty(name);
      }
      if (!el.style.length && el.getAttribute('style') === '') el.removeAttribute('style');
    }
  }

  return { document, zoom: block.currentCSSZoom || 1, point, insert, wrap, splitText, style, attribute, reset, undo: action => journal.push(action) };
}

export function unitPoint(editor, unit, edge) {
  const before = edge === 'from';
  const box = before ? unit.leadingBox : unit.trailingBox;
  if (box) return { node: box, side: before ? 'before' : 'after' };
  return editor.point(before ? unit.parts[0] : unit.parts[unit.parts.length - 1], edge);
}

export function applyRangePoint(range, which, point) {
  const method = which === 'start' ? 'setStart' : 'setEnd';
  if (point.side) range[method + (point.side === 'before' ? 'Before' : 'After')](point.node);
  else range[method](point.node, point.offset);
}

// The caller consumes each Range immediately, before moving it to the
// next candidate. Browsers update every live Range on each DOM mutation.
export function sourceRange(range, editor, units, from, to) {
  applyRangePoint(range, 'start', unitPoint(editor, units[from], 'from'));
  applyRangePoint(range, 'end', unitPoint(editor, units[to - 1], 'to'));
  return range;
}

export function span(document, attribute, value = '') {
  const element = document.createElement('span');
  element.setAttribute(attribute, value);
  return element;
}

export function inlineWidth(rect, vertical) {
  return vertical ? rect.height : rect.width;
}

const grids = new WeakMap();

// Read the document's layout grid once. Device pixels are unrelated to
// the fractional CSS lengths used by the inline layout engine.
function layoutGrid(document) {
  if (grids.has(document)) return grids.get(document);
  const ruler = document.createElement('span');
  // 0.012px is between half and one full step on both 60 and 64 steps/px
  // grids. Only a round-to-nearest engine gives it a nonzero height.
  ruler.style.cssText = 'all:initial!important;position:absolute!important;visibility:hidden!important;' +
    'display:block!important;width:calc(1px / 60)!important;height:0.012px!important;';
  const root = document.body || document.documentElement;
  ruler.style.setProperty('zoom', 1 / (root.currentCSSZoom || 1), 'important');
  root.appendChild(ruler);
  try {
    const css = document.defaultView.getComputedStyle(ruler);
    const width = parseFloat(css.width);
    const scale = width > 0 && width < 1 ? Math.round(1 / width) : 64;
    const grid = { scale, nearest: parseFloat(css.height) > 0 };
    grids.set(document, grid);
    return grid;
  } finally {
    ruler.remove();
  }
}

export function layoutScale(document) {
  return layoutGrid(document).scale;
}

// The computed padding may still be the authored value. Keep the
// fractional CSS pixel until scaling, then snap on the browser's grid.
export function inlinePadding(el, css, side) {
  const value = parseFloat(css['paddingInline' + side]) || 0;
  const zoom = el.currentCSSZoom || 1;
  if (!value || Number.isInteger(value * zoom)) return value;
  const typed = el.computedStyleMap?.().get('padding-inline-' + side.toLowerCase());
  const px = typed?.unit === 'px' ? typed.value : value;
  // Percentages and mixed calc() expressions have already been snapped
  // when resolved against the containing block. Recover that step from
  // the CSSOM decimal (e.g. 11.6406 for 11.640625) without truncating again.
  const resolved = typed && typed.unit !== 'px';
  const { scale, nearest } = layoutGrid(el.ownerDocument);
  // Match single-precision CSS length arithmetic at exact grid boundaries.
  const scaled = Math.fround(Math.fround(px) * zoom);
  const steps = Math.fround(scaled * scale);
  return (nearest || resolved ? Math.round(steps) : Math.floor(steps)) / scale / zoom;
}

export function widthOfPart(range, editor, part, vertical) {
  applyRangePoint(range, 'start', editor.point(part, 'from'));
  applyRangePoint(range, 'end', editor.point(part, 'to'));
  return inlineWidth(range.getBoundingClientRect(), vertical) / editor.zoom;
}

const borderWidths = new WeakMap();

// CSSOM can report the authored border instead of the width snapped by the
// renderer under CSS zoom or a fractional device pixel ratio. Measure
// once per document, scale and border size.
function borderWidth(el, css, side) {
  const border = parseFloat(css['borderInline' + side + 'Width']) || 0;
  const zoom = el.currentCSSZoom || 1;
  if (!border || (zoom === 1 && Number.isInteger(border))) return border;
  const doc = el.ownerDocument;
  const root = doc.body || doc.documentElement;
  const key = [doc.defaultView.devicePixelRatio, zoom, border].join('/');
  let cache = borderWidths.get(doc);
  if (!cache) borderWidths.set(doc, cache = new Map());
  if (cache.has(key)) return cache.get(key);
  const ruler = doc.createElement('div');
  // Re-parsing CSSOM's rounded decimals (e.g. 0.888889px) can truncate an
  // already snapped border a second time. Add less than a layout tick.
  ruler.style.cssText = 'all:initial!important;position:absolute!important;visibility:hidden!important;' +
    'display:block!important;width:0!important;height:0!important;zoom:' + zoom / (root.currentCSSZoom || 1) +
    '!important;border-left:' + (border + 0.0001) + 'px solid!important';
  root.append(ruler);
  try {
    const used = ruler.getBoundingClientRect().width / zoom;
    if (!(used > 0)) return border;
    if (cache.size >= 64) cache.clear();
    cache.set(key, used);
    return used;
  } finally {
    ruler.remove();
  }
}

export function blockInlineWidth(block, vertical) {
  const css = block.ownerDocument.defaultView.getComputedStyle(block);
  const padding = inlinePadding(block, css, 'Start') + inlinePadding(block, css, 'End');
  const border = borderWidth(block, css, 'Start') + borderWidth(block, css, 'End');
  const used = parseFloat(css.inlineSize);
  const client = (vertical ? block.clientHeight : block.clientWidth) - padding;
  if (!Number.isFinite(used)) return client;
  const content = css.boxSizing === 'border-box' ? used - padding - border : used;
  return client < content - 1 ? client : content;
}

export function inlineStart(rect, writingMode) {
  if (writingMode === 'sideways-lr') return -rect.bottom;
  return writingMode === 'horizontal-tb' ? rect.left : rect.top;
}

export function inlineEnd(rect, writingMode) {
  if (writingMode === 'sideways-lr') return -rect.top;
  return writingMode === 'horizontal-tb' ? rect.right : rect.bottom;
}

export function blockInset(block, css, side) {
  return inlinePadding(block, css, side) + borderWidth(block, css, side);
}

export function blockInlineEnd(block, css) {
  return inlineEnd(block.getBoundingClientRect(), css.writingMode) - blockInset(block, css, 'End') * (block.currentCSSZoom || 1);
}

export function clonesDecoration(css) {
  return (css.boxDecorationBreak || css.webkitBoxDecorationBreak) === 'clone';
}

export function markerInlineEnd(marker, writingMode) {
  const rect = marker.getClientRects()[0];
  if (!rect) return undefined;
  const view = marker.ownerDocument.defaultView;
  let end = inlineEnd(rect, writingMode);
  for (let el = marker.parentElement; el && !el.hasAttribute('data-ts-plan'); el = el.parentElement) {
    const css = view.getComputedStyle(el);
    if (css.display !== 'inline' || !clonesDecoration(css)) continue;
    end += (parseFloat(css.marginInlineEnd) + borderWidth(el, css, 'End') +
      inlinePadding(el, css, 'End')) * (el.currentCSSZoom || 1);
  }
  return end;
}

export function visualMarker(document, attribute, value) {
  const marker = span(document, attribute, value);
  marker.setAttribute('aria-hidden', 'true');
  return marker;
}

// Generated whitespace keeps a chosen boundary without adding a newline to
// the selected text or an authored hard break to the paragraph.
export function insertSoftBreak(editor, position) {
  return editor.insert(position, visualMarker(editor.document, 'data-ts-soft-break', ''));
}
