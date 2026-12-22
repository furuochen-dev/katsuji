import { englishOffsets } from './english.js';

function firstWrap(range, content, boundaries, last, lineHeight) {
  range.setStart(content, 0);
  range.setEnd(content, boundaries[1]);
  const threshold = range.getBoundingClientRect().top + lineHeight / 2;
  // After the first wrap every remaining letter is below the first
  // line. Read the final rect: the first letter may also include the
  // generated hyphen from the end of the preceding line.
  let lo = 1;
  let hi = last + 1;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    range.setStart(content, boundaries[mid]);
    range.setEnd(content, boundaries[mid + 1]);
    const rects = range.getClientRects();
    if (rects.length && rects[rects.length - 1].top > threshold) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

function nativeOffsets(word, lang, block, css, boundaries, first, last) {
  const document = block.ownerDocument;
  const stage = document.createElement('div');
  stage.style.cssText = 'all:initial;position:fixed;inset:0;inline-size:0;block-size:0;' +
    'overflow:hidden;visibility:hidden;pointer-events:none';
  const root = stage.attachShadow({ mode: 'closed' });
  const ruler = document.createElement('div');
  // all:initial on the stage can reset the inherited hyphenation locale.
  // Put the language on each word, inside the isolated probe.
  ruler.lang = lang;
  ruler.style.cssText = 'display:block;width:max-content;white-space:pre;direction:ltr';
  ruler.style.font = css.font;
  ruler.style.lineHeight = '32px';
  ruler.style.fontSize = css.fontSize;
  ruler.style.fontFamily = css.fontFamily;
  ruler.style.fontKerning = css.fontKerning;
  ruler.style.fontFeatureSettings = css.fontFeatureSettings;
  ruler.style.letterSpacing = css.letterSpacing;
  ruler.style.setProperty('hyphenate-limit-chars', css.getPropertyValue('hyphenate-limit-chars'));
  ruler.textContent = word + '-';
  root.appendChild(ruler);
  document.body.appendChild(stage);
  try {
    const found = new Set();
    const lineHeight = ruler.getBoundingClientRect().height;
    if (!lineHeight) return found;
    const range = document.createRange();
    const text = ruler.firstChild;
    const zoom = ruler.currentCSSZoom || 1;
    const advance = (from, to) => {
      range.setStart(text, from);
      range.setEnd(text, to);
      return range.getBoundingClientRect().width / zoom;
    };
    const hyphenWidth = advance(word.length, word.length + 1);
    const rows = [];
    for (let i = first; i <= last; i++) {
      const width = advance(0, boundaries[i]) + hyphenWidth + 0.75;
      rows.push(width);
    }
    // Keep a bounded set of full-word specimens. Write a batch of widths
    // before reading any positions to avoid layout work between writes.
    const probes = Array.from({ length: Math.min(rows.length, 32) }, () => {
      const row = ruler.cloneNode(false);
      row.style.cssText += ';line-break:auto;word-break:normal;overflow-wrap:normal;' +
        '-webkit-hyphens:auto;hyphens:auto;white-space:normal;text-wrap:wrap;hyphenate-character:"-"';
      row.textContent = word;
      return row;
    });
    root.append(...probes);
    for (let at = 0; at < rows.length; at += probes.length) {
      const count = Math.min(rows.length - at, probes.length);
      for (let i = 0; i < count; i++) probes[i].style.width = rows[at + i] + 'px';
      for (let i = 0; i < count; i++) {
        const probe = probes[i];
        if (probe.getBoundingClientRect().height < 1.5 * lineHeight) continue;
        const content = probe.firstChild;
        const offset = firstWrap(range, content, boundaries, last, lineHeight);
        if (offset >= first && offset <= last) found.add(boundaries[offset]);
      }
    }
    return found;
  } finally {
    stage.remove();
  }
}

function minimum(value, fallback) {
  return /^\d+$/.test(value) ? Number(value) : fallback;
}

export function createHyphenator(hyphenate) {
  const custom = typeof hyphenate === 'function';
  const cache = new Map();
  return (units, block) => {
    const { lang, style: css } = units[0].piece;
    if (!custom && (hyphenate === false || !lang)) return [];
    const limit = css.getPropertyValue('hyphenate-limit-chars').trim();
    const [total, before, after = before] = limit.split(/\s+/);
    const first = Math.max(1, minimum(before, 2));
    const last = units.length - Math.max(1, minimum(after, 2));
    if (first > last || units.length < minimum(total, 5)) return [];
    const word = units.map(unit => unit.text).join('');
    const key = [lang, word, css.font, css.fontFamily, css.fontSize, css.fontKerning,
      css.fontFeatureSettings, css.letterSpacing, limit].join('\0');
    if (!cache.has(key)) {
      // Count the same graphemes the planner uses. Only the dictionary and
      // DOM Range APIs deal in UTF-16 offsets, never split a grapheme there.
      const boundaries = units.map(unit => unit.index - units[0].index);
      boundaries.push(word.length);
      // A replacement dictionary need not run any layout probes. If the
      // caller requests defaults, expose only usable UTF-16 positions.
      let defaults;
      function defaultSet() {
        if (defaults) return defaults;
        if (!lang) return new Set();
        defaults = nativeOffsets(word, lang, block, css, boundaries, first, last);
        if (!defaults.size && /^(en|en-US)(?:-u-.*)?$/i.test(lang)) {
          for (const offset of englishOffsets(word)) defaults.add(offset);
        }
        return defaults;
      }
      function getDefaultOffsets() {
        const offsets = defaultSet();
        return boundaries.slice(first, last + 1).filter(offset => offsets.has(offset));
      }
      const offsets = custom ? new Set(hyphenate(word, lang, getDefaultOffsets) || []) : defaultSet();
      const positions = [];
      for (let i = first; i <= last; i++) {
        if (offsets.has(boundaries[i])) positions.push(i);
      }
      cache.set(key, positions);
    }
    return cache.get(key);
  };
}
