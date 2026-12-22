/** 候选行所需的半角盒、锁缝与伸缩容量。读取的是已经量过的字身。 */
import { punctStretch, spaceStretch } from './fit.js';
import {
  isCenterFixed, isCenterStop, isHalfPunct, isIllegalOnEdgeStart, punctGapClass,
} from '../../text/punctuation-rules.js';
import {
  bracketOuterSide, comboAction, endAction, gapInsertSide, isHangableStop,
  punctuationGapWeight, startAction, shouldProtrudeLineStartOpen,
} from '../typeset-rules.js';

export const cjkPunctuation = (unit) => unit.kind === 'punct' && unit.number == null;
const isOpening = (unit) => cjkPunctuation(unit) && punctGapClass(unit.text) === 'before';

export function gapBetween(left, right, space, natural, rule) {
  if (!left || !right || /^(br|hard|wbr|soft)$/.test(left.kind) ||
      /^(br|hard|wbr|soft)$/.test(right.kind)) {
    return space ? { width: natural, stretch: 0, type: 'source' } : null;
  }
  if (left.number != null && left.number === right.number) {
    return space ? { width: natural, stretch: 0, type: 'number' } : null;
  }
  if (rule) {
    const width = rule.width ?? natural;
    const spaceEm = rule.type === 'word' ? space.piece.em : 6 * width;
    const floor = rule.type === 'word' ? Math.max(spaceEm / 6, width * 0.6) : width / 2;
    const shrink = left.westPunctuation || right.westPunctuation ? 0 :
      Math.max(0, width - floor);
    return { width, shrink, stretch: width * spaceStretch, spaceWeight: width, spaceEm, type: rule.type };
  }
  const after = cjkPunctuation(left) && gapInsertSide(left.text);
  const before = cjkPunctuation(right) && gapInsertSide(right.text);
  const afterCapacity = after === 'both' || after === 'after'
    ? left.piece.em * punctStretch * punctuationGapWeight(after === 'both') : 0;
  const beforeCapacity = before === 'both' || before === 'before'
    ? right.piece.em * punctStretch * punctuationGapWeight(before === 'both') : 0;
  if (afterCapacity || beforeCapacity) {
    const side = afterCapacity >= beforeCapacity ? after : before;
    // The glyph already supplies this bearing. A collapsible source space
    // owns the same gap, not a second advance.
    return { width: 0, stretch: Math.max(afterCapacity, beforeCapacity),
      weight: punctuationGapWeight(side === 'both'), type: 'punct' };
  }
  return space ? { width: natural, stretch: 0, type: 'source' } : null;
}

export function hanBoundary(left, right) {
  return left?.isHan && right?.isHan && left.piece.kind === 'text' && right.piece.kind === 'text' &&
    !isIllegalOnEdgeStart(right.text);
}

export function halfWidth(punct) {
  return punct.width / 2;
}

export function shiftOf(punct, reducedBy) {
  if (isOpening(punct.unit)) return -reducedBy;
  if (isCenterStop(punct.unit.text) || isCenterFixed(punct.unit.text)) return -reducedBy / 2;
  return 0;
}

