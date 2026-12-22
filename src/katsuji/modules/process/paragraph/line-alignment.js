/** 按固定断点排完行内各缝后，才把余量分到行首。 */
import { gapStyle, px } from './boxes.js';
import { blockInlineEnd, createEditor, inlineStart, inlineWidth, layoutScale, markerInlineEnd, span, unitPoint, visualMarker } from './dom.js';

// Relative positioning moves the painted fragment without changing its
// advance. Measure all such elements together so nested offsets, percentages
// and different writing directions are accounted for exactly once.
export function measureRelativeOffsets(block, source) {
  const entries = source.elements.filter(el => !el.omitted && el.style.position === 'relative');
  if (!entries.length) return;
  const mode = source.css.writingMode;
  const editor = createEditor(block);
  const start = el => inlineStart(el.getBoundingClientRect(), mode);
  const offsets = new Map(entries.map(({ node }) => [node, start(node)]));
  try {
    for (const { node } of entries) editor.style(node, 'inset', 'auto');
    for (const [node, before] of offsets) offsets.set(node, (before - start(node)) / editor.zoom);
  } finally {
    editor.reset();
  }
  if (![...offsets.values()].some(Boolean)) return;
  function offset(node) {
    for (let n = node; n && n !== block; n = n.parentElement) {
      if (offsets.has(n)) return offsets.get(n);
    }
    return 0;
  }
  for (const unit of source.units) {
    unit.startOffset = offset(unit.parts[0].node);
    unit.endOffset = offset(unit.parts.at(-1).node);
  }
  source.relativeOffset = offset;
}

export function accountForOffset(state, marker, last) {
  if (!state.source.relativeOffset) return;
  // A marker still inside the same positioned ancestor moves with the text.
  const shift = last.endOffset - state.source.relativeOffset(marker.parentElement);
  if (shift) px(marker, 'margin-inline-start', localSize(marker, shift * state.editor.zoom, layoutScale(state.editor.document)));
}

export function alignmentMarker(document) {
  // An atomic box can reorder adjacent bidi isolates in sideways text.
  const el = visualMarker(document, 'data-ts-plan-gap', 'align');
  el.style.setProperty('display', 'inline', 'important');
  return el;
}

function markTabs(line, units, editor) {
  const tabs = [];
  for (let i = line.start.nextVisibleStart; i < line.end.visibleEnd; i++) {
    const unit = units[i];
    if (!unit.tabs) continue;
    const first = unit.parts[0];
    const last = unit.parts.at(-1);
    for (const part of unit.tabs) {
      const tab = span(editor.document, 'data-ts-plan-gap', 'tab');
      tab.style.setProperty('display', 'inline', 'important');
      editor.wrap(part, tab);
      if (part.node === first.node && part.from === first.from) unit.leadingBox = tab;
      if (part.node === last.node && part.to === last.to) unit.trailingBox = tab;
      tabs.push(tab);
    }
  }
  return tabs;
}

// Keep the indent and the alignment outside the first inline decoration,
// before any negative margin used to hang an opening mark.
export function placeLineStart({ source, editor, inlineEdges, alignment }, line, first, terminal) {
  const factor = terminal && !line.measured.pulledStop ? alignment.last : alignment.normal;
  // Even a line that was full in the probe can have a positive remainder
  // after its native shaping and spacing limits have been checked.
  const move = factor > 0 && (!terminal || line.measured.pulledStop || line.fit.residual > 0);
  if (!move && !line.indent) return;
  const tabs = move ? markTabs(line, source.units, editor) : [];
  let position = unitPoint(editor, first, 'from');
  let scale = first.parts[0].scale;
  for (let parent = position.node.parentElement; inlineEdges.get(parent)?.from === first.index; parent = parent.parentElement) {
    scale = inlineEdges.get(parent).scale;
    position = { node: parent, side: 'before' };
  }

  // Even a zero-width sibling can let a native reading extend over the
  // start of the line. Move the original ruby (or its eventual merged box).
  const ruby = !source.isolateRuby && position.node.localName === 'ruby' ? position.node : null;
  if (line.indent) {
    if (ruby) line.rubyIndent = ruby;
    else {
      const indent = visualMarker(editor.document, 'data-ts-plan-gap', 'indent');
      gapStyle(indent, line.indent, 0, scale);
      if (line.indent < 0) px(indent, 'margin-inline-start', line.indent / scale);
      editor.insert(position, indent);
    }
  }
  if (move) {
    const head = ruby || editor.insert(position, alignmentMarker(editor.document));
    line.alignment = { head, tabs, factor };
  }
}

// All measurements are in viewport pixels. Round to a layout tick before
// converting back to the local CSS zoom of a tab, a marker or a ruby.
function localSize(el, width, scale) {
  const ticks = Math.round(width * scale);
  return (ticks > 0 ? ticks + 0.25 : ticks) / scale / (el.currentCSSZoom || 1);
}

function moveStarts(editor, moves) {
  if (!moves.length) return;
  const scale = layoutScale(editor.document);
  const edits = moves.map(([head, width]) => {
    const ruby = head.localName === 'ruby';
    const el = ruby ? head.closest('ruby[data-ts-jukugo-merged]') || head : head;
    const base = ruby ? parseFloat(editor.document.defaultView.getComputedStyle(el).marginInlineStart) || 0 : 0;
    return [el, base + localSize(el, width, scale)];
  });
  for (const [el, value] of edits) {
    if (el.localName === 'ruby') editor.style(el, 'margin-inline-start', value + 'px');
    else px(el, 'margin-inline-end', value);
  }
}

export function fixLineOrigins({ source, lines, editor }) {
  const indents = [];
  const tabs = [];
  for (const line of lines) {
    if (line.rubyIndent) indents.push([line.rubyIndent, line.indent * editor.zoom]);
    if (line.alignment) tabs.push(...line.alignment.tabs);
  }
  moveStarts(editor, indents);
  if (!tabs.length) return;
  // Shifting a line must not select a different tab stop.
  const scale = layoutScale(editor.document);
  const widths = tabs.map(tab => localSize(tab, inlineWidth(tab.getBoundingClientRect(), source.vertical), scale));
  for (const [i, tab] of tabs.entries()) {
    tab.style.removeProperty('display');
    px(tab, 'inline-size', widths[i]);
  }
}

export function alignLines({ block, source: { css }, lines, editor }) {
  const moves = [];
  let rail;
  for (const { alignment, marker } of lines) {
    if (!alignment) continue;
    rail ??= blockInlineEnd(block, css);
    const { head, tail, factor } = alignment;
    const remaining = rail - markerInlineEnd(marker || tail, css.writingMode);
    if (remaining > 0) moves.push([head, remaining * factor]);
  }
  moveStarts(editor, moves);
}
