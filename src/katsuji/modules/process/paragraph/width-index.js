import { inlineWidth } from './dom.js';
import { alignmentTolerance, basis, growth, spaceStretch } from './fit.js';

// Each prefix or suffix shapes on its own line. Keep at most one batch
// of temporary text in the DOM. An ambiguous fragment count certifies no
// widths: the caller must leave those candidates for whole-line probing.
export function measureTextRows(block, template, vertical, zoom, rows, textFor, consume) {
  if (!rows.length) return;
  const probe = template.cloneNode(false);
  probe.style.setProperty('white-space', 'pre', 'important');
  probe.style.setProperty('text-indent', '0px', 'important');
  const range = block.ownerDocument.createRange();
  try {
    block.after(probe);
    for (let i = 0; i < rows.length;) {
      const begin = i;
      const lines = [];
      let size = 0;
      do {
        const line = textFor(rows[i++]);
        lines.push(line);
        size += line.length;
      } while (i < rows.length && size < 65536);
      probe.textContent = lines.join('\n');
      range.selectNodeContents(probe);
      const widths = Array.from(range.getClientRects(), r => inlineWidth(r, vertical) / zoom).filter(w => w > 0);
      if (widths.length === lines.length) consume(begin, widths);
    }
  } finally {
    probe.remove();
  }
}