export function lineRecipe(units, boxes, from, to, hanging, firstLine, indentEm, gutter, { terminal, hyphen } = {}) {
  const lineIndex = firstLine ? 0 : 1;
  const leftHang = shouldProtrudeLineStartOpen(lineIndex, indentEm, hanging);
  const gaps = [];
  let verticalReserve;
  let cornerStop;
  const edited = new Map();
  const locked = new Set();
  let usedBearings;
  function half(index, stage, hang = false) {
    const punct = boxes.punctuation.get(index);
    if (!punct || edited.has(index)) return false;
    // A hanging stop has no following glyph to collide with. Its entire
    // advance leaves the line, in either writing direction.
    if (punct.verticalGlyph && !(hang && isHangableStop(punct.unit.text))) {
      if (!hang) return false;
      const advance = Math.min(gutter, halfWidth(punct));
      const shift = isOpening(punct.unit) ? -advance : 0;
      edited.set(index, { stage, punct, width: punct.width - advance, shift });
      return true;
    }
    const width = hang ? 0 : halfWidth(punct);
    const reducedBy = halfWidth(punct);
    let shift = shiftOf(punct, reducedBy);
    if (hang && isOpening(punct.unit)) shift -= reducedBy;
    edited.set(index, { stage, punct, width, shift });
    return true;
  }
  const opening = startAction(units[from].text, lineIndex, indentEm, hanging);
  if (opening?.half) half(from, 3, opening.hang);

  let firstTab = -1;
  let lastTab = -1;
  for (let i = from; i < to; i++) {
    const right = units[i];
    if (right.tabs) {
      if (firstTab === -1) firstTab = i;
      lastTab = i;
    }
    if (i === from) continue;
    const gap = boxes.gaps.get(i);
    if (gap?.space && i - 2 < from) continue;
    const left = units[i - 1];
    if (!cjkPunctuation(left) || !cjkPunctuation(right)) continue;
    // Re-evaluate after wrapping an opener, just like the next live pass.
    // Each successful iteration consumes a previously unwrapped glyph.
    for (;;) {
      const action = comboAction(left.text, right.text, edited.has(i - 1), edited.has(i),
        edited.has(i - 1) && isOpening(left));
      if (!action) break;
      const target = i - 1 + action.target;
      const vertical = boxes.punctuation.get(target)?.verticalGlyph;
      if (!vertical && !half(target, 4)) break;
      if (action.lockBetween) locked.add(i);
      if (action.drop === 'both') locked.add(action.owner ? i + 1 : i - 1);
      if (action.drop === 'both' || (vertical && action.drop)) {
        // In ？！「 only ！ participates in ！「. Conversely in 。「 the
        // opening gap survives, but the stop's own bearing is taken.
        (usedBearings ??= new Set()).add(i - 1 + action.owner);
      }
      if (vertical) break;
    }
  }

  const last = units[to - 1];
  // A visible hyphen takes the end position. The preceding punctuation
  // must keep its interior advance, even for an explicit soft hyphen.
  const ending = !terminal && !hyphen && cjkPunctuation(last) && endAction(last.text, hanging.hangRight);
  if (ending) {
    if (ending.hang) edited.delete(to - 1);
    half(to - 1, 5, ending.hang);
    if (ending.lockBefore) locked.add(to - 1);
  }

  for (let i = from; i < to; i++) {
    const gap = boxes.gaps.get(i);
    if (i > from && gap && (!gap.space || i - 2 >= from) && !locked.has(i)) {
      if (i > lastTab) gaps.push(gap);
      else if (gap.width) gaps.push({ ...gap, shrink: 0, stretch: 0, spaceWeight: 0, hanWeight: 0 });
    }
    // Before a tab, changing a gap either leaves the next field in place
    // or jumps it to another stop. Neither supplies continuous capacity.
    if (i <= lastTab) continue;
    const punct = boxes.punctuation.get(i);
    if (!punct) continue;
    const bracket = punct.verticalGlyph && bracketOuterSide(punct.unit.text);
    const edge = edited.get(i);
    // An upright bracket can hang by at most half its advance. It still
    // has its outer bearing to give up. A hung stop has no advance left.
    if (edge && !(bracket && edge.width > 0)) continue;
    // Centered stops can give back equal amounts on both sides. Inside
    // a vertical line a corner glyph must not encroach on the next letter.
    const centered = isCenterStop(punct.unit.text) && i > from && i + 1 < to &&
      (punct.verticalGlyph
        ? isHangableStop(punct.unit.text) && !locked.has(i) && !locked.has(i + 1)
        : !usedBearings?.has(i));
    if (centered || (!punct.verticalGlyph && (isHalfPunct(punct.unit.text) || isOpening(punct.unit)))) {
      gaps.push({ punct, shrink: halfWidth(punct), stretch: 0, width: 0 });
    } else if (punct.verticalGlyph) {
      const ch = punct.unit.text;
      const finalStop = i === to - 1 && !hyphen && isHangableStop(ch) && endAction(ch, 'none');
      // Try the outer half of an upright bracket or final stop only
      // when ordinary shrink cannot fit this candidate.
      if (bracket || finalStop) {
        (verticalReserve ??= []).push({ punct, edge, shrink: halfWidth(punct), stretch: 0, width: 0 });
      } else if (i > from && i + 1 < to && isHangableStop(ch) && !isCenterStop(ch) &&
          !usedBearings?.has(i) && !locked.has(i) && !locked.has(i + 1)) {
        // Only the last unused bearing is available for grid rounding.
        cornerStop = punct;
      }
    }
  }
  const first = units[from];
  const westStart = leftHang && first.westEdge === 'start' ? first.text : '';
  const westEnd = !hyphen && last.westEdge === 'end' && hanging.hangRight !== 'none' &&
    (hanging.hangRight !== 'stops' || /^[,.]$/.test(last.text)) ? last.text : '';
  return { gaps, verticalReserve, cornerStop, edited, westStart, westEnd, firstTab, terminal };
}
