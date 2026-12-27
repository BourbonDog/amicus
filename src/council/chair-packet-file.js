/**
 * @module council/chair-packet-file
 * Builds the chair packet from a run's records and writes `chair-packet.md`.
 * Moved whole out of ./run-assemble, which re-exports it, when the judges' notes needed the room (issue 378).
 */
'use strict';

const { writeRunFile } = require('../utils/run-file-write'); // refuses a link at the file (council/run-dir-guard.js checked the dir)
const path = require('path');

/**
 * Build the chair packet and persist it as `chair-packet.md`: the
 * packet briefings-chair.js composes, then the debate addendum when a debate ran.
 * @param {{runDir: string, reviews: Array, claudeReview: object|null,
 *   tallyInput: object, record: object, debateOutcomes: Array|null, date: string,
 *   judgeResults?: Array, labels?: {labelMap: object, seatMap: object}, sources?: Array<?object>}} args
 *   `tallyInput`/`record` are the DEBATED ones when --debate ran, the
 *   provisional pair otherwise (run.js keeps that sequencing).
 *   `judgeResults` (run-stage2.js) and `labels` (anonymize.js :: assignLabels) carry the
 *   judges' notes; without `judgeResults` the packet has no notes section. `sources`: seat-sources.js :: seatSourcesOf's rows.
 * @returns {string} the packet text (run.js hands it straight to runChair)
 */
function buildChairPacketFile({ runDir, reviews, claudeReview, tallyInput, record, debateOutcomes, date, judgeResults, labels, sources }) {
  const { buildChairPacket } = require('./briefings-stage2');
  const { buildDebateAddendum } = require('./briefings-debate');
  const packet = buildChairPacket({
    // §4.4: the chair sees Claude's de-anonymized review like any other; it casts
    // no rankings/adjudications, so it appears ONLY as one more review block.
    // The projection is DELIBERATE — it drops findings/conformance/role/leg;
    // `cut` (r2 B1) is the one leg fact forwarded, emit-when-cut. v4.8
    // SI-25 adds `seat`, ⚠️ EMIT-WHEN-DIFFERENT like run-assemble.js :: buildTallyInput's rankings/adjudications:
    // `r.model` is the leg's `modelInput || model`, which falls back to the RESOLVED
    // id, so an unconditional forward breaks §4.2 byte identity on a NO-TWIN bench.
    // Mutant: tests/council/chair-packet-seat-mutants.js :: HDRSEATFWD.
    // ⚠️ The Claude review keeps NO seat and renders `claude` via the fallback.
    // #218 PR 3 (council #232 r2 B1): a review the provider cut at the output
    // reservation is MARKED for the chair, emit-when-cut so an uncut bench's
    // packet stays byte-identical. Named mutant "CUTDROPPED".
    reviews: reviews.map(r => ({ model: r.model, text: r.text,
      ...(r.seat && r.seat.id !== r.seat.alias ? { seat: r.seat } : {}),
      ...(r.leg && r.leg.finish === 'length' ? { cut: true } : {}) }))
      .concat(claudeReview ? [{ model: 'claude', text: claudeReview.text }] : []),
    rankings: tallyInput.rankings,
    adjudications: tallyInput.adjudications,
    // Only a judge whose votes count has `notes`, so votes, rankings and notes come from the same judges; `seat` rides on
    // the rankings' own emit-when-different rule. Named mutant "NOTESSEATDROPPED": delete the `seat` spread; reddens tests/council/judge-notes.test.js
    // "two seats on one model: notes and letters carry the seat ids the rankings use".
    judgeNotes: (judgeResults || []).map(j => ({ judge: j.judge, text: j.notes, askedAgain: j.askedAgain,
      ...(j.seat && j.seat.id !== j.seat.alias ? { seat: j.seat.id } : {}) })),
    // Named mutant "NOTESDEBATEUNSAID": `debated: false`; reddens tests/council/judge-notes.test.js
    // "a debated run says the notes came first; a run without a debate does not".
    labels, debated: Boolean(debateOutcomes), sources,
    // v4.8 PR5a T7: `record` is the TALLIED record, so its findings already carry
    // tally.js's R8 stamp. Passing the array the packet already has access to costs one
    // line here and keeps every rendering decision in briefings-chair.js.
    findings: record.findings,
    tierCounts: record.tierCounts, date,
    // v4.9 W7: the chair's intent is READ OFF the tallied record's meta rather than
    // added to this signature — run.js already stamps meta.intent emit-when-'task'
    // (run.js :: runCouncil's mkInput), and both the provisional and the debated
    // record inherit it by spread. A record with no meta at all (hand-assembled
    // input, and every pre-W7 caller) composes the review packet.
    ...(record.meta && record.meta.intent === 'task' ? { intent: 'task' } : {}),
  }) + (debateOutcomes ? '\n\n' + buildDebateAddendum({ outcomes: debateOutcomes }) : '');
  writeRunFile(path.join(runDir, 'chair-packet.md'), packet, { mode: 0o600 });
  return packet;
}

module.exports = { buildChairPacketFile };
