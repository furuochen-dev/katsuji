import { paragraphFor, rememberParagraph, resetParagraphSource } from '../../core/paragraph-state.js';
import { defaultDecider } from '../../core/config.js';
import { applyHangGutter } from '../hanging-pad.js';
import { snapBlockMeasure } from './frame.js';
import { resolveHangingPunctuation } from '../typeset-rules.js';
import { blockInlineEnd, blockInlineWidth, createEditor, markerInlineEnd } from './dom.js';
import { prepareBoxes, setBlockStyles } from './boxes.js';
import { createLineMeasurer, prepareProbeStyles } from './probe.js';
import { prepareSideways } from './sideways.js';
import { measureRelativeOffsets } from './line-alignment.js';
import { plannedLine } from './render.js';
import { lineCost, planLines } from './plan.js';
import { collectSource } from './source.js';
import { annotateConstraints } from './constraints.js';
import { liveBoundaries, sections } from './boundaries.js';

export function measurePlannedLines(block) {
  const state = paragraphFor(block);
  if (!state?.lines) return [];
  const css = block.ownerDocument.defaultView.getComputedStyle(block);
  const inlineEnd = blockInlineEnd(block, css);
  return state.lines.slice(0, state.committed).map(line => {
    const end = line.marker && markerInlineEnd(line.marker, css.writingMode);
    return {
      ...diagnostic(line, state.source),
      renderedResidual: Number.isFinite(end) ? (inlineEnd - end) / state.editor.zoom : null,
    };
  });
}

function indentFor(block, value, width) {
  const length = value.replace(/\b(?:hanging|each-line)\b/g, '').trim();
  if (/^-?[\d.]+%$/.test(length)) return width * parseFloat(length) / 100;
  if (/^-?[\d.]+px$/.test(length)) return parseFloat(length);
  const ruler = block.ownerDocument.createElement('div');
  const child = block.ownerDocument.createElement('div');
  ruler.style.cssText = 'all:initial!important;position:absolute!important;visibility:hidden!important;' +
    'display:block!important;width:' + width + 'px!important;';
  child.style.cssText = 'all:initial!important;display:block!important;';
  child.style.setProperty('margin-left', length, 'important');
  ruler.append(child);
  block.after(ruler);
  try {
    return parseFloat(block.ownerDocument.defaultView.getComputedStyle(child).marginLeft) || 0;
  } finally {
    ruler.remove();
  }
}

function diagnostic(line, source) {
  const { start, end, target, measured, fit } = line;
  const first = source.units[start.nextVisibleStart];
  const last = source.units[end.visibleEnd - 1];
  const hasContent = start.nextVisibleStart < end.visibleEnd;
  const text = hasContent
    ? source.units.slice(start.nextVisibleStart, end.visibleEnd)
      .map((unit) => unit.piece.kind === 'text' ? unit.text : unit.piece.label)
      .join('').replace(/[\u00ad\u200b]/g, '')
    : '';
  return {
    text, sourceStart: first?.index ?? source.text.length,
    sourceEnd: hasContent ? last.end : first?.index ?? source.text.length, breakType: end.type, hyphen: end.glyph,
    target, width: measured.width, stretch: fit.stretch, shrink: fit.shrink,
    adjustment: fit.adjustment, scriptAdjustment: fit.scriptAdjustment,
    punctReserve: fit.punctReserve, spaceReserve: fit.spaceReserve, wideSpace: fit.wideSpace, tightSpace: fit.tightSpace,
    hanAdjustment: fit.hanAdjustment, residual: fit.residual,
    cost: lineCost(line),
  };
}

export function prepareParagraph(block, policy, prepareLive) {
  const source = collectSource(block, policy.hang);
  if (source) annotateConstraints(block, source, policy.hyphenate);
  const parts = source && sections(source);
  let state;
  try {
    // Measure a single advance, never the union of two distant fragments.
    // Keep the group intact during both native and fixed-break layout.
    if (source?.textGroups.length) {
      source.groupEditor = createEditor(block);
      for (const node of source.textGroups) source.groupEditor.style(node, 'text-wrap-mode', 'nowrap');
    }
    if (source && policy.hang.snapToEm) {
      source.frame = snapBlockMeasure(block, source, policy.hang.hangingPunctuation, parts);
      if (!source.frame) {
        // A constrained content box cannot absorb padding. Keep the original
        // measure and only allow a mark to hang inside the author's indent.
        const { hangLeftIndent } = resolveHangingPunctuation(policy.hang.hangingPunctuation);
        const hang = { ...policy.hang, hangingPunctuation: { hangLeftIndent } };
        policy = { ...policy, hang };
        source.frame = { gutter: false, reset() {} };
      }
    }
    state = arrangeParagraph(block, source, parts, policy, prepareLive);
    state.hang = policy.hang;
    rememberParagraph(block, state);
    return state;
  } finally {
    if (!state) resetParagraphSource(source);
  }
}

