/**
 * @module council/run-lessons
 * What a finished run says about its seats that is worth a note for next time (issue 380).
 * Pure: read off rows the run already has. For the host only, never for a seat, judge, debate leg or chair.
 */
'use strict';

const { isBenchRole } = require('./verdict-seats-reviewed');
const { sanitizeSources } = require('../utils/sources-record');

// Stage 1's own waves, and with `r1` or `o1` their retries, as run-retry-group.js :: groupStage1Losses names them. A debate
// answer that was asked for again is `superseded` too, on `-d<N>` or `-rv`.
// Named mutant "DEBATESUPERSEDED": `/([ro]1)?$/`; reddens tests/council/run-lessons.test.js "a debate answer that was asked for again (r-d1) is not a second attempt at the review".
const STAGE1_WAVE = /-(?:s1|c1|l\d+)([ro]1)?$/;
const KINDS = ['seat-lost', 'seat-retried', 'answer-repaired', 'answer-unreadable', 'searches-refused', 'pages-not-opened'];

const objects = list => (Array.isArray(list) ? list : []).filter(x => x && typeof x === 'object' && !Array.isArray(x));
const isText = x => typeof x === 'string' && x !== '';
/** @returns {?boolean} whether the row's wave is a Stage 1 retry; null when it is no Stage 1 wave */
const isRetryWave = (row) => { const m = STAGE1_WAVE.exec(row.waveId); return m && Boolean(m[1]); };

/** The web fields of one seat, from its checked sources row. */
function webFactsOf({ searches, pages, cited }) {
  return {
    searches,
    pagesOpened: pages.filter(p => p.status === 'opened').length,
    cited: cited.length,
    // Named mutant "ELSEWHERECOUNTED": `c.seen !== 'opened'`; reddens tests/council/run-lessons.test.js "the web fields: searches, pages opened, addresses cited; elsewhere and failed are not "not opened"".
    citedNotOpened: cited.filter(c => c.seen === 'search' || c.seen === 'none').length,
  };
}

/**
 * One entry per bench seat, in bench order. Malformed input gives fewer entries or fields, never an exception.
 * `conformance` is the row's: the worst of the seat's list of findings and its judging (run.js :: runCouncil), so it does not say which.
 * Limit of `retried`: a `superseded` row names no seat, so a twin whose second attempt left no leg reads false.
 * @param {{runStats?: object[], sources?: Array<?object>, seats?: object[]}} input a tally record's rows, seat-sources.js's rows, seats.js's table
 * @returns {Array<{model: string, seat?: string, delivered: boolean, retried: boolean, conformance: string,
 *   searches?: {ok: number, failed: number, limited?: number}, pagesOpened?: number, cited?: number, citedNotOpened?: number}>}
 */
function seatFactsOf(input) {
  const { runStats, sources, seats } = input || {};
  const rows = objects(runStats);
  // Named mutant "BENCHONLYSEAT": `r.role === 'seat'` for `isBenchRole(r.role)`; reddens tests/council/run-lessons.test.js "a plain, a critic and a lens seat count; judge, debate, repair, chair and file-review rows do not".
  const bench = rows.filter(r => isBenchRole(r.role) && isText(r.model));
  const table = objects(seats);
  const placeOf = (r) => { const i = table.findIndex(s => (r.seat ? s.id === r.seat : s.alias === r.model)); return i < 0 ? table.length : i; };
  // As verdict-seats-reviewed.js :: seatsReviewedOf counts. Named mutant "PROMOTEDDELIVERED": drop the `promoted` half; reddens
  // tests/council/run-lessons.test.js "a seat that answered only in its reasoning channel delivered nothing".
  const delivered = r => r.status === 'complete' && r.promoted !== true;
  const nameOf = r => r.seat || r.model; // the name seat-sources.js :: seatSourcesOf gives the seat's row
  // Named mutant "WEBUNCHECKED": drop `.map(sanitizeSources)`; reddens tests/council/run-lessons.test.js "a malformed sources row costs only the web facts".
  const web = objects(sources).map(sanitizeSources).filter(Boolean);
  const webOf = (r) => {
    // Two twins that no leg could be bound to share one name. Named mutant "TWINSSHAREPAGES": `delivered(r)` alone; reddens
    // tests/council/run-lessons.test.js "twins no row can tell apart: no web facts for either, never the other one's".
    // Named mutant "DEADTWINSPAGES": drop `delivered(r) &&`; reddens the same file's "of two such twins, a dead one does not get the living one's pages".
    const alone = delivered(r) && bench.filter(b => delivered(b) && nameOf(b) === nameOf(r)).length === 1;
    return alone ? web.find(w => w.seat === nameOf(r)) : null;
  };
  const retried = (r) => {
    // Named mutant "RETRYWAVEIGNORED": drop this line; reddens tests/council/run-lessons.test.js "twins, the first one healed: only it was retried".
    if (isRetryWave(r)) { return true; }
    // Named mutant "TWINSBOTHRETRIED": drop the `bench` test; reddens tests/council/run-lessons.test.js "twins, the first one healed: only it was retried".
    return bench.filter(b => b.model === r.model).length === 1
      && rows.some(s => s.role === 'superseded' && s.model === r.model && isRetryWave(s) === false);
  };
  // Named mutant "ROWORDER": drop the sort; reddens tests/council/run-lessons.test.js "bench order first, then the order of the table; the model is the one that really ran".
  return [...bench].sort((a, b) => placeOf(a) - placeOf(b)).map((r) => {
    const own = webOf(r);
    return {
      model: isText(r.resolvedModel) ? r.resolvedModel : r.model, ...(isText(r.seat) && { seat: r.seat }),
      delivered: delivered(r), retried: retried(r), conformance: isText(r.conformance) ? r.conformance : 'none', ...(own && webFactsOf(own)),
    };
  });
}

