'use strict';

/**
 * @module utils/degrade
 * The degrade/heal/info record: one shape, one vocabulary, shared by the
 * council runtime and `doctor`. Pure — no I/O, no council knowledge.
 *
 * WHY validation lives here and THROWS: it is what makes the announcement
 * contract real. A degrade that does not say what was lost, why, and what it
 * cost cannot be constructed. Callers never see the throw — run-degrade.js's
 * sink catches it and converts it into an `internal` degrade (spec §7).
 */

const DEGRADE_CHANNELS = Object.freeze(new Set([
  // council runtime channels
  'dead-leg', 'dead-wave', 'budget-refusal', 'shared-server-unavailable',
  'dropped-members', 'chair-skipped-cost-ceiling', 'chair-failed',
  'thin-cross-review', 'debate-degraded', 'inexact-under-ceiling',
  'stage1-retry',
  // #218 PR 3: a Stage-1 review the provider cut at the max_tokens reservation
  // (the leg's `finish` is 'length' and it still carried answer text). kind
  // 'info' only -- the review is in the packet, nothing was lost, the exit code
  // does not move; the chair just reads a review that ends where the
  // reservation ended. A cut with NO answer text is a dead leg (leg.error
  // starts `OUTPUT_LENGTH:`) and rides `dead-leg` like every other death.
  'output-truncated',
  // v4.9 task mode: a task run writes no reliability-ledger rows — announced as kind:'info'.
  'ledger-skipped',
  // Issue 378: a task chair wrote "RESIDUAL RISK: none" over claims that could not be verified
  // (council/residual-risk.js). kind 'info' only: the chair's text stands, the exit code does not move.
  // Named mutant "RISKCHANNELUNREG": remove it from this set; reddens tests/council/residual-risk.test.js "the note reaches verdict.json and the report's Notes, and the exit code does not move".
  'residual-risk-none',
  // v4.8: the seat<->leg join failed. THREE shapes, one channel: a launched seat whose wave
  // returned legs but none its own; a returned leg matching no roster slot; and (T5.5, `-rv` only)
  // a leg that DID match a slot but whose join key names no judge the wave launched.
  // Never a guess — silent mis-attribution is the failure seat identity exists to kill (§4.4).
  'seat-unbound',
  // #202: a Stage-2 JUDGE leg that came back dead — bound to its seat, so
  // neither `seat-unbound` nor an orphan, and until now it had no channel at all
  // and no case in the Stage-2 judge loop (run-stage2-judge.js). Deliberately its own channel rather than
  // `dead-leg`: that one is the Stage-1 BENCH roster's, feeds the retry pass and
  // the seat-loss surface, and a judge death reused on it would be counted as a
  // lost reviewer by consumers that only ever meant seats (verdict-seat-loss.js
  // already gates the Stage-2 notes out of `seat-unbound` for the same reason).
  'stage2-judge',
  // #257 (R-X32): a Stage-2 judge answered only in its reasoning channel. Its own
  // block is NEVER used — it is relaunched once with the original bundle — and the
  // note fires on EVERY path that relaunch can take: rescued by the relaunch itself
  // (attempt 1) or by the relaunch's one repair (attempt 2), or stood down (the
  // relaunch was promoted again, died, still did not parse after its one repair, or
  // never ran because the cost ceiling arrived first). Kind 'info' on all of them —
  // a stood-down judge is already counted by thin-cross-review, so this channel
  // never moves the exit code — and the `why` names which
  // (run-stage2-notes.js :: promotedJudgeNote).
  'judge-reasoning-only',
  // #242 / spec §5 (v4.9.8): render-time rows the report derives from runStats
  // (council/report-lost-rows.js) — never emitted by the sink, so neither can
  // flip `degraded` or the exit code. `unverified-repair`: a seat's findings
  // came from a repair of a response with no findings block
  // (runStats[].findingsUnverified); `repair-refused`: the repair broke its
  // count contract (runStats[].repairRefused). Registered here because the
  // degrade-contract drift pin reads every `channel:` literal in src/.
  'unverified-repair', 'repair-refused',
  // N-01 (owner decision 2026-12-03): the same render-time kind of row, for a leg whose runStats
  // row carries `lateError` (council/report-lost-rows.js :: lateErrorRowsOf). Never sunk.
  'late-error',
  // #309 round 2, owner ruling 2026-12-05: a Stage-1 seat whose review reached the packet but whose
  // findings never reached the tally — every findings repair failed, or was skipped for --max-cost
  // (council/findings-lost-note.js). SUNK, kind 'degrade': the run exits 2. Not a lost seat (its
  // review was read), so the seat-loss readers' allowlists (verdict-seat-loss.js, the Workspace's
  // live-dead-seats.js / workspace-seats.js, council-review.yml) never admit it. Named mutant
  // "LOSTCHANNELUNREG" (tests/council/findings-lost.test.js): remove it from this set.
  'findings-lost',
  // Owner ruling 2026-12-06 (#307): a REVIEW judge's bundle carries at most JUDGE_MATERIAL_CAP_CHARS of the
  // briefing; a longer one is cut and the run says so once (council/judge-material-note.js). kind 'info' only:
  // the judges still judged, so nothing is lost and the exit code does not move. Named mutant "CUTCHANNELUNREG"
  // (tests/council/judge-material.test.js): remove it from this set.
  'judge-material-cut',
  // #307 step 4, Task 6: judges were to read the run's copy, but the copy was gone when their launch came
  // (council/judge-tree.js :: judgeTreeLostNote). kind 'info' when the run took the default, 'degrade' (exit 2) when
  // --tree-judges was typed: the judges still judged, without read tools.
  'judge-tree-lost',
  // #307 council r2 fix round 1 (B-I2), #339 follow-up: a fallback substitute was not launched: it could not be routed,
  // or it is priced over the cap (council/fallback-skipped-note.js). kind 'info': the leg's own failure carries the
  // severity on its own channel (dead-leg, stage2-judge).
  'fallback-skipped',
  // Issue 377: seats' web searches were refused for too many requests (council/search-limited-note.js). kind 'info' only: the
  // seats still answered, so the exit code does not move. Named mutant "LIMITEDCHANNELUNREG": remove it from this set;
  // reddens tests/council/search-limited-note.test.js "the channel is registered, and the record is information".
  'web-search-limited',
  // Issue 377: what the run's page reader did, or that it never ran (council/page-reader-note.js). kind 'info' only.
  'page-reader', 'page-reader-not-loaded',
  'internal',
  // doctor channels
  'doctor-check-failed', 'doctor-fix',
]));

