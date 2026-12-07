// src/council/briefing-fence.js
'use strict';

/**
 * @module council/briefing-fence
 * The one home for the outbound fence that wraps a run's briefing when it is
 * placed in front of a Stage-2 judge. Both judge bundles use it: the TASK bundle
 * (briefings-stage2-task.js :: buildTaskJudgeBundle, the standard the responses
 * are ranked against) and, since #307, the REVIEW bundle
 * (briefings-stage2.js :: buildJudgeBundle, the material the findings are about).
 * It sits below both so neither has to require the other at load time (the cycle
 * documented at the top of briefings-stage2-task.js).
 *
 * The fence is the house OUTBOUND dialect (src/prompt-builder.js ::
 * buildContextSection): the same `purpose="background_reference_only"`
 * attribute, an `IMPORTANT:` lead-in naming what the text is, and the fence
 * tags of the text itself defanged so it cannot close the fence early (see
 * src/utils/untrusted-fence.js :: defangOutboundFenceTags for why the boundary
 * is soft and the lead-in is the load-bearing part). Each mode writes its own
 * lead-in; the tags and the defanging are one text.
 */

const { defangOutboundFenceTags } = require('../utils/untrusted-fence');

const BRIEFING_FENCE_OPEN = '<council_briefing purpose="background_reference_only">';
const BRIEFING_FENCE_CLOSE = '</council_briefing>';

/**
 * Wrap `text` in the fence under the given lead-in. Call it only on a real
 * briefing: engine prose is not untrusted text and is never fenced.
 * @param {string} leadIn the mode's `IMPORTANT: …` lead-in (may span lines)
 * @param {string} text the run's composed briefing
 * @returns {string}
 */
function fenceWith(leadIn, text) {
  // Named mutant "MATERIALUNFENCED" is applied at the review call site
  // (briefings-stage2.js :: buildJudgeBundle); the defang below is pinned by
  // tests/council/briefings-stage2-task.test.js "BRIEFFENCEBREAKOUT".
  return `${BRIEFING_FENCE_OPEN}\n${leadIn}\n\n${defangOutboundFenceTags(text)}\n${BRIEFING_FENCE_CLOSE}`;
}

/**
 * Owner ruling 2026-12-06: the most of the material a REVIEW judge's bundle carries, in
 * characters (UTF-16 code units, what `String.prototype.length` counts). A briefing over it
 * is cut and the cut is said, in the bundle (the last line inside the fence), in a `Note:`
 * (`judge-material-cut`) and in the coverage record.
 */
const JUDGE_MATERIAL_CAP_CHARS = 300000;
/** How far back from the cap a line break is looked for before the cut falls exactly on the cap. */
const CUT_LOOKBACK_CHARS = 2000;

/**
 * The one decision about how much of the material a review judge is shown. Pure. The bundle
 * builder and both reporters (the degrade note, the coverage record) read it, so they cannot
 * disagree. `text` is the trimmed briefing, cut when it is longer than the cap: at the last
 * newline within `CUT_LOOKBACK_CHARS` before the cap, else exactly at the cap, never inside a
 * surrogate pair. `text` does NOT include the notice line; `cutNotice` renders it.
 * @param {*} briefing the run's briefing (anything but a string counts as none)
 * @returns {{text: string, shown: number, total: number, cut: boolean}}
 */
function judgeMaterial(briefing) {
  const full = typeof briefing === 'string' ? briefing.trim() : '';
  if (full.length <= JUDGE_MATERIAL_CAP_CHARS) { return { text: full, shown: full.length, total: full.length, cut: false }; }
  let end = JUDGE_MATERIAL_CAP_CHARS;
  const last = full.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) { end -= 1; }   // the cap fell between the halves of a surrogate pair
  const nl = full.lastIndexOf('\n', end - 1);
  if (nl >= end - CUT_LOOKBACK_CHARS) { end = nl; }
  const text = full.slice(0, end);
  return { text, shown: text.length, total: full.length, cut: true };
}

/** The last line inside the fence of a cut material, in plain integers. */
function cutNotice({ shown, total }) {
  return `[material cut to fit: ${shown} of ${total} characters shown; the rest was not shown to you]`;
}

module.exports = { BRIEFING_FENCE_OPEN, BRIEFING_FENCE_CLOSE, fenceWith, JUDGE_MATERIAL_CAP_CHARS, judgeMaterial, cutNotice };
