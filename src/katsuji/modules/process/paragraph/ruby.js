import { inlineProperties } from '../../core/probe-dom.js';
import { inlineStart, inlineEnd, span } from './dom.js';

const layout = [...inlineProperties, 'ruby-align', 'ruby-position', 'ruby-overhang', 'text-align'];
const appearance = [...layout, 'color', 'background-color', 'text-shadow', 'text-decoration-line',
  'text-decoration-color', 'text-decoration-style', 'text-decoration-thickness', 'text-underline-offset',
  'text-emphasis-style', 'text-emphasis-position', 'text-emphasis-color', '-webkit-text-fill-color'];

// A max-content probe can count native overhang that a constrained line
// rejects by moving the entire ruby, even with text-wrap-mode: nowrap.
const wrapChecks = new WeakMap();
export function wrapsRubyUnderNowrap(doc) {
  if (wrapChecks.has(doc)) return wrapChecks.get(doc);
  const probe = doc.createElement('div');
  probe.style.cssText = 'all:initial!important;display:block!important;position:absolute!important;' +
    'visibility:hidden!important;white-space:nowrap!important;line-break:anywhere!important;' +
    'font:20px/2 sans-serif!important;inline-size:12em!important';
  const ruby = doc.createElement('ruby');
  const rt = doc.createElement('rt');
  const end = doc.createElement('span');
  ruby.style.cssText = 'all:revert!important;line-break:auto!important;white-space:nowrap!important';
  rt.style.cssText = 'all:revert!important;font-size:.5em!important';
  end.style.cssText = 'all:unset!important;display:inline-block!important;inline-size:0!important';
  rt.textContent = 'かなかなかな';
  ruby.append('字', rt);
  probe.append('文', ruby, end);
  (doc.body || doc.documentElement).append(probe);
  try {
    const before = ruby.getBoundingClientRect();
    probe.style.setProperty('inline-size', '1px', 'important');
    const moved = ruby.getBoundingClientRect().top - before.top > before.height / 2;
    if (before.height > 0) wrapChecks.set(doc, moved);
    return moved;
  } finally {
    probe.remove();
  }
}

export function outerRubies(root) {
  return [...root.querySelectorAll('ruby')].filter(ruby =>
    !ruby.parentElement.closest('ruby,[data-ts-plan-ruby]'));
}

// Inserting a span changes selectors such as p > ruby > rt. Resolve the
// author's styles *after* composing readings, but before inserting the boxes.
// Batch reads and writes across all connected candidates in this measurement.
export function isolateRubies(rubies, editor) {
  if (!rubies.length) return;
  const properties = editor ? appearance : layout;
  const view = rubies[0].ownerDocument.defaultView;
  const styles = [];
  for (const ruby of rubies) {
    for (const node of [ruby, ...ruby.querySelectorAll('*')]) {
      const css = view.getComputedStyle(node);
      styles.push({ node, values: properties.map(name => css.getPropertyValue(name)) });
    }
  }
  for (const ruby of rubies) {
    const box = span(ruby.ownerDocument, 'data-ts-plan-ruby');
    box.style.cssText = 'all:unset!important;display:inline-block!important;text-indent:0!important';
    if (editor) editor.wrap({ node: ruby, text: false }, box);
    else {
      ruby.before(box);
      box.append(ruby);
    }
  }
  const changes = [];
  for (const { node, values } of styles) {
    const css = view.getComputedStyle(node);
    properties.forEach((name, i) => {
      if (values[i] && values[i] !== css.getPropertyValue(name)) changes.push([node, name, values[i]]);
    });
  }
  for (const [node, name, value] of changes) {
    if (editor) editor.style(node, name, value);
    else node.style.setProperty(name, value, 'important');
  }
}

// An isolation box removes the browser's ability to let a reading extend
// over a plain neighbour. Reclaim only the measured clearance outside the
// base, after normal compression is exhausted. Never overlap another reading.
export function fitIsolatedReadings(probe, elements, needed, zoom, range) {
  if (!(needed > 0)) return;
  const view = probe.ownerDocument.defaultView;
  const mode = view.getComputedStyle(probe).writingMode;
  const horizontal = mode === 'horizontal-tb';
  // Some engines resolve "none" to "spaces". Only automatic overhang
  // permits a reading to extend into the adjacent character cell.
  const automatic = node => view.getComputedStyle(node).rubyOverhang === 'auto';
  const edits = [];
  let available = 0;
  for (const box of probe.querySelectorAll('[data-ts-plan-ruby]')) {
    const ruby = box.firstElementChild;
    const rt = ruby.querySelector(':scope > rt:only-of-type');
    if (!rt || !automatic(ruby)) continue;
    const originals = [...box.querySelectorAll('ruby[data-ts-plan-probe-style]')]
      .map(node => elements[node.dataset.tsPlanProbeStyle].node);
    if (!originals.length || !originals.every(automatic)) continue;
    range.setStart(ruby, 0);
    range.setEndBefore(rt);
    const base = range.getBoundingClientRect();
    const reading = rt.getBoundingClientRect();
    const limit = parseFloat(view.getComputedStyle(rt).fontSize) * (rt.currentCSSZoom || 1) / 2;
    for (const side of ['start', 'end']) {
      const start = side === 'start';
      const neighbor = start ? box.previousSibling : box.nextSibling;
      if (neighbor?.nodeType !== 3 || !(start ? /\p{Ideographic}$/u : /^\p{Ideographic}/u).test(neighbor.data)) continue;
      range.selectNodeContents(neighbor);
      const text = range.getBoundingClientRect();
      const overlap = horizontal
        ? Math.min(reading.bottom, text.bottom) - Math.max(reading.top, text.top)
        : Math.min(reading.right, text.right) - Math.max(reading.left, text.left);
      if (overlap > 1 / 64) continue;
      const space = start ? inlineStart(base, mode) - inlineStart(reading, mode)
        : inlineEnd(reading, mode) - inlineEnd(base, mode);
      const clearance = Math.min(space, limit) / zoom;
      if (!(clearance > 0)) continue;
      edits.push({ node: originals[0], side, clearance, scale: (box.currentCSSZoom || 1) / zoom });
      available += clearance;
    }
  }
  if (available < needed) return;
  return edits.map(({ node, side, clearance, scale }) => ({ node, side, amount: needed * clearance / available / scale }));
}
