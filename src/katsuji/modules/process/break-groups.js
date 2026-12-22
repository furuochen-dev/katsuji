/** 先保留 5.1 / 5.2 的候选范围，再把断点移到组边界。 */
import { charItemRubyEl } from '../measure/line-width.js';
import { resolveJukugoName, rubyHasJukugoAttr } from '../core/jukugo.js';
import { isSpaceOnEdgeStart, isTwoEmKeepPair } from '../text/punctuation-rules.js';
import {
  collectPull51,
  collectPull52,
  collectPush51,
  collectPush52,
  isCannotLineStart,
  isLayoutWhitespace,
  nextLineStartsForbidden,
} from './typeset-rules.js';

// Pairs, brackets and forbidden starts are the same constraints for a live
// browser line and for a proposed slice. Hard breaks are handled by the caller.
export function joinsGroup(left, right, pair = isTwoEmKeepPair(left, right)) {
  return isSpaceOnEdgeStart(left) || isCannotLineStart(right) || pair;
}

function adjacentChar(items, index, step) {
  for (var i = index + step; i >= 0 && i < items.length; i += step) {
    var item = items[i];
    if (item.type === 'br') break;
    if (item.type === 'char' && !isLayoutWhitespace(item.ch)) return i;
  }
  return -1;
}

function sameGroup(items, leftIndex, rightIndex, lineHeads, jukugoName) {
  if (leftIndex < 0 || rightIndex < 0) return false;
  var left = items[leftIndex];
  var right = items[rightIndex];
  var ruby = charItemRubyEl(left);
  if (ruby && ruby === charItemRubyEl(right)) {
    // 普通 ruby 可以有多个行片段。标记为熟语的一颗手写 ruby 随整组移动。
    return rubyHasJukugoAttr(ruby, jukugoName) || !lineHeads.has(rightIndex);
  }
  if (right.joinPrevious != null) return right.joinPrevious;
  return joinsGroup(left.ch, right.ch);
}

export function planLineEndCandidates(layout, thisIndices, nextIndices, hangOpts) {
  var items = layout.items;
  if (nextIndices.length) {
    var end = nextIndices[nextIndices.length - 1];
    for (var i = nextIndices[0]; i < end; i++) {
      if (items[i].type !== 'br') continue;
      nextIndices = nextIndices.filter(index => index < i);
      break;
    }
  }
  var thisChars = thisIndices.map(i => items[i].ch);
  var nextChars = nextIndices.map(i => items[i].ch);
  var forbidden = nextLineStartsForbidden(nextChars);
  var pullCount = (forbidden ? collectPull51(nextChars) : collectPull52(nextChars)).length;
  var pushCount = (forbidden ? collectPush51(thisChars) : collectPush52(thisChars)).length;
  var pull = nextIndices.slice(0, pullCount);
  var pushFrom = thisIndices.length - pushCount;
  var heads = new Set(layout.heads);
  var name = resolveJukugoName(hangOpts);

  if (pull.length) {
    var end = pull[pull.length - 1];
    var after = adjacentChar(items, end, 1);
    while (sameGroup(items, end, after, heads, name)) {
      pull.push(after);
      end = after;
      after = adjacentChar(items, end, 1);
    }
  }

  while (pushFrom > 0 && pushFrom < thisIndices.length &&
    sameGroup(items, thisIndices[pushFrom - 1], thisIndices[pushFrom], heads, name)) {
    pushFrom -= 1;
  }

  return {
    branch: forbidden ? '5.1' : '5.2',
    pull: pull,
    push: thisIndices.slice(pushFrom),
    stayEnd: pushFrom > 0 ? thisIndices[pushFrom - 1] : -1,
  };
}
