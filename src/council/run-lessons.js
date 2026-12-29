/**
 * @module council/run-lessons
 * What a finished run says about its seats that is worth a note for next time (issue 380).
 * Pure: read off rows the run already has. For the host only, never for a seat, judge, debate leg or chair.
 */
'use strict';

const { isBenchRole } = require('./verdict-seats-reviewed');
const { sanitizeSources } = require('../utils/sources-record');
const curated = require('../utils/curated-models');

// A retry of one of Stage 1's own waves, as run-retry-group.js :: groupStage1Losses names it: the wave's id and two more characters.
const RETRY_WAVE = /-(?:s1|c1|l\d+)[ro]1$/;
const FIRST_WAVE = /-(?:s1|c1|l\d+)$/;
const KINDS = ['seat-lost', 'seat-retried', 'answer-repaired', 'answer-unreadable', 'searches-refused', 'pages-not-opened'];

const objects = list => (Array.isArray(list) ? list : []).filter(x => x && typeof x === 'object' && !Array.isArray(x));
const isText = x => typeof x === 'string' && x !== '';
// One model can be reached directly and through OpenRouter. The first half is for two ids that are not on record.
// Named mutant "ROUTEISMODEL": `a === b` alone; reddens tests/council/run-lessons.test.js "one model reached by two routes is one model".
const sameModel = (a, b) => a === b || curated.sameModel(a, b);

/** The web fields of one seat, from its checked sources row. A seat that had no tool to open a page has none about pages. */
function webFactsOf({ searches, pages, cited }, pageTool) {
  return {
    searches,
    // All three or none, so that their sums in `council stats` cover the same seats.
    // Named mutant "NOPAGETOOL": `true` for `pageTool`; reddens tests/council/run-lessons.test.js "with web search and no page tool, nothing is said of pages".
    ...(pageTool && pageFactsOf(pages, cited)),
  };
}

function pageFactsOf(pages, cited) {
  return {
    pagesOpened: pages.filter(p => p.status === 'opened').length,
    cited: cited.length,
    // Named mutant "ELSEWHERECOUNTED": `c.seen !== 'opened'`; reddens tests/council/run-lessons.test.js "the web fields: searches, pages opened, addresses cited; elsewhere and failed are not "not opened"".
    citedNotOpened: cited.filter(c => c.seen === 'search' || c.seen === 'none').length,
  };
}

/**
 * One entry per bench seat, in bench order. Malformed input gives fewer entries or fields, never an exception.
 * `alias` is the name on the bench. `model` is the one that ran, or the name on the bench when that is not on record.
 * Limits of `retried`: false for a second attempt that left no leg and, for a name the bench repeats, when any seat of that name
 * has no leg of its own or the record does not settle whose first attempt failed.
 * @param {{runStats?: object[], sources?: Array<?object>, seats?: object[], pageTool?: boolean}} input a tally record's rows, seat-sources.js's
 *   rows, seats.js's table, and false when the seats had no tool to open a page
 * @returns {Array<{model: string, alias: string, seat?: string, delivered: boolean, retried: boolean, conformance: string,
 *   searches?: {ok: number, failed: number, limited?: number}, pagesOpened?: number, cited?: number, citedNotOpened?: number}>}
 */
