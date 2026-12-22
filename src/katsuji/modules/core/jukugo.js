/** 熟语：`<jukugo>` 包一字一 ruby；`<ruby jukugo>` 已是一颗。关键字可配。 */
import { copyProbeTree } from './probe-dom.js';
import { lastSignificantCharIndexOnLine, lineItemBounds } from '../measure/paragraph-items.js';
import { copyHostInlineSize, rectInline, hasVerticalInlineAxis } from './flow.js';

export function resolveJukugoName(hangOpts) {
  var n = hangOpts && hangOpts.jukugo;
  if (n == null || String(n).trim() === '') return 'jukugo';
  return String(n).trim();
}

export function closestJukugoWrapper(el, name) {
  if (!el || !el.closest || !name) return null;
  try {
    return el.closest(name);
  } catch (err) {
    return null;
  }
}

export function rubyHasJukugoAttr(ruby, name) {
  return !!(ruby && ruby.hasAttribute && name && ruby.hasAttribute(name));
}

export function rubyPairs(ruby) {
  var pairs = [];
  if (!ruby) return pairs;
  var base = '';
  var kids = ruby.childNodes;
  for (var i = 0; i < kids.length; i++) {
    var n = kids[i];
    if (n.nodeType === 1) {
      var tag = n.tagName && n.tagName.toUpperCase();
      if (tag === 'RT') {
        pairs.push({ base: base, rt: n.textContent || '' });
        base = '';
        continue;
      }
      if (tag === 'RP' || tag === 'RTC') continue;
      if (tag === 'RB') {
        base += n.textContent || '';
        continue;
      }
      base += n.textContent || '';
      continue;
    }
    if (n.nodeType === 3) base += n.nodeValue || '';
  }
  return pairs;
}

function appendPairsToRuby(ruby, pairs, doc) {
  for (var i = 0; i < pairs.length; i++) {
    if (pairs[i].base) ruby.appendChild(doc.createTextNode(pairs[i].base));
    var rt = doc.createElement('rt');
    rt.textContent = pairs[i].rt;
    ruby.appendChild(rt);
  }
}

export function collectRubyPairs(rubies) {
  var pairs = [];
  if (!rubies) return pairs;
  for (var i = 0; i < rubies.length; i++) {
    var p = rubyPairs(rubies[i]);
    if (p.length) {
      for (var j = 0; j < p.length; j++) pairs.push(p[j]);
    } else {
      pairs.push({ base: rubies[i].textContent || '', rt: '' });
    }
  }
  return pairs;
}

function isAlreadyGroupRuby(ruby) {
  var pairs = rubyPairs(ruby);
  if (pairs.length !== 1) return false;
  return Array.from(pairs[0].base).length > 1;
}

function writeStoredPairs(ruby, pairs, from) {
  try {
    ruby.setAttribute('data-ts-jukugo-pairs', JSON.stringify(pairs));
  } catch (err) {
    /* ignore */
  }
  if (from) ruby.setAttribute('data-ts-jukugo-from', from);
}

function readStoredPairs(ruby) {
  var raw = ruby && ruby.getAttribute && ruby.getAttribute('data-ts-jukugo-pairs');
  if (!raw) return null;
  try {
    var parsed = JSON.parse(raw);
    return parsed && parsed.length ? parsed : null;
  } catch (err) {
    return null;
  }
}

function fillGroupRuby(ruby, pairs, doc) {
  var base = '';
  var reading = '';
  for (var i = 0; i < pairs.length; i++) {
    base += pairs[i].base || '';
    reading += pairs[i].rt || '';
  }
  if (base) ruby.appendChild(doc.createTextNode(base));
  var rt = doc.createElement('rt');
  rt.textContent = reading;
  ruby.appendChild(rt);
}

