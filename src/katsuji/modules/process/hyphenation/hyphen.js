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

function wordRuler(document, { word, lang, css }) {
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
  return ruler;
}

function prepareWord(ruler, range, { word, boundaries, first, last }) {
  const lineHeight = ruler.getBoundingClientRect().height;
  const rows = [];
  if (lineHeight) {
    const text = ruler.firstChild;
    const zoom = ruler.currentCSSZoom || 1;
    const advance = (from, to) => {
      range.setStart(text, from);
      range.setEnd(text, to);
      return range.getBoundingClientRect().width / zoom;
    };
    const hyphenWidth = advance(word.length, word.length + 1);
    for (let i = first; i <= last; i++) {
      const width = advance(0, boundaries[i]) + hyphenWidth + 0.75;
      rows.push(width);
    }
  }
  const probes = Array.from({ length: Math.min(rows.length, batchSize) }, () => {
    const row = ruler.cloneNode(false);
    row.style.cssText += ';line-break:auto;word-break:normal;overflow-wrap:normal;' +
      '-webkit-hyphens:auto;hyphens:auto;white-space:normal;text-wrap:wrap;hyphenate-character:"-"';
    row.textContent = word;
    return row;
  });
  return { probes, rows, lineHeight };
}

// Share layout reads across words, keeping at most 32 full word copies
// live even when one unusually long word needs several batches.
const batchSize = 32;

function nativeOffsets(block, requests) {
  if (!requests.length) return;
  const document = block.ownerDocument;
  const stage = document.createElement('div');
  stage.style.cssText = 'all:initial;position:fixed;inset:0;inline-size:0;block-size:0;' +
    'overflow:hidden;visibility:hidden;pointer-events:none';
  const root = stage.attachShadow({ mode: 'closed' });
  const range = document.createRange();
  document.body.appendChild(stage);
  try {
    for (let i = 0; i < requests.length;) {
      const words = [];
      let total = 0;
      while (i < requests.length) {
        const entry = requests[i];
        const trials = entry.last - entry.first + 1;
        if (words.length && total + trials > batchSize) break;
        words.push(entry);
        total += trials;
        i++;
      }
      const rulers = words.map(entry => wordRuler(document, entry));
      root.replaceChildren(...rulers);
      const group = words.map((entry, j) => prepareWord(rulers[j], range, entry));
      root.append(...group.flatMap(row => row.probes));
      for (let at = 0; at < total; at += batchSize) {
        for (const { probes, rows } of group) {
          for (let j = 0; j < probes.length && j + at < rows.length; j++) probes[j].style.width = rows[j + at] + 'px';
        }
        group.forEach(({ probes, rows, lineHeight }, k) => {
          const { boundaries, first, last, found } = words[k];
          for (let j = 0; j < probes.length && j + at < rows.length; j++) {
            const probe = probes[j];
            if (probe.getBoundingClientRect().height < 1.5 * lineHeight) continue;
            const offset = firstWrap(range, probe.firstChild, boundaries, last, lineHeight);
            if (offset >= first && offset <= last) found.add(boundaries[offset]);
          }
        });
      }
    }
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
  function batch(groups, block) {
    const requests = new Map();
    const keys = groups.map(units => {
      const { lang, style: css } = units[0].piece;
      if (!custom && (hyphenate === false || !lang)) return;
      const limit = css.getPropertyValue('hyphenate-limit-chars').trim();
      const [total, before, after = before] = limit.split(/\s+/);
      const first = Math.max(1, minimum(before, 2));
      const last = units.length - Math.max(1, minimum(after, 2));
      if (first > last || units.length < minimum(total, 5)) return;
      const word = units.map(unit => unit.text).join('');
      const key = [lang, word, css.font, css.fontFamily, css.fontSize, css.fontKerning,
        css.fontFeatureSettings, css.letterSpacing, limit].join('\0');
      if (cache.has(key) || requests.has(key)) return key;
      const boundaries = units.map(unit => unit.index - units[0].index);
      boundaries.push(word.length);
      requests.set(key, { word, lang, css, boundaries, first, last, found: new Set() });
      return key;
    });
    if (!custom) nativeOffsets(block, [...requests.values()]);
    for (const [key, request] of requests) {
      const { word, lang, boundaries, first, last, found } = request;
      // A custom dictionary runs in source order. It only pays for a
      // browser measurement if it explicitly requests default offsets.
      let defaults;
      function getDefaultOffsets() {
        if (!defaults) {
          if (custom && lang) nativeOffsets(block, [request]);
          if (!found.size && /^(en|en-US)(?:-u-.*)?$/i.test(lang)) {
            for (const offset of englishOffsets(word)) found.add(offset);
          }
          defaults = boundaries.slice(first, last + 1).filter(offset => found.has(offset));
        }
        return defaults.slice();
      }
      const offsets = new Set(custom ? hyphenate(word, lang, getDefaultOffsets) || [] : getDefaultOffsets());
      const positions = [];
      for (let i = first; i <= last; i++) {
        if (offsets.has(boundaries[i])) positions.push(i);
      }
      cache.set(key, positions);
    }
    return keys.map(key => cache.get(key) || []);
  }
  const lookup = (units, block) => batch([units], block)[0];
  if (!custom && hyphenate !== false) lookup.batch = batch;
  return lookup;
}
