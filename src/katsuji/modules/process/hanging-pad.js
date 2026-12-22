/** 关闭行长取整时沿用对称悬挂沟。 */
import { win } from '../env.js';
import { hangingPadPlan, nextHangPadEm } from './typeset-rules.js';

const savedStyles = new WeakMap();

function addPad(block, cssProp, dataKey, editor) {
  if (editor) {
    const css = block.ownerDocument.defaultView.getComputedStyle(block);
    const em = parseFloat(css.fontSize) || 16;
    const current = parseFloat(css.getPropertyValue(cssProp)) || 0;
    editor.style(block, cssProp, nextHangPadEm(current / em) * em + 'px');
    return;
  }
  var inline = block.style.getPropertyValue(cssProp);
  block.setAttribute(dataKey, inline === '' || inline == null ? '__none__' : inline);
  var emPx = 16;
  var curPx = 0;
  if (win && win.getComputedStyle) {
    var cs = win.getComputedStyle(block);
    emPx = parseFloat(cs.fontSize) || 16;
    curPx = parseFloat(cs.getPropertyValue(cssProp)) || 0;
  }
  block.style.setProperty(cssProp, nextHangPadEm(curPx / emPx) + 'em');
}

function restorePad(block, cssProp, dataKey) {
  var prev = block.getAttribute(dataKey);
  if (prev == null) return;
  block.removeAttribute(dataKey);
  if (prev === '__none__') {
    block.style.removeProperty(cssProp);
    return;
  }
  block.style.setProperty(cssProp, prev);
}

export function clearHangGutter(block) {
  if (!block || !block.getAttribute) return;
  var sides = block.getAttribute('data-ts-hang-pad');
  if (!sides) return;
  const saved = savedStyles.get(block);
  savedStyles.delete(block);
  block.removeAttribute('data-ts-hang-pad');
  if (saved && saved.applied === block.style.cssText) {
    block.removeAttribute('data-ts-hang-pad-end');
    block.removeAttribute('data-ts-hang-pad-start');
    // Reading the attribute synchronizes pending CSSOM edits before removal.
    if (saved.original == null) {
      if (block.hasAttribute('style')) block.removeAttribute('style');
    } else block.setAttribute('style', saved.original);
    return;
  }
  restorePad(block, 'padding-inline-end', 'data-ts-hang-pad-end');
  restorePad(block, 'padding-inline-start', 'data-ts-hang-pad-start');
  restorePad(block, 'paddingRight', 'data-ts-hang-pad-right');
  restorePad(block, 'paddingLeft', 'data-ts-hang-pad-left');
}

/** 2′ 造成的假剩余：两侧都加后内容盒已是正文框；只加一侧再扣 0.5 */
export function hangPadEmFromBlock(block) {
  var sides = block && block.getAttribute && block.getAttribute('data-ts-hang-pad');
  if (sides === 'start' || sides === 'end' || sides === 'left' || sides === 'right') return 0.5;
  return 0;
}

export function applyHangGutter(block, hangingPunctuation, editor) {
  clearHangGutter(block);
  var plan = hangingPadPlan(hangingPunctuation);
  if (!plan.start && !plan.end) return;
  const original = block.getAttribute('style');
  if (plan.end) addPad(block, 'padding-inline-end', 'data-ts-hang-pad-end', editor);
  if (plan.start) addPad(block, 'padding-inline-start', 'data-ts-hang-pad-start', editor);
  if (editor) return;
  savedStyles.set(block, { original, applied: block.style.cssText });
  block.setAttribute('data-ts-hang-pad', plan.start && plan.end ? 'both' : plan.start ? 'start' : 'end');
}
