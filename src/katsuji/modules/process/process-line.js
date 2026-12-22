/** 一行：第 3 步 → 第 4 步 → 第 5 步（含 5′） */
import { buildBlockLayout, charItemRubyEl } from '../measure/line-width.js';
import { isHardLineEnd } from '../measure/paragraph-items.js';
import { mergeSplitJukugo } from '../core/jukugo.js';
import {
  keepGroupTogether, alignSoftLines, applyLineEndOnLine, snapshotLinePair, fillLineLeftover,
  mergeJukugoOnLine, restoreDisplacedHangs, hangRemainingLineEnd,
} from './line-end.js';
import { hangConfig } from '../core/config.js';
import { trySpaceOnEdgeStart } from './postprocess/space-on-edge.js';
import { glueTwoEmKeepPairs, applyComboSymbolsOnLine } from './preprocess/combo.js';
import { isBuiltInDecider, isHangable, lineStepPlan, resolveHangingPunctuation } from './typeset-rules.js';
import { punctHit } from './postprocess/edge-shared.js';
import { applyPunctForElement } from '../core/punct-config.js';
import { alignSidewaysRuby } from './paragraph/sideways.js';
import { tryEarlierBoundary } from './paragraph/recheck.js';

function collectGapsFromParts(parts) {
  var gaps = [];
  var seen = [];
  for (var i = 0; i < parts.length; i++) {
    var gs = parts[i].gaps || [];
    for (var g = 0; g < gs.length; g++) {
      if (seen.indexOf(gs[g]) >= 0) continue;
      seen.push(gs[g]);
      gaps.push(gs[g]);
    }
  }
  return gaps;
}

function lineHit(L, parts, charEl) {
  var usedPush = false;
  var branch = null;
  var em = null;
  for (var i = 0; i < parts.length; i++) {
    if (parts[i].usedPushFallback) usedPush = true;
    if (parts[i].branch) branch = parts[i].branch;
    if (parts[i].em) em = parts[i].em;
  }
  return {
    kind: 'line',
    lineIndex: L,
    gaps: collectGapsFromParts(parts),
    parts: parts,
    charEl: charEl,
    usedPushFallback: usedPush,
    branch: branch,
    em: em,
    noop: parts.length === 0,
  };
}

function frozenCountsForLine(hint, L) {
  if (!hint || !hint.headCharCounts || L < 0) return [];
  if (hint.headCharCounts.length >= L + 1) return hint.headCharCounts.slice(0, L + 1);
  return hint.headCharCounts.slice();
}

