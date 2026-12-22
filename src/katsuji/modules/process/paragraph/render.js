/** 断点已经选定后，按第 3、4、5、5′ 步依次落字并核对行边。 */
import { mergeJukugoRubies, unmergeOne } from '../../core/jukugo.js';
import { gapStyle, punctStyle, px } from './boxes.js';
import { blockInlineEnd, layoutScale, markerInlineEnd, span, unitPoint, visualMarker } from './dom.js';
import { accountForOffset, alignLines, alignmentMarker, fixLineOrigins, placeLineStart } from './line-alignment.js';
import { scoreLine } from './fit.js';
import { alignSidewaysBoxes, alignSidewaysRuby } from './sideways.js';
import { isolateRubies, outerRubies } from './ruby.js';
import { shiftOf } from './recipe.js';

function insertWesternHang(editor, position, side, advance, scale) {
  if (!(advance > 0)) return null;
  const marker = visualMarker(editor.document, 'data-ts-plan-edge-hang', side);
  px(marker, 'margin-inline-' + side, -advance / scale);
  return editor.insert(position, marker);
}

function applyFit(line, units, editor) {
  const { measured, fit } = line;
  let carry = 0;
  let scale;
  for (let i = 0; i < measured.gaps.length; i++) {
    const gap = measured.gaps[i];
    // The probe already deducted any hanging advance. Apply the remaining
    // adjustment to that same box, keeping the glyph against the text.
    const cell = gap.edge?.width ?? gap.punct?.width;
    let change = fit.shares[i];
    let nudge = 0;
    if (change !== 0) {
      // Round the running total in both directions. For a native word space
      // only its margin is written. For punctuation we write the whole box.
      scale ??= layoutScale(editor.document) * editor.zoom;
      const base = cell ?? (gap.type === 'word' ? 0 : gap.width);
      const exact = base + change + carry;
      const rounded = Math.round(exact * scale) / scale;
      // A fractional minimum is between two layout ticks. Clamping each
      // margin to that fraction truncates every one in the same direction.
      // Keep the unrounded limit for fitting and share those two ticks when
      // writing text spaces. A punctuation box has a hard optical limit.
      const minimum = base - gap.shrink;
      const lower = gap.type === 'word' || gap.type === 'script'
        ? Math.floor(minimum * scale + 1e-7) / scale : minimum;
      change = change < 0 ? Math.max(lower - base, Math.min(0, rounded - base)) : Math.max(0, rounded - base);
      carry = exact - (base + change);
      // CSS zoom can turn a whole tick into a value just below it. Encode
      // inside that tick, as in line-end.js. Keep the real change for the
      // carry and glyph shift. Never adjust a clamped width or an empty gap.
      const zoom = (gap.punct || gap).scale * editor.zoom;
      if (change !== 0 && change === rounded - base && zoom !== 1) {
        nudge = Math.sign(rounded) * 0.25 / scale;
      }
    }
    if (gap.punct) {
      const { punct } = gap;
      const shift = (gap.edge?.shift ?? 0) + shiftOf(punct, -change);
      punctStyle(punct.el, cell + change + nudge, shift, punct.scale);
    } else if (gap.boxes.length) {
      gap.boxes[0].dataset.tsPlanGapKind = gap.hanWeight && change > 0 ? 'han' : gap.type;
      gapStyle(gap.boxes[0], gap.width + change + nudge, gap.width, gap.scale);
    } else if (gap.type === 'han' && change > 0) {
      const box = span(editor.document, 'data-ts-plan-gap', gap.index);
      box.dataset.tsPlanGapKind = 'han';
      gapStyle(box, change + nudge, 0, gap.scale);
      gap.boxes.push(editor.insert(unitPoint(editor, units[gap.index], 'from'), box));
    }
  }
}

function refreshCapitalization(block, units) {
  const parents = new Map();
  for (const { piece } of units) {
    if (piece.kind === 'text' && piece.style.textTransform.includes('capitalize')) {
      if (!parents.has(piece.parent)) parents.set(piece.parent, piece.parent.getAttribute('style'));
    }
  }
  if (!parents.size) return;
  // Blink caches the preceding character of split text. Recompute capitalization
  // with the final siblings so the DOM edits retain the author's word casing.
  for (const el of parents.keys()) el.style.setProperty('text-transform', 'none', 'important');
  void block.offsetWidth;
  for (const [el, style] of parents) {
    if (style == null) el.removeAttribute('style');
    else el.setAttribute('style', style);
  }
}

function settleRenderedFit(block, lines, source, editor, em) {
  const { css, units } = source;
  if (css.transform !== 'none') return;
  const rail = blockInlineEnd(block, css);
  const halfTick = 0.5 / layoutScale(editor.document) / editor.zoom;
  for (let pass = 0; pass < 2; pass++) {
    const changed = [];
    for (const line of lines) {
      if (!line.marker || !line.measured.gaps.length) continue;
      const actual = (rail - markerInlineEnd(line.marker, css.writingMode)) / editor.zoom;
      const difference = line.fit.residual - actual;
      if (!Number.isFinite(difference) || Math.abs(difference) <= halfTick) continue;
      // A margin on an adjustable word space can change the shaper's runs.
      // Reuse the same spacing capacities and proportions with the measured advance.
      const measured = { ...line.measured, width: line.measured.width + difference };
      const fit = scoreLine(line.target, measured, !!line.natural, true, em, line.fit.hanAdjustment > 0);
      if (Math.abs(fit.adjustment - line.fit.adjustment) <= halfTick) {
        // At the spacing limit the measured advance still changes the residual and cost.
        Object.assign(line, { measured, fit });
        continue;
      }
      changed.push({ line, measured, fit });
    }
    if (!changed.length) break;
    for (const { line, measured, fit } of changed) {
      Object.assign(line, { measured, fit });
      applyFit(line, units, editor);
    }
  }
}