function seatFactsOf(input) {
  const { runStats, sources, seats, pageTool = true } = input || {};
  const rows = objects(runStats);
  // Named mutant "BENCHONLYSEAT": `r.role === 'seat'` for `isBenchRole(r.role)`; reddens tests/council/run-lessons.test.js "a plain, a critic and a lens seat count; judge, debate, repair, chair and file-review rows do not".
  const bench = rows.filter(r => isBenchRole(r.role) && isText(r.model));
  const table = objects(seats);
  // A preset name can have spaces around it. Named mutant "PADDEDLAST": drop the first `.trim()`; reddens tests/council/run-lessons.test.js "a preset name with spaces around it keeps its place on the bench".
  const placeOf = (r) => { const i = table.findIndex(s => (r.seat ? s.id === r.seat : String(s.alias).trim() === r.model.trim())); return i < 0 ? table.length : i; };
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
  // A row without a leg names no model, but the seat's own failed first attempt may. Failed attempts name no seat, so only for a name that is
  // on the bench once. In tests/council/run-lessons.test.js, under "model: the one that ran, else ...":
  // Named mutant "LOSTUNNAMED": `[]` for `failed`; reddens "the second attempt left no leg".
  // Named mutant "TWINSNAMED": `true` for `once`; reddens "twins keep the bench name".
  // Named mutant "ROWSONLY": count in `bench` alone; reddens "twins, only one of them with a row".
  // Named mutant "TABLEONLY": count in `table` alone; reddens "twins, with no seat table".
  // Named mutant "PADDEDTWIN": drop both `.trim()`; reddens "twins, one written with spaces around it".
  // Named mutant "FIRSTFAILURENAMES": drop the `every` test; reddens "first attempts on two models".
  // Named mutant "DEBATENAMES": drop the FIRST_WAVE test; reddens "the failed attempt was in the debate".
  const modelOf = (r) => {
    if (isText(r.resolvedModel)) { return r.resolvedModel; }
    const once = [bench.map(b => b.model), table.map(s => s.alias)].every(names => names.filter(n => String(n).trim() === r.model.trim()).length <= 1);
    const failed = rows.filter(s => s.role === 'superseded' && s.model === r.model && FIRST_WAVE.test(s.waveId)).map(s => s.resolvedModel);
    return once && isText(failed[0]) && failed.every(m => sameModel(m, failed[0])) ? failed[0] : r.model;
  };
  // The row is from a second attempt, and this model's own first one failed. Failed first attempts name no seat, so there must be one
  // for every seat of that name the wave's retry served, all by this model. In tests/council/run-lessons.test.js:
  // Named mutant "ONEFAILUREFORALL": drop the length test; reddens "twins, one first attempt left no leg".
  // Named mutant "OTHERMODELFAILED": drop the `every` test; reddens "the first attempt was another model's".
  // Named mutant "DEBATESUPERSEDED": drop `s.waveId === first`; reddens "a debate answer that was asked for again (r-d1) is not a second attempt at the review".
  // Named mutant "ONEWAVEFORALL": drop the `first` test of `again`; reddens "twins, lenses: the second launch died before any leg".
  // Named mutant "NOLEGTWIN": test only the row itself for a wave id; reddens "twins, one first attempt left no leg, and so did the other seat's second".
  // Named mutant "ANYWAVEID": drop the wave id test; reddens "a wave id of ["r-s1r1"] is no retry".
  const isRetry = r => RETRY_WAVE.test(r.waveId);
  const retried = (r) => {
    if (bench.some(b => b.model === r.model && !isText(b.waveId)) || !isRetry(r)) { return false; }
    const first = r.waveId.slice(0, -2);
    const failed = rows.filter(s => s.role === 'superseded' && s.model === r.model && s.waveId === first);
    const again = bench.filter(b => b.model === r.model && isRetry(b) && b.waveId.slice(0, -2) === first);
    return failed.length >= again.length && failed.every(s => sameModel(s.resolvedModel, r.resolvedModel));
  };
  // The row's mark is the worst of the seat's findings and its ranking (run.js :: runCouncil), so with two models it may be the other one's.
  // Named mutant "JUDGEDBYANOTHER": `false`; reddens tests/council/run-lessons.test.js "conformance is none when another model wrote the seat's ranking, for that seat only".
  const mixed = r => rows.some(j => j.role === 'judge' && nameOf(j) === nameOf(r) && j.resolvedModel && r.resolvedModel && !sameModel(j.resolvedModel, r.resolvedModel));
  // Named mutant "ROWORDER": drop the sort; reddens tests/council/run-lessons.test.js "bench order first, then the order of the table; the model is the one that really ran".
  return [...bench].sort((a, b) => placeOf(a) - placeOf(b)).map((r) => {
    const own = webOf(r);
    return {
      model: modelOf(r), alias: r.model, ...(isText(r.seat) && { seat: r.seat }),
      delivered: delivered(r), retried: retried(r), conformance: isText(r.conformance) && !mixed(r) ? r.conformance : 'none', ...(own && webFactsOf(own, pageTool)),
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
      'answer-repaired': f.conformance === 'repaired' && 'had to be asked again for one of its answers',
      // Named mutant "LOSTUNREADABLE": drop `f.delivered &&`; reddens tests/council/run-lessons.test.js "not delivered, so not called unreadable".
      'answer-unreadable': f.delivered && f.conformance === 'unstructured' && 'did not give one of its answers in the required form',
      'searches-refused': limited > 0 && `${refused} refused for too many requests`,
      'pages-not-opened': f.citedNotOpened > 0 && (f.cited === 1 ? 'cited 1 address, with no record that it opened it'
        : `cited ${f.cited} addresses, ${f.citedNotOpened} of them with no record that it opened ${f.citedNotOpened === 1 ? 'it' : 'them'}`),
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
