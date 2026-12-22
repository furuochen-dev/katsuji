import { hyphenGlyph } from './boundaries.js';

const letter = /^[\p{L}\p{M}]+$/u;
// Currency, decimal/group separators, and % stay together even when their DOM nodes differ.
const numberPattern = /(?:[+\-−][ \t]*)?(?:[$€£¥￥][ \t]*)?[0-9０-９]+(?:[.,．，'’\u00a0\u202f][0-9０-９]+)*(?:[ \t\u00a0\u202f]*[%％‰])?/gu;

// Every paragraph has one sequence. Classify each number, word and adjoining
// gap in place before either line-breaking strategy reads the boundaries.
export function annotateConstraints(block, source, hyphenate) {
  const { units, breaks, spacing } = source;
  annotateNumbers(source);
  annotatePunctuation(units);
  annotateWordBreaks(block, units, breaks, hyphenate);
  for (let i = 0; i < units.length; i++) {
    const unit = units[i];
    if ((unit.kind === 'west' && unit.piece.kind !== 'text') || unit.westPunctuation ||
        unit.numberKind === 'west' || hasSoftBreak(unit)) source.measureAdvances = true;
    if (i === 0) continue;
    const previous = units[i - 1];
    const space = previous.kind === 'space';
    const left = space || previous.kind === 'wbr' ? units[i - 2] : previous;
    if (!left) continue;
    if (left.westEdge === 'start' || unit.westEdge === 'end' || (unit.westPunctuation && unit.text === '%')) {
      breaks.set(i, { type: 'protected' });
    }
    if (left.number == null || left.number !== unit.number) {
      const gap = spacingAt(left, unit, space);
      if (gap) spacing.set(i, gap);
    }
  }
  // Within a word, ordinary boundaries become last-resort breaks. Leave
  // adjacent non-letter symbols alone unless they belong to a word.
  for (let start = 0; start < units.length;) {
    if (!tokenUnit(units[start])) { start++; continue; }
    let stop = start + 1;
    let word = units[start].kind === 'west';
    while (stop < units.length && tokenUnit(units[stop])) {
      if (units[stop].kind === 'west') word = true;
      stop++;
    }
    if (word) for (let i = start + 1; i < stop; i++) {
      if (breaks.has(i) || /^[-\u2010]$/.test(units[i - 1].text)) continue;
      breaks.set(i, { type: 'emergency' });
    }
    start = stop;
  }
}

function hasSoftBreak(unit) {
  return unit.kind === 'soft' && unit.piece.style.hyphens !== 'none';
}

function tokenUnit(unit) {
  return unit.kind === 'west' || unit.kind === 'symbol';
}

// Attach word, number and edge properties to the original units. This pass
// never creates a second sequence or changes the source ranges.
function annotateNumbers({ text, units, vertical }) {
  let first = 0;
  for (const match of text.matchAll(numberPattern)) {
    const end = match.index + match[0].length;
    while (first < units.length && units[first].end <= match.index) first++;
    let stop = first;
    while (stop < units.length && units[stop].index < end) stop++;
    const numeric = units.slice(first, stop);
    // Upright and fullwidth digits keep their square boundaries, including
    // punctuation between them, even next to a different number or word.
    if (!numeric.some(u => u.kind === 'west')) continue;
    for (const u of numeric) {
      u.number = match.index;
      u.numberKind = 'west';
    }
  }
  for (let i = 0; i + 1 < units.length; i++) {
    const u = units[i];
    if (!vertical || u.kind !== 'square' || u.piece.kind === 'text' ||
        !/^[0-9０-９]+$/.test(u.piece.label)) continue;
    const percent = i + (units[i + 1].kind === 'space' ? 2 : 1);
    if (!/^[%％‰]$/.test(units[percent]?.text || '')) continue;
    for (let j = i; j <= percent; j++) {
      units[j].number = u.index;
      units[j].numberKind = 'square';
    }
  }
}

function annotatePunctuation(units) {
  // Start at the word on both sides so nested opening marks, like “( in
  // “(Time)”, stay with the word just as the closing marks do.
  for (let i = units.length - 2; i >= 0; i--) {
    const unit = units[i];
    if (unit.number != null || unit.parts.length !== 1 || !unit.parts[0].text) continue;
    if (visibleKind(units[i + 1]) !== 'west') continue;
    const open = /^[([{“‘]$/.test(unit.text) ||
      (/^["']$/.test(unit.text) && visibleKind(units[i - 1]) !== 'west');
    if (!open) continue;
    unit.kind = 'symbol';
    unit.westEdge = 'start';
    unit.westPunctuation = true;
  }
  for (let i = 0; i < units.length; i++) {
    const unit = units[i];
    if (unit.westEdge || unit.number != null || unit.parts.length !== 1 || !unit.parts[0].text) continue;
    const before = units[i - 1];
    const after = units[i + 1];
    const westBefore = visibleKind(before) === 'west';
    const westAfter = visibleKind(after) === 'west';
    const quote = /^["']$/.test(unit.text);
    const close = (/^[)\]}”’]$/.test(unit.text) || (quote && !westAfter)) && westBefore;
    const stop = westBefore && /^[,.!?;:]$/.test(unit.text);
    if (close || stop) {
      unit.kind = 'symbol';
      unit.westEdge = 'end';
      unit.westPunctuation = true;
    } else if (unit.text === '%' && westBefore) {
      unit.westPunctuation = true;
    }
  }
}

function visibleKind(unit) {
  if (!unit) return null;
  if (unit.number != null) return unit.numberKind;
  if (unit.westPunctuation) return 'west';
  if (unit.kind === 'square' || unit.kind === 'west') return unit.kind;
  return null;
}

function annotateWordBreaks(block, units, breaks, hyphenate) {
  const words = [], starts = [];
  function mark(start, length, positions) {
    for (const position of positions) {
      const k = start + position;
      breaks.set(k, { type: 'auto', glyph: hyphenGlyph(units[k - 1]), wordEnd: start + length });
    }
  }
  for (let i = 0; i < units.length;) {
    const first = units[i];
    const lang = first.piece.lang;
    if (first.kind !== 'west' || !letter.test(first.text) || first.piece.kind !== 'text') {
      i++;
      continue;
    }
    let j = i + 1;
    while (j < units.length && units[j].piece.kind === 'text' &&
        (units[j].kind === 'soft' || (units[j].kind === 'west' && letter.test(units[j].text))) &&
        units[j].piece.lang === lang) j++;
    const wordUnits = units.slice(i, j);
    if (j - i >= 2 &&
        !wordUnits.some((u) => u.kind === 'soft' || u.piece.style.hyphens === 'none')) {
      if (hyphenate.batch) {
        words.push(wordUnits);
        starts.push(i);
      } else mark(i, wordUnits.length, hyphenate(wordUnits, block));
    }
    i = j;
  }
  if (words.length) {
    const positions = hyphenate.batch(words, block);
    words.forEach((word, i) => mark(starts[i], word.length, positions[i]));
  }
}

function spacingAt(left, right, space) {
  const a = visibleKind(left);
  const b = visibleKind(right);
  if (space && ((left.isHan && b === 'square') || (right.isHan && a === 'square'))) {
    return { type: 'source', width: 0 };
  }
  if ((a === 'square' && b === 'west') || (a === 'west' && b === 'square')) {
    const cjk = a === 'square' ? left : right;
    return { type: 'script', width: cjk.piece.em / 6 };
  }
  return space && a === 'west' && b === 'west' ? { type: 'word' } : null;
}
