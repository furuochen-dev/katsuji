/** 放宽容器 line-break，避免 UA 禁则断行抢在脚本避头之前 */
import { getDocument } from '../../env.js';

// CSSOM writes normalize the whole attribute, including an absent style.
const containerStyles = new WeakMap();

var RUBY_SKIP_STYLE_ID = 'ts-ruby-skip-line-break';
var RUBY_SKIP_CSS =
  '[data-ts-relax="1"] ruby, [data-ts-relax="1"] rt, [data-ts-relax="1"] rp, [data-ts-relax="1"] rtc {' +
  'line-break: auto; overflow-wrap: normal; }';

function ensureRubySkipStyle(root) {
  var documentRef = getDocument(root);
  if (!documentRef || !documentRef.head) return;
  if (documentRef.getElementById(RUBY_SKIP_STYLE_ID)) return;
  var style = documentRef.createElement('style');
  style.id = RUBY_SKIP_STYLE_ID;
  style.textContent = RUBY_SKIP_CSS;
  documentRef.head.appendChild(style);
}

export function relaxBuiltinLineBreak(root) {
  if (!root || root.nodeType !== 1 || !root.style) return;
  const current = root.style.getPropertyValue('line-break');
  const priority = root.style.getPropertyPriority('line-break');
  // Authors may replace style.cssText on resize without touching the flag.
  if (root.getAttribute('data-ts-relax') === '1' && current === 'anywhere' && priority === 'important') return;
  root.setAttribute('data-ts-relax', '1');
  root.setAttribute('data-ts-prev-line-break', current);
  if (priority) root.setAttribute('data-ts-prev-line-break-priority', priority);
  else root.removeAttribute('data-ts-prev-line-break-priority');
  const original = root.getAttribute('style');
  root.style.setProperty('line-break', 'anywhere', 'important');
  containerStyles.set(root, { original, applied: root.getAttribute('style') });
  ensureRubySkipStyle(root);
}

export function unrelaxBuiltinLineBreak(root) {
  if (!root || root.nodeType !== 1 || !root.style) return;
  if (root.getAttribute('data-ts-relax') !== '1') return;
  const prev = root.getAttribute('data-ts-prev-line-break');
  const priority = root.getAttribute('data-ts-prev-line-break-priority') || '';
  const snapshot = containerStyles.get(root);
  containerStyles.delete(root);
  if (snapshot && root.getAttribute('style') === snapshot.applied) {
    if (snapshot.original === null) root.removeAttribute('style');
    else root.setAttribute('style', snapshot.original);
  } else if (root.style.getPropertyValue('line-break') === 'anywhere' &&
             root.style.getPropertyPriority('line-break') === 'important') {
    if (prev) root.style.setProperty('line-break', prev, priority);
    else root.style.removeProperty('line-break');
    if (snapshot?.original === null && root.getAttribute('style') === '') root.removeAttribute('style');
  }
  root.removeAttribute('data-ts-prev-line-break-priority');
  root.removeAttribute('data-ts-relax');
  root.removeAttribute('data-ts-prev-line-break');
}
