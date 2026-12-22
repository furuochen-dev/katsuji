import { isTwoEmKeepChar } from '../../text/punctuation-rules.js';
import { isLayoutWhitespace } from '../typeset-rules.js';
import { joinsGroup } from '../break-groups.js';

export function hyphenGlyph(unit) {
  const value = unit.piece.style.getPropertyValue('hyphenate-character');
  if (!value || value === 'auto') return '\u2010';
  const quote = value[0];
  return (quote === '"' || quote === "'") && value.endsWith(quote)
    ? value.slice(1, -1).replace(/\\([\\'"])/g, '$1')
    : value;
}

function boundary(index, visibleEnd, nextVisibleStart, type, glyph = '') {
  return { index, visibleEnd, nextVisibleStart, type, glyph };
}

export function sections({ units, breaks }) {
  const rejectsBoundary = (left, right) => left.kind === 'glue' || right.kind === 'glue' ||
    (left.number != null && left.number === right.number) || joinsGroup(left.text, right.text, false);
  const out = [];
  let from = 0;
  for (let i = 0; i <= units.length; i++) {
    const unit = units[i];
    if (unit && unit.kind !== 'br' && unit.kind !== 'hard') continue;
    let start = from;
    let end = i;
    while (start < end && units[start].kind === 'space') start++;
    while (end > start && units[end - 1].kind === 'space') end--;
    const points = new Map();
    const emergency = [];
    points.set(start, boundary(start, start, start, 'start'));
    let pairCount = 0;
    for (let k = start + 1; k < end; k++) {
      const left = units[k - 1];
      const right = units[k];
      const rule = breaks.get(k);
      if (isTwoEmKeepChar(left.text)) {
        pairCount = units[k - 2]?.text === left.text ? pairCount + 1 : 1;
        if (left.text === right.text && pairCount % 2) continue;
      } else {
        pairCount = 0;
      }
      if (rule?.type === 'protected') continue;
      if (right.kind === 'space' || right.kind === 'soft' || right.kind === 'wbr') continue;
      if (left.kind === 'space' || left.kind === 'wbr') {
        const before = units[k - 2];
        if (before && !rejectsBoundary(before, right) && !rejectsBoundary(left, right)) {
          const type = left.kind === 'wbr' || left.explicitBreak ? 'wbr' : 'normal';
          points.set(k, boundary(k, k - 1, k, type));
        }
        continue;
      }
      if (rejectsBoundary(left, right)) continue;
      if (left.kind === 'soft') {
        const before = units[k - 2];
        if (before && left.piece.style.hyphens !== 'none') {
          points.set(k, boundary(k, k - 1, k, 'soft', hyphenGlyph(before)));
        }
      } else if (left.kind === 'preserved') {
        if (left.piece.style.whiteSpaceCollapse === 'break-spaces' || right.kind !== 'preserved') {
          points.set(k, boundary(k, k, k, 'normal'));
        }
      } else if (/^[-\u2010]$/.test(left.text)) {
        points.set(k, boundary(k, k, k, 'visible-hyphen'));
      } else if (rule?.type === 'emergency') {
        emergency.push(boundary(k, k, k, rule.type));
      } else {
        points.set(k, { ...boundary(k, k, k, 'normal'), ...rule });
      }
    }
    const tail = boundary(end, end, end, unit ? 'hard' : 'end');
    let tailContentEnd = end;
    while (tailContentEnd > start && (units[tailContentEnd - 1].kind === 'punct' ||
      /^[,.!?;:)"'”’\]}]$/.test(units[tailContentEnd - 1].text))) tailContentEnd--;
    tail.contentEnd = tailContentEnd;
    tail.endsWithSquare = units[tailContentEnd - 1]?.kind === 'square';
    const regular = [...points.values(), tail].sort((a, b) => a.index - b.index);
    out.push({
      from, to: i, start, end, regular,
      emergency: [...regular, ...emergency].sort((a, b) => a.index - b.index),
    });
    from = i + 1;
  }
  return out;
}

// Range wrapping and ruby composition replace text nodes. Match the current
// code points against the source, never a previous node's UTF-16 offsets.
// If e.g. a hidden subtree changes the sequence, the live line uses the same
// pair rules directly instead of applying an offset to unrelated text.
export function liveBoundaries(source, parts) {
  const starts = new Set(parts.flatMap(part => part.regular.map(point => point.nextVisibleStart)));
  const chars = [];
  const joins = [];
  let previousText = false;
  source.units.forEach((unit, index) => {
    if (unit.kind === 'br' || unit.piece.kind === 'wbr') return;
    let first = true;
    for (const ch of unit.piece.kind === 'text' ? unit.text : unit.piece.label) {
      if (isLayoutWhitespace(ch)) continue;
      chars.push(ch);
      // An inline box can expose several characters to a live DOM Range.
      // Pull/push its entire label, including text in nested elements.
      // A ruby's actual fragment boundaries take priority in sameGroup().
      const text = unit.piece.kind === 'text';
      joins.push(!first ? true : text && previousText ? !starts.has(index) : undefined);
      previousText = text;
      first = false;
    }
  });
  return (items) => {
    const visible = items.filter(item => item.type === 'char' && !isLayoutWhitespace(item.ch));
    if (visible.length !== chars.length || !visible.every((item, i) => item.ch === chars[i])) return;
    visible.forEach((item, i) => { item.joinPrevious = joins[i]; });
  };
}
