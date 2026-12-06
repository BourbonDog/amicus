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

module.exports = { BRIEFING_FENCE_OPEN, BRIEFING_FENCE_CLOSE, fenceWith };
