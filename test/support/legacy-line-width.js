/** 旧的等宽估算，用于保留对照用例。浏览器排版使用实际占宽。 */
import {
  collectPull51, collectPull52, collectPush51, collectPush52,
  comboCenterWrapsInwardPartner, comboPairKind, isComboPair, isHangable,
  firstSignificantChar, lastSignificantChar, isLayoutWhitespace,
  nextLineStartsForbidden, shouldWrapMovedLastHalf, wrapHalfEm,
} from '../../src/katsuji/modules/process/typeset-rules.js';
import { isCenterStop, isCenterFixed } from '../../src/katsuji/modules/text/punctuation-rules.js';

function isAdjustableCenter(ch) {
  return isCenterStop(ch) || isCenterFixed(ch);
}

export function comboDeductionEm(leftCh, rightCh) {
  if (!isComboPair(leftCh, rightCh)) return 0;
  return 0.5;
}

export function comboRunInternalDeductionEm(chars) {
  var em = 0;
  for (var i = 0; i < chars.length - 1; i++) {
    em += comboDeductionEm(chars[i], chars[i + 1]);
  }
  return em;
}

/** 未顶格、未包半角：一字 1em */
export function charGrossEm() {
  return 1;
}

export function runGrossEm(chars) {
  return chars.length * charGrossEm();
}

/** 连写是否已包挪串末字：朝内只包缝主字；朝外只包置中。 */
function comboAlreadyWrapsMovedLast(leftCh, rightCh) {
  if (comboPairKind(leftCh, rightCh) !== 'center') return false;
  if (comboCenterWrapsInwardPartner(leftCh, rightCh)) {
    return !isAdjustableCenter(rightCh);
  }
  return isAdjustableCenter(rightCh);
}

/**
 * 挪完之后的占宽。
 * pull：扣接缝（行尾+串首）和串内连写；末字收半角则 −0.5。
 * push：只扣接缝（串尾+原下行行头）；串内已在「合」里。新行尾收半角或前字已是半角盒则 +0.5。
 * 置中连写已包末字时，末字半角不重复扣。
 */
export function opticalMoveEm(movedChars, opts) {
  opts = opts || {};
  var chars = movedChars || [];
  var em = runGrossEm(chars);
  if (opts.deductInternalCombo) em -= comboRunInternalDeductionEm(chars);
  if (opts.junctionLeft && chars.length) em -= comboDeductionEm(opts.junctionLeft, chars[0]);
  if (opts.junctionRight && chars.length) {
    em -= comboDeductionEm(chars[chars.length - 1], opts.junctionRight);
  }
  if (opts.wrapLastHalf) {
    var skip =
      (opts.deductInternalCombo &&
        chars.length >= 2 &&
        comboAlreadyWrapsMovedLast(chars[chars.length - 2], chars[chars.length - 1])) ||
      (opts.junctionLeft &&
        chars.length === 1 &&
        comboAlreadyWrapsMovedLast(opts.junctionLeft, chars[0]));
    if (!skip) em -= opts.wrapLastEm != null ? opts.wrapLastEm : 0.5;
  }
  if (opts.wrapNewEndHalf) em += opts.wrapNewEndEm != null ? opts.wrapNewEndEm : 0.5;
  if (opts.prevAlreadyHalf) em += 0.5;
  return em;
}

export function charBeforeSuffix(thisLineChars, suffixChars) {
  var sig = [];
  for (var i = 0; i < thisLineChars.length; i++) {
    if (!isLayoutWhitespace(thisLineChars[i])) sig.push(thisLineChars[i]);
  }
  if (!suffixChars.length) return lastSignificantChar(sig);
  if (sig.length <= suffixChars.length) return null;
  return sig[sig.length - suffixChars.length - 1];
}

/**
 * @param {string[]} thisLineChars
 * @param {string[]} nextLineChars
 * @param {{ newEndAlreadyHalf?: boolean, hangRight?: string }} [opts] 推完后的新行尾若已是半角盒，合里不再加包盒；可挂仍加推出 0.5
 */
export function computeLineEndBases(thisLineChars, nextLineChars, opts) {
  opts = opts || {};
  var thisEnd = lastSignificantChar(thisLineChars);
  var nextStart = firstSignificantChar(nextLineChars);
  var alreadyHalf = !!opts.newEndAlreadyHalf;
  var hangRight = opts.hangRight || 'none';

  function wrapLastOpts(chars) {
    var wrap = shouldWrapMovedLastHalf(chars, hangRight);
    return {
      wrapLastHalf: wrap,
      wrapLastEm: wrap ? wrapHalfEm(chars[chars.length - 1], hangRight) : 0,
    };
  }

  function wrapNewEndOpts(newEndCh) {
    if (!newEndCh || !shouldWrapMovedLastHalf([newEndCh], hangRight)) {
      return { wrapNewEndHalf: false, wrapNewEndEm: 0 };
    }
    var full = wrapHalfEm(newEndCh, hangRight);
    if (alreadyHalf) {
      var extra = isHangable(newEndCh, hangRight) ? Math.max(0, full - 0.5) : 0;
      return { wrapNewEndHalf: extra > 0, wrapNewEndEm: extra };
    }
    return { wrapNewEndHalf: true, wrapNewEndEm: full };
  }

  if (nextLineStartsForbidden(nextLineChars)) {
    var pull51 = collectPull51(nextLineChars);
    var push51 = collectPush51(thisLineChars);
    var newEnd51 = charBeforeSuffix(thisLineChars, push51);
    return {
      branch: '5.1',
      pullChars: pull51,
      pushChars: push51,
      pullBaseEm: opticalMoveEm(
        pull51,
        Object.assign(
          { junctionLeft: thisEnd, deductInternalCombo: true },
          wrapLastOpts(pull51),
        ),
      ),
      pushBaseEm: opticalMoveEm(
        push51,
        Object.assign(
          { junctionRight: nextStart, deductInternalCombo: false },
          wrapNewEndOpts(newEnd51),
        ),
      ),
    };
  }

  var pull52 = collectPull52(nextLineChars);
  var push52 = collectPush52(thisLineChars);
  var newEnd52 = charBeforeSuffix(thisLineChars, push52);
  return {
    branch: '5.2',
    pullChars: pull52,
    pushChars: push52,
    pullBaseEm: opticalMoveEm(
      pull52,
      Object.assign(
        { junctionLeft: thisEnd, deductInternalCombo: true },
        wrapLastOpts(pull52),
      ),
    ),
    pushBaseEm: opticalMoveEm(
      push52,
      Object.assign(
        { junctionRight: nextStart, deductInternalCombo: false },
        wrapNewEndOpts(newEnd52),
      ),
    ),
  };
}
