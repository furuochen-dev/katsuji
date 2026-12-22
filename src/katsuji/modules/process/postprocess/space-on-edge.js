/** 第 3 步：行首 `前有空` 顶格。段首行也做；左挂两档只决定要不要再推盒。 */
import {
  firstSignificantCharIndexOnLine,
  gapElAdjacentBeforeChar,
  isHardLineEnd,
} from '../../measure/paragraph-items.js';
import {
  wrapCharAsLineStartOpen,
  charItemHalfPunctSpan,
  glueLineStartOpenToNext,
  protrudeHalfPunctStart,
} from '../../core/punct-wrap.js';
import { startAction } from '../typeset-rules.js';
import { punctHit } from './edge-shared.js';
import { clearGapEdge } from '../../core/flow.js';
import { insertSoftBreak } from '../paragraph/dom.js';

/** 行首是 `前有空`：去掉前空，0.5em 盒只露右边的墨。 */
export function trySpaceOnEdgeStart(layout, L, hp, paragraph) {
  var items = layout.items;
  var heads = layout.heads;
  var lineStart = heads[L];
  var nextLineStart = L + 1 < heads.length ? heads[L + 1] : items.length;
  var sig = firstSignificantCharIndexOnLine(items, lineStart, nextLineStart);
  if (sig < 0) return false;
  var action = startAction(items[sig].ch, L, layout.indentEm || 0, hp);
  if (!action) return false;
  if (!action.half) {
    var stopGap = gapElAdjacentBeforeChar(items, sig);
    if (!stopGap) return false;
    clearGapEdge(stopGap);
    stopGap.setAttribute('data-ts-line-start-open-gap', '1');
    return punctHit('space-start', L, [stopGap], { ch: items[sig].ch, charEl: null });
  }
  // An opening pair can be shortened together and then pushed to the
  // next line. Reuse its first box for the newly applicable head action.
  const existing = charItemHalfPunctSpan(items[sig]);
  if (existing && (!action.hang || !existing.hasAttribute('data-ts-line-start-open') ||
      existing.hasAttribute('data-ts-hang-start'))) return false;

  var openGap = gapElAdjacentBeforeChar(items, sig);
  if (openGap) {
    clearGapEdge(openGap);
    openGap.setAttribute('data-ts-line-start-open-gap', '1');
  }
  var charEl = existing || wrapCharAsLineStartOpen(items[sig]) || null;
  if (!charEl && !openGap) return false;
  var protrude = action.hang;
  var glued = charEl && (L >= 1 || protrude) && glueLineStartOpenToNext(charEl);
  // A cross-tag opener may have no sibling to bind. Its narrower box can
  // otherwise slide back onto the preceding line without the following text.
  let fixed = L === 0 || !!glued || items[sig].breakBefore || isHardLineEnd(layout, L - 1);
  const hasFollower = !isHardLineEnd(layout, L) ||
    firstSignificantCharIndexOnLine(items, sig + 1, nextLineStart) >= 0;
  if (charEl && hasFollower && !fixed && paragraph?.editor && !paragraph.naturalHeads?.has(layout.headCharCounts[L - 1])) {
    insertSoftBreak(paragraph.editor, { node: charEl, side: 'before' });
    fixed = true;
  }
  if (charEl && protrude && fixed) protrudeHalfPunctStart(charEl);
  return punctHit('space-start', L, openGap ? [openGap] : [], {
    ch: items[sig].ch,
    charEl: charEl,
  });
}