function arrangeParagraph(block, source, parts, policy, prepareLive) {
  const { hang, strategy } = policy;
  let state;
  if (source) {
    // A browser workaround can require fixed breaks without granting any
    // additional spacing opportunities to the paragraph.
    const fixed = strategy === 'optimal' || source.spacing.size || source.breaks.size || source.measureAdvances;
    prepareSideways(block, source, hang.hangingPunctuation);
    measureRelativeOffsets(block, source);
    if (fixed || source.isolateRuby || source.checkSideways || source.relativeOffset) {
      const local = strategy === 'local' || (strategy !== 'optimal' && hang.strategyDecider !== defaultDecider);
      const spacing = fixed ? policy : { ...policy, hanFallback: false };
      state = planParagraph(block, source, parts, spacing, local ? hang.strategyDecider : null);
    }
    if (!state) state = { source, bind: liveBoundaries(source, parts) };
  }
  if (!state?.lineAt) {
    state ||= {};
    if (source && strategy === 'auto' && hang.strategyDecider === defaultDecider) {
      state.alternatives = { reserve: new Set(), capacity: new Set(), retain: new Set() };
    }
    prepareLive(block, state, hang, policy.relax);
  }
  return state;
}

function planParagraph(block, source, parts, policy, strategyDecider) {
  const { hang, hanFallback, relax } = policy;
  const editor = createEditor(block);
  const hanging = resolveHangingPunctuation(hang.hangingPunctuation);
  let applied = false;
  try {
    if (!source.frame) applyHangGutter(block, hanging, editor);
    const alignment = setBlockStyles(block, source, editor, relax);
    if (source.css.textWrapMode !== 'nowrap' ||
        source.css.getPropertyValue('--ts-plan-styles').trim() !== '1') return null;
    const width = blockInlineWidth(block, source.vertical);
    if (!(width > 0)) return null;
    const indent = indentFor(block, source.css.textIndent, width);
    const em = parseFloat(source.css.fontSize) || 16;
    const eachLine = /each-line/.test(source.css.textIndent);
    const hangingIndent = /hanging/.test(source.css.textIndent);
    const styles = prepareProbeStyles(block, source, editor);
    const boxes = prepareBoxes(source, editor, hanFallback);
    const lines = [];
    const policy = { em, strategyDecider };
    for (let i = 0; i < parts.length; i++) {
      const section = parts[i];
      const first = section.regular[0];
      const hasFirstIndent = hangingIndent ? !(i === 0 || eachLine) : i === 0 || eachLine;
      const firstIndent = hasFirstIndent ? indent : 0;
      const otherIndent = hangingIndent ? indent : 0;
      const indentAt = start => start === first ? firstIndent : otherIndent;
      const target = start => Math.max(0.125, width - indentAt(start));
      const measure = createLineMeasurer({
        block, source, boxes, editor, hanging, alignment, indentAt, firstStart: i === 0 ? first : null, styles, section,
      });
      const plan = planLines(section.regular, target, measure, policy) ||
        planLines(section.emergency, target, measure, policy) ||
        planLines(section.emergency, target, measure, { ...policy, allowOverflow: true });
      if (!plan) return null;
      for (const line of plan) {
        const shift = source.units[line.start.nextVisibleStart]?.startOffset || 0;
        if (eachLine || shift) line.indent = (eachLine ? indentAt(line.start) : 0) - shift;
        lines.push(line);
      }
    }
    // Generated breaks would trigger CSS each-line too. Limit the indent to
    // the lines that follow authored breaks.
    if (eachLine) editor.style(block, 'text-indent', '0px');
    const inlineEdges = new Map(source.elements.filter(entry => !entry.atomic && !entry.omitted)
      .map(entry => [entry.node, entry]));
    const state = {
      block, source, editor, boxes, lines, inlineEdges, alignment, em, committed: 0,
      lineAt: index => plannedLine(state, index), reset: editor.reset,
    };
    applied = true;
    return state;
  } finally {
    if (!applied) editor.reset();
  }
}
