/** 一轮排版的行进度和可撤销编辑。初次扫描、重排、复位共用。 */
export const steps = new WeakMap();
export const runs = new WeakMap();
const blockSelector = 'p, h1, h2, h3, h4, h5, h6, li';

export function typesetBlocks(root) {
  // Never measure a descendant paragraph a second time as part of its list
  // item. In particular the two paragraphs may be using different widths.
  const candidates = [...root.querySelectorAll(blockSelector)];
  if (root.matches?.(blockSelector)) candidates.unshift(root);
  return candidates.filter(block =>
    !block.closest('script, style, textarea, noscript, pre, code') && !block.querySelector(blockSelector));
}

export function clearProgress(root) {
  runs.get(root)?.abort();
  runs.delete(root);
  steps.delete(root);
  if (root.nodeType !== 1) return;
  root.removeAttribute('data-ts-step-phase');
  root.removeAttribute('data-ts-step-block');
  root.removeAttribute('data-ts-step-line');
}

const paragraphs = new WeakMap();

export function paragraphFor(block) {
  return paragraphs.get(block);
}

export function editorForText(node) {
  return paragraphs.get(node.parentElement?.closest(blockSelector))?.editor;
}

export function rememberParagraph(block, state) {
  paragraphs.set(block, state);
}

export function resetParagraphSource(source) {
  try {
    source?.frame?.reset();
  } finally {
    source?.groupEditor?.reset();
  }
}

export function resetParagraph(block) {
  const state = paragraphs.get(block);
  if (!state) return false;
  paragraphs.delete(block);
  try {
    state.reset();
  } finally {
    resetParagraphSource(state.source);
  }
  return true;
}