function liveLine(block, L, hangOpts, layoutHint, paragraph, incremental) {
  const hp = resolveHangingPunctuation(hangOpts.hangingPunctuation);
  var frozen = frozenCountsForLine(layoutHint, L);
  var metrics = layoutHint && layoutHint.metrics ? layoutHint.metrics : null;

  function relayout() {
    var next = buildBlockLayout(block, {
      frozenHeadCharCounts: frozen,
      // The current and following lines need three heads, including
      // the one just beyond them. Public stepping exposes the full list.
      headLimit: incremental ? L + 3 : Infinity,
      emPx: metrics && metrics.emPx,
      maxPx: metrics && metrics.maxPx,
      indentEm: metrics && metrics.indentEm,
      hangPadEm: metrics && metrics.hangPadEm,
      vertical: metrics && metrics.vertical,
      flow: metrics && metrics.flow,
    });
    if (next && !metrics) {
      metrics = {
        emPx: next.emPx,
        maxPx: next.maxPx,
        indentEm: next.indentEm,
        hangPadEm: next.hangPadEm,
        vertical: next.flow && next.flow.vertical,
        flow: next.flow,
      };
    }
    if (next && (!frozen || frozen.length < L + 1) && next.headCharCounts) {
      frozen = next.headCharCounts.slice(0, L + 1);
    }
    return next;
  }

  let layout = relayout();
  if (!layout || L < 0 || L >= layout.heads.length) return null;
  const parts = [];
  let preCombo = null;

  function start() {
    var s3 = trySpaceOnEdgeStart(layout, L, hp, paragraph);
    if (s3) {
      parts.push(s3);
      layout = relayout();
    }
  }

  function interior() {
    if (!layout || L >= layout.heads.length) return;
    if (glueTwoEmKeepPairs(block, null, layout.items)) layout = relayout() || layout;
    if (layout && L + 1 < layout.heads.length) preCombo = snapshotLinePair(layout, L);
    var comboPass = 0;
    while (comboPass++ < 8) {
      if (!layout || L >= layout.heads.length) break;
      var comboGaps = applyComboSymbolsOnLine(layout, L);
      if (!comboGaps.length) break;
      parts.push(punctHit('combo', L, comboGaps, { count: comboGaps.length }));
      layout = relayout() || layout;
    }
  }

  function end() {
    // Decide before shortening the former line end. A closing mark that
    // now falls inside the next line keeps its ordinary width and gap.
    if (layout && tryEarlierBoundary(layout, L, paragraph)) {
      layout = relayout() || layout;
      return;
    }
    while (layout && !isHardLineEnd(layout, L) && mergeSplitJukugo(layout, L, hangOpts, charItemRubyEl)) {
      preCombo = null;
      layout = relayout();
    }
    if (layout && !isHardLineEnd(layout, L)) {
      paragraph?.bind?.(layout.items);
      let options = hangOpts;
      const decide = hangOpts.strategyDecider;
      if (paragraph && decide && !isBuiltInDecider(decide)) {
        options = { ...hangOpts, strategyDecider(...args) {
          const choice = decide(...args);
          // Reflow may renumber lines. Keep a veto tied to the source position.
          if (choice === 'none') (paragraph.naturalHeads ??= new Set()).add(layout.headCharCounts[L]);
          return choice;
        } };
      }
      var s5 = applyLineEndOnLine(layout, L, options, preCombo, paragraph);
      if (s5) {
        parts.push(s5);
        layout = relayout();
        if (!s5.usedPushFallback && layout && L < layout.heads.length) {
          var more = applyComboSymbolsOnLine(layout, L);
          if (more.length) {
            parts.push(punctHit('combo', L, more, { count: more.length, afterPull: true }));
            layout = relayout() || layout;
          }
        }
      }
    }
  }

  // Moving a group or narrowing a reading can expose a different end
  // mark. Keep authored ends and the author's per-line veto intact.
  function recheckSoftEnd() {
    if (!layout || hp.hangRight === 'none' || isHardLineEnd(layout, L) ||
        paragraph?.naturalHeads?.has(layout.headCharCounts[L])) return;
    const charEl = hangRemainingLineEnd(layout, L, hp);
    if (!charEl) return;
    parts.push(punctHit('line-end', L, [], { charEl }));
    layout = relayout() || layout;
  }

  function merge() {
    if (layout && L < layout.heads.length && !isHardLineEnd(layout, L)) {
      const next = layout.headCharCounts[L + 1];
      var merged = mergeJukugoOnLine(layout, L, hangOpts, paragraph?.editor);
      if (merged) {
        if (block) void block.offsetHeight;
        layout = relayout() || layout;
        // A narrower merged ruby can pull the base back but leave its stop
        // at the next head. Reconsider that new boundary once, after merging.
        const first = layout.items[layout.heads[L + 1]];
        if (first && next !== layout.headCharCounts[L + 1] && isHangable(first.ch, hp.hangRight) &&
            !paragraph?.naturalHeads?.has(layout.headCharCounts[L])) {
          preCombo = null;
          end();
        }
        recheckSoftEnd();
        fillLineLeftover(layout, L, null);
      }
    }
  }

  return {
    count: layout.heads.length, hard: !!layout.lineEndsBeforeBr?.[L], parts,
    start, interior, end, merge,
    finish() {
      if (restoreDisplacedHangs(block, frozen, L, paragraph)) layout = relayout() || layout;
      const pushed = layout && keepGroupTogether(layout, L, hangOpts, paragraph);
      if (pushed) {
        parts.push(pushed);
        layout = relayout();
        recheckSoftEnd();
      }
      // A subsequent opening bracket or combo can still reflow into this line.
      // Settle all physical edges using fresh, unfrozen boundaries at paragraph end.
      if (layout && L + 1 >= layout.heads.length) {
        alignSidewaysRuby(block, paragraph);
        alignSoftLines(block, paragraph?.naturalHeads, paragraph?.editor);
      }
      return { headCharCounts: layout?.headCharCounts, metrics };
    },
  };
}

export function processLine(block, L, hangOpts = hangConfig, layoutHint, paragraph, incremental = false) {
  applyPunctForElement(block);
  const line = paragraph?.lineAt
    ? paragraph.lineAt(L)
    : liveLine(block, L, hangOpts || hangConfig, layoutHint, paragraph, incremental);
  if (!line) return null;
  const steps = lineStepPlan(L, line.count, { lineEndsBeforeBr: line.hard });
  if (steps.step3) line.start();
  if (steps.step4) line.interior();
  if (steps.step5) {
    line.end();
    line.merge();
  }
  const hint = line.finish();
  const charEl = line.parts.findLast(part => part.charEl)?.charEl || null;
  return Object.assign(lineHit(L, line.parts, charEl), hint);
}