// 'info' (v4.9): an announcement that is neither a loss nor a recovery — the
// sink records and prints it but never flips `degraded` (run-degrade.js gates
// the flip on kind === 'degrade').
const KINDS = Object.freeze(new Set(['degrade', 'heal', 'info']));
const REQUIRED = ['what', 'why', 'effect'];

function makeDegrade(input = {}) {
  const kind = input.kind === undefined ? 'degrade' : input.kind;
  if (!KINDS.has(kind)) {
    throw new Error(`degrade: unknown kind '${kind}' (expected 'degrade', 'heal', or 'info')`);
  }
  if (!DEGRADE_CHANNELS.has(input.channel)) {
    throw new Error(`degrade: unknown channel '${input.channel}'`);
  }
  for (const f of REQUIRED) {
    if (typeof input[f] !== 'string' || !input[f].trim()) {
      throw new Error(`degrade: '${f}' is required and must be a non-blank string`);
    }
  }
  const record = {
    kind, channel: input.channel,
    what: input.what.trim(), why: input.why.trim(), effect: input.effect.trim(),
  };
  if (typeof input.remedy === 'string' && input.remedy.trim()) {
    record.remedy = input.remedy.trim();
  }
  if (input.data !== undefined) {
    if (typeof input.data !== 'object' || input.data === null || Array.isArray(input.data)) {
      throw new Error("degrade: 'data' must be a plain object when provided");
    }
    record.data = Object.freeze({ ...input.data });
  }
  return Object.freeze(record);
}

/**
 * The ONE voice for every channel. Kept here rather than at call sites so ten
 * channels cannot drift into ten dialects.
 * @param {object} record from makeDegrade
 * @returns {string} one line, newline-terminated
 */
function formatDegrade(record) {
  // Lead map: degrade → Notice, heal → Recovered, info → Note. Anything else
  // (a legacy JSON-parsed record with no kind) keeps the pre-info default, Notice.
  const lead = record.kind === 'heal' ? 'Recovered' : record.kind === 'info' ? 'Note' : 'Notice';
  const remedy = record.remedy ? ` Try: ${record.remedy}.` : '';
  // N-01 fix round 1: a `why` that already ends its sentence (a quoted refusal ending in . ? ! or the
  // cap's ellipsis) gets no second mark (named mutant "PUNCTDOUBLED", tests/council/late-error-notice.test.js).
  const why = /[.?!…]$/.test(String(record.why)) ? record.why : `${record.why}.`;
  return `${lead}: ${record.what} — ${why} ${record.effect}.${remedy}\n`;
}

module.exports = { makeDegrade, formatDegrade, DEGRADE_CHANNELS };
