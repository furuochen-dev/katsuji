/** 每段共用一个游标。整篇排版与单步排版只在调用 nextLine 的次数上有差别。 */
import { clearProgress, resetParagraph, steps, typesetBlocks } from '../core/paragraph-state.js';
import { hangOptions } from '../core/config.js';
import { resetGapStyles, resetAllGapStyles, restoreMissingGaps } from './preprocess/segmenter.js';
import { unwrapHalfPunctInBlock, unwrapNoneRuns } from '../core/punct-wrap.js';
import { unmergeJukugoInBlock } from '../core/jukugo.js';
import { glueTwoEmKeepPairs } from './preprocess/combo.js';
import { relaxBuiltinLineBreak } from './preprocess/line-break.js';
import { defaultRoot } from '../env.js';
import { processLine } from './process-line.js';
import { applyHangGutter, clearHangGutter } from './hanging-pad.js';
import { applyPunctForElement, restorePunctFromConfig } from '../core/punct-config.js';
import { prepareParagraph } from './paragraph/index.js';
import { createEditor } from './paragraph/dom.js';
import { setTextFlow } from './paragraph/boxes.js';
import { recheckPulls } from './paragraph/recheck.js';
import { createHyphenator } from './hyphenation/hyphen.js';

function clearLive(block, restore = true, editor) {
  clearHangGutter(block);
  if (restore) resetAllGapStyles(block);
  else resetGapStyles(block);
  unwrapHalfPunctInBlock(block);
  unmergeJukugoInBlock(block);
  unwrapNoneRuns(block);
  editor?.reset();
  restoreMissingGaps(block);
}

function prepareLive(block, state, hang, relax) {
  const { source } = state;
  const editor = createEditor(block);
  state.editor = editor;
  if (source) setTextFlow(block, source.css, editor, relax);
  if (!state.choices) clearLive(block, false);
  glueTwoEmKeepPairs(block, editor);
  if (!source?.frame) applyHangGutter(block, hang.hangingPunctuation);
  else if (source.frame.gutter) editor.attribute(block, 'data-ts-hang-pad', 'both');
  state.reset = () => clearLive(block, true, editor);
}

function finishParagraph(block, state, relax) {
  if (!state.alternatives) return;
  const alternatives = state.alternatives;
  state.alternatives = null;
  recheckPulls(block, alternatives, state.bind, (choices, earlier) => {
    // Rewind only the reversible line edits. The source, allowed breaks
    // and measured frame belong to the paragraph and survive every trial.
    state.reset();
    state.choices = choices;
    state.earlier = earlier;
    prepareLive(block, state, state.hang, relax);
    let hint;
    for (let line = 0; ; line++) {
      hint = processLine(block, line, state.hang, hint, state);
      if (!hint) break;
    }
  });
  state.choices = null;
  state.earlier = null;
}

function begin(root, options) {
  clearProgress(root);
  const relax = options.relaxBuiltinLineBreak !== false;
  if (relax) relaxBuiltinLineBreak(root);
  const blocks = typesetBlocks(root);
  for (const block of blocks) resetParagraph(block);
  const policy = {
    relax,
    hang: hangOptions(options),
    strategy: options.lineBreakStrategy || 'auto',
    hyphenate: createHyphenator(options.hyphenate),
    hanFallback: options.hanFallback !== false,
  };
  return { blocks, policy, index: 0, line: 0, paragraph: null, hint: null };
}

function nextLine(cursor) {
  const { blocks, policy } = cursor;
  while (cursor.index < blocks.length) {
    const block = blocks[cursor.index];
    applyPunctForElement(block);
    cursor.paragraph ||= prepareParagraph(block, policy, prepareLive);
    const hit = processLine(block, cursor.line, cursor.paragraph.hang, cursor.hint, cursor.paragraph);
    if (hit) {
      hit.block = block;
      hit.blockIndex = cursor.index;
      cursor.hint = { headCharCounts: hit.headCharCounts, metrics: hit.metrics };
      cursor.line++;
      return hit;
    }
    finishParagraph(block, cursor.paragraph, policy.relax);
    cursor.index++;
    cursor.line = 0;
    cursor.paragraph = cursor.hint = null;
  }
  return null;
}

export function applyHangAvoidance(root, options) {
  root = defaultRoot(root);
  if (!root) return;
  try {
    const cursor = begin(root, options || {});
    while (nextLine(cursor)) { /* exhaust the same cursor used for stepping */ }
  } catch (error) {
    resetHangAdjustments(root);
    throw error;
  } finally {
    restorePunctFromConfig();
  }
}

/** 清掉避头尾、连写和行宽余量，保留 apply() 插入的 ts-gap。 */
export function resetHangAdjustments(root) {
  root = defaultRoot(root);
  if (!root) return;
  clearProgress(root);
  try {
    for (const block of typesetBlocks(root)) {
      if (!resetParagraph(block)) clearLive(block);
    }
    relaxBuiltinLineBreak(root);
  } finally {
    restorePunctFromConfig();
  }
}

/** 一次完成一行。重复调用至 null，再次开始前调用 resetHangAdjustments。 */
export function stepHangAvoidance(root, options) {
  root = defaultRoot(root);
  if (!root) return null;
  try {
    const cursor = steps.get(root) || begin(root, options || {});
    steps.set(root, cursor);
    const hit = nextLine(cursor);
    if (root.nodeType === 1) {
      root.setAttribute('data-ts-step-phase', 'lines');
      root.setAttribute('data-ts-step-block', String(cursor.index));
      root.setAttribute('data-ts-step-line', String(cursor.line));
    }
    return hit;
  } catch (error) {
    resetHangAdjustments(root);
    throw error;
  } finally {
    restorePunctFromConfig();
  }
}