// Independent inline boxes interrupt shaping. Keep all text between two
// such boxes together, including kerning, ligatures and native word spaces.
export function createWidthIndex({
  block, source, boxes, section, anchors, styles, zoom, uniformStyle, template, edgeProbe,
}) {
  if (source.relativeOffset || styles.cloneElement ||
      styles.isolateRuby || styles.rubyIndices.size || !uniformStyle()) return;
  for (const { style, omitted, atomic, pseudoelements } of styles.elements) {
    if (omitted || atomic || pseudoelements.length || style.display !== 'inline') return;
    for (const side of ['Start', 'End']) {
      if (parseFloat(style['marginInline' + side]) || parseFloat(style['paddingInline' + side]) ||
          parseFloat(style['borderInline' + side + 'Width'])) return;
    }
  }
  const { start, end } = section;
  const { units } = source;
  const em = parseFloat(source.css.fontSize) || 16;
  // prefix[k] counts full boxes and intervening text up to the start of
  // box k. The minimum retains native text and half of each interior
  // punctuation cell. A hanging edge mark can lose its entire width.
  const prefix = [0], minimum = [0];
  const cache = new Map();
  for (let i = 0; i < anchors.length; i++) {
    const a = anchors[i];
    a.from = a.index - Number(!!a.gap?.space);
    a.to = a.index + Number(!a.gap);
    a.natural = a.gap ? a.gap.width : boxes.punctuation.get(a.index).width;
    if (i) {
      const previous = anchors[i - 1];
      // Adjacent boxes have no intervening text. CSSOM can round the
      // two sides of that same edge in opposite directions. Never mask
      // a negative advance across actual text or a larger overlap.
      const delta = a.before - previous.after;
      const run = previous.to === a.from && Math.abs(delta) <= alignmentTolerance ? 0 : delta / zoom;
      if (run < 0) return;
      prefix.push(prefix[i - 1] + previous.natural + run);
      minimum.push(minimum[i - 1] + run + (previous.gap ? 0 : previous.width));
      if (previous.to < a.from) cache.set(previous.to + ':' + a.from, { width: run });
    }
  }
  // A gap exists only when content on both sides is retained. A punctuation
  // box is retained even when the line starts or ends on the mark itself.
  const left = [], right = [], grow = [0], shrink = [0], han = [0];
  const weight = [0], free = [0];
  for (let i = start, l = 0, r = 0; i <= end; i++) {
    while (l < anchors.length && anchors[l].from - Number(!!anchors[l].gap) < i) l++;
    while (r < anchors.length && anchors[r].to + Number(!!anchors[r].gap) <= i) r++;
    left.push(l);
    right.push(r - 1);
    const gap = boxes.gaps.get(i);
    const capacity = gap ? growth(gap, em) : 0;
    grow.push(grow.at(-1) + capacity);
    weight.push(weight.at(-1) + (capacity ? basis(gap, false) : 0));
    free.push(free.at(-1) + (gap?.spaceWeight ? spaceStretch * gap.spaceWeight : capacity));
    shrink.push(shrink.at(-1) + (gap?.type === 'word' ? gap.shrink : 0));
    han.push(han.at(-1) + (gap?.hanWeight || 0));
  }

  return (lineStart, ends, target) => {
    const from = lineStart.nextVisibleStart;
    const l = left[from - start];
    const fragment = block.ownerDocument.createDocumentFragment();
    const pending = [], plain = [], candidates = [];
    function edge(a, b, onlyPlain = false, glyph = '') {
      if (a >= b) return null;
      const key = a + ':' + b + (glyph ? ':' + glyph : '');
      if (cache.has(key)) return cache.get(key);
      const part = { width: NaN };
      const first = units[a], last = units[b - 1];
      // Wrapping a preceding space or stop may move the original text
      // node. The source piece still records its author's parent.
      if (!glyph && first.isHan && first.piece === last.piece && first.piece.parent === block &&
          /^\p{Unified_Ideograph}+$/u.test(source.text.slice(first.index, last.end))) {
        plain.push({ start: first.index, end: last.end, part });
      } else if (onlyPlain) return null;
      else {
        const probe = edgeProbe(a, b, glyph);
        fragment.appendChild(probe);
        pending.push({ probe, part });
      }
      // Interior slices from a single start will not be requested again.
      if (!onlyPlain) cache.set(key, part);
      return part;
    }
    for (const last of ends) {
      const terminal = last.type === 'end' || last.type === 'hard';
      const to = last.visibleEnd;
      if (to <= from) continue;
      const r = right[to - start];
      // A split word must shape with the actual break glyph, inside the
      // same author element. Without a trailing run use a whole probe.
      if (last.glyph && (r < l || anchors[r].to >= to)) continue;
      // Upper bound keeps all marks at full width and every gap unlocked.
      // Give away the outer boxes, all inserted gaps and all word shrink.
      const expansion = grow[to - start] - grow[from + 1 - start];
      const compression = shrink[to - start] - shrink[from + 1 - start];
      // Allow a pixel of rounding per box and per cut edge. The bounds
      // can defer measurement but must never supply a width to fitLine.
      const guard = alignmentTolerance + (Math.max(1, r - l + 1) + 2) / zoom;
      const max = r < l ? 0 : prefix[r] - prefix[l] + anchors[r].natural;
      const min = r <= l ? 0 : minimum[r] - minimum[l] - (anchors[l].gap ? 0 : anchors[l].width);
      const head = edge(from, r < l ? to : anchors[l].from, r < l);
      if (r < l && !head) continue;
      const tail = r < l ? null : edge(anchors[r].to, to, false, last.glyph);
      const overhang = (units[from].westEdge ? em / 2 : 0) + (last.glyph || units[to - 1].westEdge ? em / 2 : 0)
        + (from === start ? boxes.punctuation.get(start)?.width ?? 0 : 0);
      candidates.push({ last, head, tail, terminal, min: min - compression - overhang - guard,
        natural: max + guard, expansion, canSpaceHan: han[to - start] > han[from + 1 - start] });
    }
    measureTextRows(block, template, source.vertical, zoom, plain,
      row => source.text.slice(row.start, row.end), (begin, widths) => {
        widths.forEach((width, i) => { plain[begin + i].part.width = width; });
      });
    if (pending.length) {
      block.after(fragment);
      try {
        for (const { probe, part } of pending) part.width = inlineWidth(probe.getBoundingClientRect(), source.vertical) / zoom;
      } finally {
        for (const { probe } of pending) probe.remove();
      }
    }
    const deferred = new Map();
    const sum = (p, last) => p[last.visibleEnd - start] - p[from + 1 - start];
    for (const { last, head, tail, terminal, min, natural, expansion, canSpaceHan } of candidates) {
      const sides = (head?.width ?? 0) + (tail?.width ?? 0);
      if (!Number.isFinite(sides)) continue;
      // An unfillable line keeps its entire natural shortfall. Filling it
      // via Han spacing costs at least the part beyond ordinary growth.
      const gap = target - (sides + natural);
      if (sides + min > target) deferred.set(last, { gap: Infinity, cost: Infinity });
      else if (terminal) continue;
      else if (gap > expansion) deferred.set(last, { gap, cost: canSpaceHan ? (gap - expansion) / em : Infinity });
      else if (gap > 0) {
        // Even with every gap unlocked, sum(x²/w) >= sum(x)²/sum(w).
        // Anything beyond all penalty-free capacity incurs space excess.
        const total = sum(weight, last);
        if (!(total > 0)) continue;
        const deformation = gap * gap / total;
        const excess = Math.max(0, gap - sum(free, last));
        const cost = (deformation / 8 + excess) / em;
        if (Number.isFinite(cost)) deferred.set(last, { gap: 0, cost });
      }
    }
    return deferred;
  };
}
