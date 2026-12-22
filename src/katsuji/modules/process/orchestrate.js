/** 每段共用一个游标。整篇排版与单步排版只在调用 nextLine 的次数上有差别。 */
import { clearProgress, resetParagraph, runs, steps, typesetBlocks } from '../core/paragraph-state.js';
import { hangOptions } from '../core/config.js';
import { resetGapStyles, resetAllGapStyles, restoreMissingGaps, segment } from './preprocess/segmenter.js';
import { unwrapHalfPunctInBlock, unwrapNoneRuns } from '../core/punct-wrap.js';
import { unmergeJukugoInBlock } from '../core/jukugo.js';
import { glueTwoEmKeepPairs } from './preprocess/combo.js';
import { relaxBuiltinLineBreak } from './preprocess/line-break.js';
import { defaultRoot, getDocument } from '../env.js';
import { prioritizeVisible, yieldToBrowser } from './schedule.js';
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
      hint = processLine(block, line, state.hang, hint, state, true);
      if (!hint) break;
    }
  });
  state.choices = null;
  state.earlier = null;
}

function begin(root, options, progressive = false) {
  clearProgress(root);
  const relax = options.relaxBuiltinLineBreak !== false;
  if (relax) relaxBuiltinLineBreak(root);
  const blocks = typesetBlocks(root);
  if (!progressive) for (const block of blocks) resetParagraph(block);
  const policy = {
    relax,
    hang: hangOptions(options),
    strategy: options.lineBreakStrategy || 'auto',
    hyphenate: createHyphenator(options.hyphenate),
    hanFallback: options.hanFallback !== false,
  };
  return { blocks, policy, index: 0, line: 0, paragraph: null, hint: null };
}

function nextLine(cursor, limit = cursor.blocks.length, stepping = false) {
  const { blocks, policy } = cursor;
  while (cursor.index < limit) {
    const block = blocks[cursor.index];
    if (!cursor.paragraph) {
      applyPunctForElement(block);
      cursor.paragraph = prepareParagraph(block, policy, prepareLive);
    }
    const hit = processLine(block, cursor.line, cursor.paragraph.hang, cursor.hint, cursor.paragraph, !stepping);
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

/** Commit complete paragraphs, yielding between them so a frame never
 * shows a half-applied break or punctuation correction. */
export async function typeset(root, options = {}) {
  root = defaultRoot(root);
  if (!root || options.signal?.aborted) return false;
  const view = getDocument(root).defaultView;
  const cursor = begin(root, options, true);
  const run = new AbortController();
  const stop = () => run.abort();
  runs.set(root, run);
  options.signal?.addEventListener('abort', stop, { once: true });
  try {
    const { visible, rest } = prioritizeVisible(cursor.blocks, view);
    cursor.blocks = visible.concat(rest);
    let deadline = view.performance.now() + 8;
    while (!run.signal.aborted) {
      const firstScreen = cursor.index === visible.length;
      if (firstScreen) {
        options.onFirstScreen?.();
        if (run.signal.aborted) return false;
      }
      if (cursor.index === cursor.blocks.length) return true;
      if (firstScreen || view.performance.now() >= deadline) {
        await yieldToBrowser(view, run.signal, firstScreen);
        if (run.signal.aborted) return false;
        deadline = view.performance.now() + 8;
      }
      const block = cursor.blocks[cursor.index];
      if (!root.contains(block)) {
        cursor.index++;
        continue;
      }
      segment(block, [block]);
      const limit = cursor.index + 1;
      while (nextLine(cursor, limit)) { /* finish this paragraph */ }
      restorePunctFromConfig();
    }
    return false;
  } catch (error) {
    if (runs.get(root) === run) resetHangAdjustments(root);
    throw error;
  } finally {
    options.signal?.removeEventListener('abort', stop);
    if (runs.get(root) === run) runs.delete(root);
    restorePunctFromConfig();
  }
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
    const hit = nextLine(cursor, cursor.blocks.length, true);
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