export function probeJukugoRunWidthPx(rubies, name = 'jukugo') {
  if (!rubies || !rubies.length) return 0;
  var first = rubies[0];
  if (
    rubies.length === 1 &&
    (isAlreadyGroupRuby(first) ||
      (first.getAttribute && first.getAttribute('data-ts-jukugo-merged') === '1') ||
      rubyPairs(first).length < 2)
  ) {
    var live = rectInline(first.getBoundingClientRect(), hasVerticalInlineAxis(first));
    return live > 0 ? live : 0;
  }
  var pairs = collectRubyPairs(rubies);
  if (pairs.length < 2 && rubies.length < 2) {
    var own = rectInline(first.getBoundingClientRect(), hasVerticalInlineAxis(first));
    return own > 0 ? own : 0;
  }
  var doc = first.ownerDocument;
  var host =
    (first.closest && first.closest('p, h1, h2, h3, h4, h5, h6, li')) || first.parentNode;
  if (!doc || !host || !host.parentNode) return 0;
  var clone = copyProbeTree(host);
  clone.style.position = 'absolute';
  clone.style.left = '-99999px';
  clone.style.top = '0';
  clone.style.visibility = 'hidden';
  clone.style.pointerEvents = 'none';
  copyHostInlineSize(clone, host);
  host.parentNode.appendChild(clone);
  try {
    const srcList = [...host.querySelectorAll('ruby')];
    const dstList = clone.querySelectorAll('ruby');
    const run = Array.from(rubies, ruby => dstList[srcList.indexOf(ruby)]).filter(Boolean);
    if (!run.length) return 0;
    const merged = mergeJukugoRubies(run, name);
    if (!merged) return 0;
    const width = rectInline(merged.getBoundingClientRect(), hasVerticalInlineAxis(merged));
    return width > 0 ? width : 0;
  } finally {
    clone.remove();
  }
}

function isSkippableBetweenRubies(node) {
  if (!node) return false;
  if (node.nodeType === 3) return !String(node.nodeValue || '').replace(/\s+/g, '');
  if (node.nodeType !== 1) return true;
  return !!(node.classList && node.classList.contains('ts-gap')) ||
    node.getAttribute?.('data-ts-plan-gap-kind') === 'source';
}

export function splitContiguousRubyRuns(rubies) {
  var runs = [];
  var cur = [];
  for (var i = 0; i < rubies.length; i++) {
    if (!cur.length) {
      cur.push(rubies[i]);
      continue;
    }
    var prev = cur[cur.length - 1];
    var ok = prev.parentNode && prev.parentNode === rubies[i].parentNode;
    var node = prev.nextSibling;
    while (ok && node && node !== rubies[i]) {
      if (!isSkippableBetweenRubies(node)) ok = false;
      node = node.nextSibling;
    }
    if (ok && node === rubies[i]) cur.push(rubies[i]);
    else {
      runs.push(cur);
      cur = [rubies[i]];
    }
  }
  if (cur.length) runs.push(cur);
  return runs;
}

export function jukugoRubiesOnLine(wrapper, items, startIndex, endIndex, charItemRubyEl, name) {
  var seen = [];
  if (!wrapper) return seen;
  for (var i = startIndex; i <= endIndex && i < items.length; i++) {
    if (items[i].type !== 'char') continue;
    var ruby = charItemRubyEl(items[i]);
    if (!ruby) continue;
    if (closestJukugoWrapper(ruby, name) !== wrapper) continue;
    if (seen.indexOf(ruby) >= 0) continue;
    seen.push(ruby);
  }
  return seen;
}

export function contiguousJukugoRunOnLine(ruby, items, startIndex, endIndex, charItemRubyEl, name) {
  if (!ruby) return [];
  var wrap = closestJukugoWrapper(ruby, name);
  var all = jukugoRubiesOnLine(wrap, items, startIndex, endIndex, charItemRubyEl, name);
  var runs = splitContiguousRubyRuns(all);
  for (var i = 0; i < runs.length; i++) {
    if (runs[i].indexOf(ruby) >= 0) return runs[i];
  }
  return all.indexOf(ruby) >= 0 ? [ruby] : [];
}

// Keep the actual nodes, including attributes, listeners, comments and the
// whitespace between rubies. Serialized markup still has the stored pairs.
const originalRuns = new WeakMap();

export function mergeJukugoRubies(rubies, name, retainSource = false) {
  if (!rubies || !rubies.length) return null;
  var pairs = collectRubyPairs(rubies);
  if (pairs.length < 2 && rubies.length < 2) return null;
  var first = rubies[0];
  if (!first || !first.parentNode) return null;
  var doc = first.ownerDocument;
  var merged = doc.createElement('ruby');
  if (name) {
    merged.setAttribute(name, '');
    merged.setAttribute('data-ts-jukugo-name', name);
  }
  merged.setAttribute('data-ts-jukugo-merged', '1');
  writeStoredPairs(merged, pairs, rubies.length === 1 ? 'B' : 'A');
  if (!retainSource) fillGroupRuby(merged, pairs, doc);
  first.parentNode.insertBefore(merged, first);
  var node = first;
  var last = rubies[rubies.length - 1];
  var drop = [];
  while (node) {
    var next = node.nextSibling;
    if (retainSource || rubies.indexOf(node) >= 0 || isSkippableBetweenRubies(node)) drop.push(node);
    if (node === last) break;
    node = next;
  }
  originalRuns.set(merged, drop);
  if (retainSource) {
    const base = doc.createElement('span');
    base.setAttribute('data-ts-jukugo-base', '');
    base.append(...drop);
    const rt = doc.createElement('rt');
    rt.setAttribute('data-ts-jukugo-reading', pairs.map(pair => pair.rt).join(''));
    merged.append(base, rt);
  } else {
    for (const original of drop) original.remove();
  }
  return merged;
}