// Candidate evaluation has already chosen the edits. Apply them in exactly
// the order used when the browser is allowed to reflow between steps.
export function plannedLine(state, L) {
  const { source, lines, boxes, editor, inlineEdges } = state;
  const line = lines[L];
  if (!line) return null;
  const { units } = source;
  const { start, end, measured, fit } = line;
  const terminal = end.type === 'end' || end.type === 'hard';
  const parts = [];

  function edit(stage) {
    const glyphs = [];
    for (const action of measured.edited.values()) {
      if (action.stage !== stage) continue;
      punctStyle(action.punct.el, action.width, action.shift, action.punct.scale);
      glyphs.push(action.punct.el);
    }
    if (stage !== 5 && glyphs.length) parts.push({
      kind: stage === 3 ? 'space-start' : 'combo', lineIndex: L, charEl: glyphs[0], count: glyphs.length,
    });
  }

  function placeEdges() {
    applyFit(line, units, editor);
    if (start.nextVisibleStart >= end.visibleEnd) return;
    const edgeGap = end.visibleEnd < end.index ? boxes.gaps.get(end.index) : null;
    if (edgeGap?.type === 'word') {
      for (const box of edgeGap.boxes) box.setAttribute('data-ts-plan-edge-space', '');
    }
    // At a break the generated gap between the two neighbours has no
    // content. Even a zero-width inline-block can change ruby overhang.
    const leadingGap = boxes.gaps.get(start.nextVisibleStart);
    if (leadingGap && !leadingGap.space) {
      for (const box of leadingGap.boxes) box.style.setProperty('display', 'none', 'important');
    }
    const first = units[start.nextVisibleStart];
    const last = units[end.visibleEnd - 1];
    placeLineStart(state, line, first, terminal);
    if (measured.westStartAdvance > 0) {
      insertWesternHang(editor, unitPoint(editor, first, 'from'), 'start', measured.westStartAdvance, first.parts[0].scale);
    }
    let position = unitPoint(editor, last, 'to');
    if (end.glyph) {
      const hyphen = editor.insert(position, visualMarker(editor.document, 'data-ts-plan-hyphen', end.glyph));
      position = { node: hyphen, side: 'after' };
    }
    const hang = insertWesternHang(editor, position, 'end', measured.westEndAdvance, last.parts.at(-1).scale);
    if (terminal && !measured.pulledStop && !state.alignment.last) return;
    if (hang) position = { node: hang, side: 'after' };
    for (let parent = position.node.parentElement; inlineEdges.get(parent)?.to === last.end; parent = parent.parentElement) {
      position = { node: parent, side: 'after' };
    }
    if (terminal) {
      if (measured.pulledStop) {
        // A CJK cell ends at the body edge even if partly hung. A Western
        // hang only reaches it after its negative margin. Include closing decorations
        // in either case without inserting another line break.
        const cell = boxes.punctuation.get(end.visibleEnd - 1)?.el;
        line.marker = position.node === cell ? cell : editor.insert(position, alignmentMarker(editor.document));
        accountForOffset(state, line.marker, last);
        return;
      }
      if (line.alignment) {
        line.alignment.tail = editor.insert(position, alignmentMarker(editor.document));
        accountForOffset(state, line.alignment.tail, last);
      }
      const tail = last.parts.at(-1).node;
      if (tail.localName === 'ruby' && !source.isolateRuby) isolateRubies([tail], editor);
      return;
    }
    line.marker = editor.insert(position, visualMarker(editor.document, 'data-ts-plan-break', end.type));
    accountForOffset(state, line.marker, last);
    parts.push({
      kind: 'line-end', lineIndex: L, gaps: measured.gaps.flatMap(gap => gap.boxes || []),
      branch: end.type, usedPushFallback: !!line.usedPushFallback,
      adjustment: fit.adjustment, residual: fit.residual,
    });
  }

  function merge() {
    if (start.nextVisibleStart >= end.visibleEnd) return;
    const last = units[end.visibleEnd - 1].parts.at(-1);
    let tail = last.node;
    for (const run of measured.runs) {
      const merged = mergeJukugoRubies(run, source.jukugo, true);
      if (!merged) continue;
      editor.undo(() => unmergeOne(merged));
      if (run.at(-1) === tail) tail = merged;
    }
    // Isolate a final ruby, after composition, so overhang cannot swallow
    // the marker or push it to an extra browser line.
    if (tail.localName === 'ruby') isolateRubies([tail], editor);
  }

  return {
    count: lines.length, hard: end.type === 'hard', parts,
    start() { edit(3); },
    interior() { edit(4); },
    end() { edit(5); placeEdges(); },
    merge,
    finish() {
      if (terminal) {
        if (measured.pulledStop) edit(5);
        placeEdges();
      }
      state.committed++;
      if (state.committed === lines.length) {
        if (source.isolateRuby) {
          isolateRubies(outerRubies(state.block), editor);
          for (const { measured } of lines) {
            for (const { node, side, amount } of measured.overhangs || []) {
              const box = node.closest('[data-ts-plan-ruby]');
              box.style.setProperty('margin-inline-' + side, -amount + 'px', 'important');
            }
          }
        }
        refreshCapitalization(state.block, units);
        alignSidewaysRuby(state.block, state);
        if (source.checkSideways) alignSidewaysBoxes(state);
        fixLineOrigins(state);
        settleRenderedFit(state.block, lines, source, editor, state.em);
        alignLines(state);
      }
    },
  };
}
