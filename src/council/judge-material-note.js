'use strict';

/**
 * @module council/judge-material-note
 * Owner ruling 2026-12-06: the `judge-material-cut` info note. A review judge's bundle carries
 * at most `JUDGE_MATERIAL_CAP_CHARS` characters of the briefing (briefing-fence.js ::
 * judgeMaterial); when the briefing was longer, the run says so once. `kind: 'info'`: the
 * judges still judged, so nothing was lost and the exit code does not move. The numbers come
 * from the same `judgeMaterial` decision the bundle was built from, so the note and the bundle
 * cannot disagree. The coverage record carries the same two numbers (coverage.js).
 */
const { JUDGE_MATERIAL_CAP_CHARS } = require('./briefing-fence');

/**
 * @param {{shown: number, total: number}} m the decision from `judgeMaterial(briefing)` (cut)
 * @returns {object} a degrade input for `ctx.degrade.note`
 */
function judgeMaterialCutNote({ shown, total }) {
  return { kind: 'info', channel: 'judge-material-cut',
    what: 'review judges were shown part of the material',
    why: `the briefing is ${total} characters and the judge bundle carries at most ${JUDGE_MATERIAL_CAP_CHARS}`,
    effect: `judges could check findings against the first ${shown} characters only; findings about the rest may be voted unverifiable`,
    remedy: 'send a smaller briefing, or split the review',
    data: { shown, total, cap: JUDGE_MATERIAL_CAP_CHARS } };
}

module.exports = { judgeMaterialCutNote };
