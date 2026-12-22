// Validate each build separately. Identical captures can both be wrong.
const clean = text => text.replace(/[\s\u00ad\u200b]/gu, '');
const rect = box => Array.isArray(box) && box.length === 4 &&
  box.every(Number.isFinite) && box[2] >= 0 && box[3] >= 0;
const visible = box => rect(box) && box[2] > 0 && box[3] > 0;

function measured(box, ch, mode) {
  if (!rect(box?.glyph)) return false;
  if (box.cell || box.run) {
    // A partial Range may be empty inside a vertical combined number.
    return mode.startsWith('vertical-') && visible(box.cell) && visible(box.run);
  }
  return /[ \t\n\r\f\u00ad\u200b]/u.test(ch) || visible(box.glyph);
}

// These specimens have no authored hard breaks inside a pair. Keep the
// list independent of the punctuation rules shared by the two builds.
function legalBreaks(lines) {
  return lines.every((line, i) => {
    if (!line) return false;
    if (!i) return true;
    const left = lines[i - 1].at(-1);
    const right = line[0];
    return !'「『（《〈【〔〖〘〚“‘'.includes(left) && !'，。？！、：；」』）》〉】〕〗〙〛”’…～％‰℃°—'.includes(right);
  });
}

const square = /^[\p{Ideographic}\p{sc=Hiragana}\p{sc=Katakana}]$/u;

// Ruby can extend the base Range under a neighbour. A shared centre or a
// reversal, however, is never correct in these single-direction specimens.
export function squareCollision(left, right) {
  return left && right && square.test(left.ch) && square.test(right.ch) &&
    right.center - left.center < Math.min(left.size, right.size) / 2;
}

function hasCollision(mode, visible, rects, physical) {
  const axis = mode === 'horizontal-tb' ? 0 : 1;
  const sign = mode === 'sideways-lr' ? -1 : 1;
  let i = 0;
  for (const row of physical) {
    let previous;
    for (const ch of row) {
      const { glyph, cell } = rects[visible[i++]];
      const size = glyph[axis + 2];
      const center = sign * (glyph[axis] + size / 2);
      const current = cell ? null : { ch, center, size };
      if (squareCollision(previous, current)) return true;
      previous = current;
    }
  }
  return false;
}

export function snapshotProblems({ mode, source, text, rects, physical, lines, han }, options = {}) {
  const problems = [];
  // Full-width spaces can fall on either line, but must survive intact.
  const chars = [...source];
  const visible = chars.flatMap((ch, i) => clean(ch) ? [i] : []);
  // Compare code points per row before joining, or split surrogates recombine.
  const observed = physical.flatMap(line => [...line]);
  if (!source || text !== source || visible.length !== observed.length ||
      visible.some((index, i) => chars[index] !== observed[i])) problems.push('source');
  if (rects.length !== chars.length || !chars.every((ch, i) => measured(rects[i], ch, mode))) problems.push('rects');
  if (!problems.length && hasCollision(mode, visible, rects, physical)) problems.push('overlap');
  if (!lines.length || lines.length !== physical.length || !physical.every((row, i) => {
    const [reported, width] = lines[i] || [];
    return typeof reported === 'string' && clean(reported) === row && Number.isFinite(width) && width > 0;
  })) problems.push('lines');
  if (!legalBreaks(physical)) problems.push('breaks');
  if (options.hanFallback === false ? han.length : !han.every(px => Number.isFinite(px) && px > 0)) problems.push('han');
  return problems;
}
