import { hangingPadPlan } from '../typeset-rules.js';
import { visualMarker } from './dom.js';

const shifts = new WeakMap();

// A distributed ruby can have the right advance while its base is painted
// over the following character. The same document can start laying it out
// correctly once it contains RTL text, so don't cache this result.
function displacedRubyText(doc) {
  const probe = doc.createElement('div');
  probe.style.cssText = 'all:initial!important;position:absolute!important;visibility:hidden!important;' +
    'display:block!important;writing-mode:sideways-lr!important;direction:ltr!important;' +
    'font:16px/1.5 sans-serif!important;inline-size:160px!important;white-space:nowrap!important';
  const ruby = doc.createElement('ruby');
  const rt = doc.createElement('rt');
  for (const el of [ruby, rt]) el.style.cssText = 'all:revert!important;ruby-align:space-around!important';
  rt.style.setProperty('font-size', '0.5em', 'important');
  rt.textContent = 'かなかなかな';
  ruby.append('字', rt);
  probe.append(ruby);
  (doc.body || doc.documentElement).append(probe);
  try {
    const range = doc.createRange();
    range.selectNodeContents(ruby.firstChild);
    const base = range.getBoundingClientRect();
    const box = ruby.getBoundingClientRect();
    const pixel = probe.currentCSSZoom || 1;
    return base.height > 0 && base.top < box.top - pixel && base.bottom < box.bottom - pixel;
  } finally {
    probe.remove();
  }
}

export function alignSidewaysRuby(block, paragraph) {
  if (!paragraph?.editor) return;
  const { document } = paragraph.editor;
  const view = document.defaultView;
  const css = paragraph.source?.css || view.getComputedStyle(block);
  if (css.writingMode !== 'sideways-lr' || css.direction !== 'ltr') return;
  const distributed = [...block.querySelectorAll('ruby,rt')].filter(el => {
    const style = view.getComputedStyle(el);
    return (style.display === 'ruby' || style.display === 'ruby-text') &&
      style.writingMode === css.writingMode && style.direction === css.direction &&
      (style.rubyAlign === 'space-around' || style.rubyAlign === 'space-between') && el.getClientRects().length;
  });
  if (!distributed.length || !displacedRubyText(document)) return;
  for (const el of distributed) paragraph.editor.style(el, 'ruby-align', 'center');
}

// Some layout engines displace inline-blocks in sideways-lr when an inline
// establishes a bidi context. Text and ordinary inline markers stay put.
// Probe the two triggers separately so unaffected browsers keep native flow.
function shiftedBoxes(doc) {
  if (shifts.has(doc)) return shifts.get(doc);
  const probe = doc.createElement('div');
  probe.style.cssText = 'all:initial!important;position:absolute!important;visibility:hidden!important;' +
    'display:block!important;writing-mode:sideways-lr!important;inline-size:100px!important;padding-inline-end:4px!important';
  const cell = doc.createElement('span');
  cell.style.cssText = 'all:unset!important;display:inline-block!important;inline-size:10px!important;block-size:10px!important';
  const ruby = doc.createElement('ruby');
  const rt = doc.createElement('rt');
  rt.textContent = 'じ';
  ruby.append('字', rt);
  const isolate = doc.createElement('bdi');
  isolate.style.cssText = 'all:unset!important;unicode-bidi:isolate!important';
  isolate.textContent = 'A';
  probe.append(cell);
  (doc.body || doc.documentElement).append(probe);
  try {
    const start = cell.getBoundingClientRect().bottom;
    const displaced = node => {
      probe.append(node);
      const moved = Math.abs(cell.getBoundingClientRect().bottom - start) > 0.5;
      node.remove();
      return moved;
    };
    const result = { ruby: displaced(ruby), bidi: displaced(isolate) };
    shifts.set(doc, result);
    return result;
  } finally {
    probe.remove();
  }
}

export function prepareSideways(block, source, hanging) {
  const { css, elements } = source;
  if (css.writingMode !== 'sideways-lr') return;
  if (!hangingPadPlan(hanging).end && !parseFloat(css.paddingInlineEnd) && !parseFloat(css.borderInlineEndWidth)) return;
  const ruby = elements.some(e => !e.omitted && e.node.localName === 'ruby');
  const bidi = elements.some(e => !e.omitted && !e.atomic && e.style.unicodeBidi !== 'normal');
  if (!ruby && !bidi) return;
  const shifted = shiftedBoxes(block.ownerDocument);
  source.isolateRuby = ruby && shifted.ruby;
  source.checkSideways = bidi && shifted.bidi;
}

// Wrapping a bidi run in an inline-block would lose its internal breaks.
// Measure each painted box next to an empty inline instead. Read the original
// boxes first: inserting the markers can itself change which lines are shifted.
export function alignSidewaysBoxes({ block, editor, source }) {
  const view = editor.document.defaultView;
  const boxes = [...block.querySelectorAll('[data-ts-plan-punct],[data-ts-plan-ruby]')];
  for (const { node, atomic, style } of source.elements) {
    if (!atomic || style.position !== 'static' || style.transform !== 'none' || style.translate !== 'none') continue;
    if (/^inline-(block|flex|grid|table)$/.test(style.display) ||
        /^(img|svg|video|canvas|math|input|button|textarea|select|iframe|object|embed)$/.test(node.localName)) boxes.push(node);
  }
  const pairs = boxes.map(box => {
    const zoom = box.currentCSSZoom || 1;
    const margin = parseFloat(view.getComputedStyle(box).marginBottom);
    const start = box.getBoundingClientRect().bottom + margin * zoom;
    const marker = visualMarker(editor.document, 'data-ts-plan-edge-hang', 'probe');
    marker.style.cssText = 'display:inline!important;visibility:hidden!important';
    return { box, start, zoom, marker };
  });
  try {
    for (const { box, marker } of pairs) box.before(marker);
    for (const pair of pairs) {
      const anchor = pair.marker.getClientRects()[0];
      if (anchor) pair.offset = anchor.bottom - pair.start;
    }
  } finally {
    for (const { marker } of pairs) marker.remove();
  }
  for (const { box, offset, zoom } of pairs) {
    if (Math.abs(offset) > 1 / 32) editor.style(box, 'translate', '0 ' + offset / zoom + 'px');
  }
}