export function unmergeOne(ruby) {
  var parent = ruby.parentNode;
  if (!parent) return;
  const originals = originalRuns.get(ruby);
  if (originals) {
    ruby.replaceWith(...originals);
    originalRuns.delete(ruby);
    return;
  }
  var doc = ruby.ownerDocument;
  var pairs = readStoredPairs(ruby) || rubyPairs(ruby);
  var from = ruby.getAttribute('data-ts-jukugo-from');
  var name = ruby.getAttribute('data-ts-jukugo-name');
  if (!name && ruby.hasAttribute('jukugo')) name = 'jukugo';
  if (pairs.length < 2) {
    ruby.removeAttribute('data-ts-jukugo-merged');
    ruby.removeAttribute('data-ts-jukugo-pairs');
    ruby.removeAttribute('data-ts-jukugo-from');
    return;
  }
  if (from === 'B') {
    var b = doc.createElement('ruby');
    if (name) b.setAttribute(name, '');
    appendPairsToRuby(b, pairs, doc);
    parent.insertBefore(b, ruby);
    parent.removeChild(ruby);
    return;
  }
  for (var i = 0; i < pairs.length; i++) {
    var r = doc.createElement('ruby');
    if (pairs[i].base) r.appendChild(doc.createTextNode(pairs[i].base));
    var rt = doc.createElement('rt');
    rt.textContent = pairs[i].rt;
    r.appendChild(rt);
    parent.insertBefore(r, ruby);
  }
  parent.removeChild(ruby);
}

export function unmergeJukugoInBlock(block) {
  if (!block || !block.querySelectorAll) return;
  var merged = block.querySelectorAll('ruby[data-ts-jukugo-merged]');
  for (var i = 0; i < merged.length; i++) unmergeOne(merged[i]);
}

function canMergeRun(run) {
  if (!run || !run.length) return false;
  if (run[0].getAttribute && run[0].getAttribute('data-ts-jukugo-merged') === '1') return false;
  if (run.length >= 2) return true;
  return rubyPairs(run[0]).length >= 2 && !isAlreadyGroupRuby(run[0]);
}

// A browser may wrap between two pairs of a single marked ruby. Its
// projected advance then counts the whole reading on both sides of the
// decision. Resolve just this invalid split before comparing the two lines.
export function mergeSplitJukugo(layout, L, hangOpts, charItemRubyEl) {
  const { items, heads } = layout;
  const next = heads[L + 1];
  const ruby = charItemRubyEl(items[next]);
  if (!ruby) return false;
  const name = resolveJukugoName(hangOpts);
  if (!rubyHasJukugoAttr(ruby, name) || !canMergeRun([ruby])) return false;
  const last = lastSignificantCharIndexOnLine(items, heads[L], next);
  if (charItemRubyEl(items[last]) !== ruby) return false;
  return !!mergeJukugoRubies([ruby], name);
}

export function jukugoRuns(rubies, name) {
  const wrappers = new Map();
  const lone = [];
  for (const ruby of new Set(rubies)) {
    if (!ruby || ruby.getAttribute('data-ts-jukugo-merged') === '1') continue;
    const wrap = closestJukugoWrapper(ruby, name);
    if (wrap) {
      if (!wrappers.has(wrap)) wrappers.set(wrap, []);
      wrappers.get(wrap).push(ruby);
    } else if (rubyHasJukugoAttr(ruby, name)) lone.push([ruby]);
  }
  const runs = [...wrappers.values()].flatMap(splitContiguousRubyRuns);
  return runs.concat(lone).filter(canMergeRun);
}

export function collectJukugoMergeRuns(layout, L, hangOpts, charItemRubyEl) {
  if (!layout || !layout.items || L < 0 || L >= layout.heads.length) return [];
  const range = lineItemBounds(layout.items, layout.heads, L);
  const rubies = [];
  for (let i = range.startIndex; i <= range.endIndex && i < layout.items.length; i++) {
    if (layout.items[i].type === 'char') rubies.push(charItemRubyEl(layout.items[i]));
  }
  return jukugoRuns(rubies, resolveJukugoName(hangOpts));
}

export function willMergeJukugoOnLine(layout, L, hangOpts, charItemRubyEl) {
  return collectJukugoMergeRuns(layout, L, hangOpts, charItemRubyEl).length > 0;
}