/**
 * The facts worth a note, as sentences about the seat, in the order of KINDS.
 * @param {ReturnType<typeof seatFactsOf>} facts
 * @param {{intent?: string}} [run] 'task' says "answer" where a review run says "review"
 * @returns {Array<{model: string, seat?: string, kind: string, text: string}>}
 */
function lessonsOf(facts, { intent } = {}) {
  // Named mutant "TASKSAYSREVIEW": `'review'`; reddens tests/council/run-lessons.test.js "on a task run "review" reads "answer"".
  const work = intent === 'task' ? 'answer' : 'review';
  return facts.flatMap((f) => {
    const { ok, failed, limited } = f.searches || {};
    // Named mutants "ONLYSEARCHPLURAL" and "ONEADDRESSPLURAL": keep only the last arm here, or in 'pages-not-opened'; redden
    // tests/council/run-lessons.test.js "the only search refused" and "one of one".
    const refused = ok + failed === 1 ? 'its only web search was' : `${limited} of its ${ok + failed} web searches ${limited === 1 ? 'was' : 'were'}`;
    const texts = {
      'seat-lost': !f.delivered && `delivered no ${work}${f.retried ? ', even after a second attempt' : ''}`,
      'seat-retried': f.delivered && f.retried && `needed a second attempt to deliver its ${work}`,
      'answer-repaired': f.conformance === 'repaired' && 'one of its answers had to be repaired before it could be read',
      // Named mutant "LOSTUNREADABLE": drop `f.delivered &&`; reddens tests/council/run-lessons.test.js "not delivered, so not called unreadable".
      'answer-unreadable': f.delivered && f.conformance === 'unstructured' && 'one of its answers could not be read',
      'searches-refused': limited > 0 && `${refused} refused for too many requests`,
      'pages-not-opened': f.citedNotOpened > 0 && (f.cited === 1 ? 'cited 1 address and never opened it'
        : `cited ${f.cited} addresses and never opened ${f.citedNotOpened} of them`),
    };
    return KINDS.filter(kind => texts[kind]).map(kind => ({ model: f.model, ...(f.seat && { seat: f.seat }), kind, text: texts[kind] }));
  });
}

/** The usable entries of a `lessons` list read back from run.json, without other keys. */
function checkedLessons(list) {
  // Named mutant "ANYKIND": drop the KINDS test; reddens tests/council/run-lessons.test.js "checkedLessons keeps known kinds made of strings, without other keys; anything else goes".
  return objects(list).filter(l => KINDS.includes(l.kind) && isText(l.model) && isText(l.text) && (l.seat === undefined || isText(l.seat)))
    .map(({ model, seat, kind, text }) => ({ model, ...(seat && { seat }), kind, text }));
}

module.exports = { seatFactsOf, lessonsOf, checkedLessons };
