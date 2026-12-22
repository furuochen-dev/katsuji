/** 2′：确定正文框，保留作者外框和不可拆分组所需的空间。 */
import { naturalAdvance } from '../../core/probe-dom.js';
import { gapInsertSide, resolveHangingPunctuation } from '../typeset-rules.js';
import { blockInlineWidth, createEditor, inlinePadding, inlineWidth, layoutScale } from './dom.js';

// Count CSS em units in the available measure, never characters in the text.
// A CSS length such as 10em may have been truncated to a layout tick already.
export function emFrame(width, em, hanging, scale, minimum = 0) {
  if (!(width > 0 && em > 0 && scale > 0) || !Number.isFinite(width + em + scale)) return null;
  const { hangLeft, hangRight } = resolveHangingPunctuation(hanging);
  const available = Math.round(width * scale);
  const unit = em * scale;
  // An opening mark that only hangs into the first-line indent needs no
  // external gutter. Reserve the minimum on each side, then center the body.
  const left = hangLeft ? 0.5 : 0;
  const right = hangRight === 'none' ? 0 : 0.5;
  const count = Math.ceil((available + 1) / unit - left - right) - 1;
  if (count < 1) return null;
  const minStart = Math.floor(left * unit);
  const minEnd = Math.floor(right * unit);
  const limit = available - minStart - minEnd;
  const required = Math.ceil(minimum * scale - 1e-6);
  if (required > limit) return null;
  const body = Math.max(required, Math.min(limit, Math.ceil(count * unit)));
  const rest = available - body;
  const start = Math.max(minStart, Math.min(rest - minEnd, Math.floor(rest / 2)));
  return { width: body / scale, start: start / scale, end: (rest - start) / scale };
}

function flexibleUnit(unit) {
  return unit.kind === 'space' || unit.kind === 'soft' || unit.kind === 'wbr' || unit.westPunctuation ||
    (unit.kind === 'punct' && gapInsertSide(unit.text));
}

// Batch only independent, contiguous single ideographs in the same
// non-overlapping text run. One em selects a trial length, never a width.
const ideograph = /^\p{Unified_Ideograph}$/u;
function batchEnd(units, points, k, from, width) {
  const first = units[from];
  if (!first.isHan || !ideograph.test(first.text)) return k;
  const limit = Math.min(points.length, k + Math.floor(width / first.piece.em) - 1);
  if (limit <= k + 1 || parseFloat(first.piece.style.letterSpacing) < 0) return k;
  let last = k;
  while (last + 1 < limit) {
    const index = from + last + 1 - k;
    const next = units[index];
    if (points[last].nextVisibleStart !== index || points[last + 1].visibleEnd !== index + 1 ||
        next.piece !== first.piece || next.parts.length !== 1 || !ideograph.test(next.text)) break;
    last++;
  }
  return last;
}

// Lower bound for indivisible groups. Use the finest legal boundaries,
// including emergency word breaks. Count only rigid advances. In particular,
// a compressible mark, a native reading or an optional hyphen cannot by
// itself force a wider frame. Measure contiguous text runs, not code points.
function minimumMeasure(block, { units, vertical }, sections, width) {
  const range = block.ownerDocument.createRange();
  const zoom = block.currentCSSZoom || 1;
  const available = width * zoom;
  function advance(part, last = part) {
    range.setStart(part.node, part.from);
    range.setEnd(part.node, last.to);
    let result = 0;
    for (const rect of range.getClientRects()) result += inlineWidth(rect, vertical);
    return result;
  }
  function boxAdvance(node) {
    if (node.localName === 'ruby') return 0;
    if (node.getClientRects().length) return inlineWidth(node.getBoundingClientRect(), vertical);
    // display:contents owns no principal box, but the group still advances.
    range.selectNodeContents(node);
    return inlineWidth(range.getBoundingClientRect(), vertical);
  }
  let required = 0;
  for (const { emergency: points } of sections) {
    for (let k = 1; k < points.length; k++) {
      const from = points[k - 1].nextVisibleStart;
      const to = points[k].visibleEnd;
      if (from >= to) continue;
      // Even one grapheme can have a different size from the paragraph.
      // Read it in place without allocating or inserting a probe per glyph.
      const first = units[from];
      if (to === from + 1 && first.parts.length === 1 && first.parts[0].text) {
        if (flexibleUnit(first)) continue;
        const part = first.parts[0];
        // If all fragments fit together, no member can widen the frame.
        // Otherwise check each once, including any oversize first letter.
        const last = batchEnd(units, points, k, from, width);
        if (last === k || advance(part, units[from + last - k].parts[0]) > available) {
          for (let i = from; i <= from + last - k; i++) {
            const glyph = units[i].parts[0];
            if (advance(glyph) > available) required = Math.max(required, naturalAdvance(glyph, vertical));
          }
        }
        k = last;
        continue;
      }
      let atomic = 0;
      const runs = [];
      let run;
      for (let i = from; i < to; i++) {
        const u = units[i];
        if (flexibleUnit(u)) continue;
        for (const part of u.parts) {
          if (!part.text) {
            atomic += boxAdvance(part.node);
          } else if (run?.node === part.node && run.to === part.from) run.to = part.to;
          else {
            run = { ...part };
            runs.push(run);
          }
        }
      }
      const estimate = runs.reduce((sum, text) => sum + advance(text), atomic);
      if (estimate <= available) continue;
      const exact = runs.reduce((sum, text) => sum + naturalAdvance(text, vertical), atomic);
      required = Math.max(required, exact);
    }
  }
  const scale = layoutScale(block.ownerDocument);
  return Math.round(required * scale) / scale / zoom;
}

// One reversible edit surrounds both live and planned layout. Fixed content
// boxes need a matching reduction in inline-size when padding is added.
export function snapBlockMeasure(block, source, hanging, sections) {
  const { css, vertical } = source;
  const em = parseFloat(css.fontSize);
  const scale = layoutScale(block.ownerDocument) * (block.currentCSSZoom || 1);
  const width = blockInlineWidth(block, vertical);
  let frame = emFrame(width, em, hanging, scale);
  if (!frame) return null;
  const minimum = minimumMeasure(block, source, sections, frame.width);
  if (minimum > frame.width) frame = emFrame(width, em, hanging, scale, minimum);
  if (!frame) return null;
  const { hangLeft, hangRight } = resolveHangingPunctuation(hanging);
  const gutter = hangLeft || hangRight !== 'none';
  if (!frame.start && !frame.end) return { gutter, reset() {} };
  const outerSize = () => inlineWidth(block.getBoundingClientRect(), vertical);
  const outer = outerSize();
  const start = inlinePadding(block, css, 'Start') + frame.start;
  const end = inlinePadding(block, css, 'End') + frame.end;
  const editor = createEditor(block);
  let applied = false;
  try {
    const write = (name, value) => {
      const px = editor.zoom === 1 ? value : value + 0.25 / scale;
      editor.style(block, name, px + 'px');
    };
    write('padding-inline-start', start);
    write('padding-inline-end', end);
    const matches = () => Math.abs(blockInlineWidth(block, vertical) - frame.width) * scale < 0.5;
    if (css.boxSizing === 'content-box' && !matches()) write('inline-size', frame.width);
    // A min-size, flex sizing or an animation can prevent the change. Never
    // plan against a width which the author’s layout did not actually accept.
    if (!matches() || Math.abs(outerSize() - outer) * layoutScale(block.ownerDocument) > 1) return null;
    applied = true;
    return { gutter, reset: editor.reset };
  } finally {
    if (!applied) editor.reset();
  }
}
