/** 可撤销的段落样式、字身盒和间距盒。探针与正文使用相同的盒样式。 */
import { isCenterFixed } from '../../text/punctuation-rules.js';
import { gapInsertSide } from '../typeset-rules.js';
import { inlineWidth, span, unitPoint, widthOfPart } from './dom.js';
import { cjkPunctuation, gapBetween, hanBoundary } from './recipe.js';

export function px(el, property, value) {
  el.style.setProperty(property, value + 'px', 'important');
}

export function gapStyle(el, width, natural = 0, scale = 1) {
  if (el.dataset.tsPlanGapKind === 'word') {
    el.style.setProperty('margin-inline-end', (width - natural) / scale + 'px', 'important');
  } else {
    px(el, 'inline-size', Math.max(0, width) / scale);
  }
}

export function punctStyle(el, width, shift, scale) {
  px(el, 'inline-size', width / scale);
  px(el.firstElementChild, 'margin-inline-start', shift / scale);
}

function alignmentFactor(align) {
  if (align === 'center' || align === '-webkit-center') return 0.5;
  if (align === 'end' || align === 'right' || align === '-webkit-right') return 1;
  return 0;
}

// The engine owns spacing and break selection for both kinds of measurement.
export function setTextFlow(block, css, editor, relax) {
  if (css.textAlign === 'justify') editor.style(block, 'text-align', 'start');
  if (css.textAlignLast === 'justify') editor.style(block, 'text-align-last', 'auto');
  if (css.textWrapStyle && css.textWrapStyle !== 'auto') editor.style(block, 'text-wrap-style', 'auto');
  if (relax && css.lineBreak !== 'anywhere') editor.style(block, 'line-break', 'anywhere');
}

export function setBlockStyles(block, source, editor, relax) {
  const view = block.ownerDocument.defaultView;
  const { css } = source;
  const align = alignmentFactor(css.textAlign);
  const last = css.textAlignLast === 'auto' ? align : alignmentFactor(css.textAlignLast);
  setTextFlow(block, css, editor, relax);
  // The browser treats every generated break as the end of a paragraph.
  // Measure from the start edge before applying either kind of alignment.
  if (align) editor.style(block, 'text-align-last', 'start');
  else if (css.textAlignLast !== 'auto') editor.style(block, 'text-align-last', 'auto');
  editor.style(block, 'text-wrap-mode', 'nowrap');
  editor.style(block, 'text-autospace', 'no-autospace');
  editor.style(block, 'text-spacing-trim', 'space-all');
  if (css.hangingPunctuation && css.hangingPunctuation !== 'none') editor.style(block, 'hanging-punctuation', 'none');
  for (const node of source.inline) {
    const style = view.getComputedStyle(node);
    if (style.textWrapMode === 'wrap') editor.style(node, 'text-wrap-mode', 'nowrap');
    if (style.hangingPunctuation && style.hangingPunctuation !== 'none') editor.style(node, 'hanging-punctuation', 'none');
    if (style.textAutospace && style.textAutospace !== 'no-autospace') {
      editor.style(node, 'text-autospace', 'no-autospace');
    }
  }
  editor.attribute(block, 'data-ts-plan', '1');
  return { normal: align, last };
}

export function prepareBoxes(source, editor, hanFallback) {
  const { units, vertical } = source;
  const document = editor.document;
  const range = document.createRange();
  const gaps = new Map();
  const punctuation = new Map();
  // Use the original Range only to distinguish wide punctuation from narrow
  // marks that must stay in the shaped run.
  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    if (cjkPunctuation(u) && u.parts.length === 1 && (gapInsertSide(u.text) || isCenterFixed(u.text))) {
      const width = widthOfPart(range, editor, u.parts[0], vertical);
      if (width >= u.piece.em * 0.875) {
        punctuation.set(i, { unit: u, index: i, scale: u.parts[0].scale,
          verticalGlyph: u.piece.style.writingMode.startsWith('vertical-') });
      }
    }
    if (u.kind === 'space') {
      const left = units[i - 1];
      const right = units[i + 1];
      const hanWeight = hanFallback && hanBoundary(left, right) ? 1 : 0;
      gaps.set(i + 1, { index: i + 1, space: u, boxes: [], shrink: 0, hanWeight });
    } else if (i > 0 && units[i - 1].kind !== 'space' &&
        u.kind !== 'preserved' && units[i - 1].kind !== 'preserved') {
      const left = units[i - 1].kind === 'wbr' ? units[i - 2] : units[i - 1];
      const spec = gapBetween(left, u, null, 0, source.spacing.get(i));
      if (spec) gaps.set(i, { shrink: 0, ...spec, index: i, boxes: [] });
      else if (hanFallback && hanBoundary(left, u)) {
        gaps.set(i, { index: i, type: 'han', width: 0, stretch: 0, shrink: 0, boxes: [], hanWeight: 1 });
      }
    }
  }
  for (const [index, punct] of punctuation) {
    const el = span(document, 'data-ts-plan-punct', index);
    const glyph = span(document, 'data-ts-plan-glyph');
    el.appendChild(glyph);
    punct.el = editor.wrap(punct.unit.parts[0], el, glyph);
    punct.unit.leadingBox = punct.unit.trailingBox = el;
    el.style.setProperty('inline-size', 'max-content', 'important');
    px(glyph, 'margin-inline-start', 0);
  }
  for (const gap of gaps.values()) {
    gap.scale = (gap.space || units[gap.index]).parts[0].scale;
    if (gap.type === 'han') continue;
    if (gap.space) {
      for (const part of gap.space.parts) {
        const box = span(document, 'data-ts-plan-gap', gap.index);
        // First let the browser collapse adjacent source spaces, including
        // spans that straddle an author tag or an optional break.
        box.dataset.tsPlanGapKind = 'word';
        gap.boxes.push(editor.wrap(part, box));
      }
      gap.space.leadingBox = gap.boxes[0];
      gap.space.trailingBox = gap.boxes[gap.boxes.length - 1];
    } else {
      const box = span(document, 'data-ts-plan-gap', gap.index);
      box.dataset.tsPlanGapKind = gap.type;
      gap.boxes.push(editor.insert(unitPoint(editor, units[gap.index], 'from'), box));
    }
    // Word spaces retain their native advance until a chosen break consumes them.
    if (!gap.space) gapStyle(gap.boxes[0], 0);
  }
  // The two edges of a partial text Range may be rounded independently.
  // Read all complete glyphs together, before applying any half widths.
  for (const punct of punctuation.values()) {
    const rect = punct.el.firstElementChild.getBoundingClientRect();
    punct.width = inlineWidth(rect, vertical) / editor.zoom;
  }
  for (const gap of gaps.values()) {
    if (!gap.space) continue;
    const natural = gap.boxes.reduce((sum, box) =>
      sum + inlineWidth(box.getBoundingClientRect(), vertical) / editor.zoom, 0);
    const i = gap.index;
    Object.assign(gap, gapBetween(units[i - 2], units[i], gap.space, natural, source.spacing.get(i)));
  }
  for (const gap of gaps.values()) {
    if (!gap.space || gap.type === 'word') continue;
    for (const box of gap.boxes) {
      box.dataset.tsPlanGapKind = gap.type;
      gapStyle(box, 0);
    }
  }
  return { gaps, punctuation };
}
