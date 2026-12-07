/**
 * Council Workspace — fold payload builder (v4.4 §7).
 *
 * MIRRORS the shipped fold-header builder `formatFoldOutput`
 * (src/headless.js `formatFoldOutput`, exported from src/headless.js and
 * re-exported from src/index.js) — byte-for-byte the same **7-line** head:
 * marker, Model, Session, Client, CWD, Mode, `---`. ⚠️ v4.4.1 DOC-5: this said
 * "8-line" for two releases. Line 8 (the terminal line — `VERDICT:` on a review
 * run, `ANSWER:` on a task one since v4.9 W8) is council's OWN addition and
 * has no counterpart in formatFoldOutput, whose 8th element is the summary
 * body. Only the first 7 lines are the shared contract; anyone changing the
 * shared format must sync those and leave the terminal line alone.
 * src/headless.js is the SOURCE OF TRUTH; keep the head in sync with it.
 * (Line numbers deliberately omitted — the previous `:775-789`/`:797` citation
 * had drifted by ~500 lines.) The duplication is deliberate:
 * requiring headless.js transitively pulls opencode-client / progress /
 * conversation-mirror at require time (src/headless.js:8-17), which
 * src/workspace/ must stay free of.
 * ⚠️ DE-ROT (F58): the header used to claim it "reuses the v4.0 marker/nonce
 * contract exactly" while silently dropping formatFoldOutput's nonce-required
 * throw (src/headless.js :: formatFoldOutput). The guard is restored in
 * buildFoldText below.
 * No model call — the chair result already exists on disk, so a workspace fold
 * is a local read+format.
 * The chair body is UNTRUSTED model text: it passes through stripFoldMarkers
 * before embedding, so chair prose containing a marker can never truncate or
 * spoof the fold (the exact hazard the nonce closure exists for).
 * Degradation mirrors the engine's ladder: no chair → `<terminal>: none` + tally
 * summary; pre-tally → stage/status summary. Never blocked, always labeled.
 */
'use strict';

const { buildFoldMarker, stripFoldMarkers } = require('../utils/fold-marker');
const { formatCost } = require('../utils/pricing');
// run.json, verdict.json and the chair output are files in the run dir: control and bidi characters
// out of every string interpolated below (council/run-text.js), so none can add or rewrite a line.
const { runText, runTextBlock } = require('../council/run-text');
const { uncheckedTierSuffix } = require('../council/unchecked'); // #307
// Sanitize FIRST, then strip markers until none is left: a removed character cannot rejoin a marker,
// and one strip cannot join the halves of another (review N4).
const stripAll = (x) => { let prev; let cur = x; do { prev = cur; cur = stripFoldMarkers(cur); } while (cur !== prev); return cur; };
const t = (v) => {
  const clean = runText(String(v));
  const stripped = stripAll(clean);
  // A removed marker leaves its surrounding spaces doubled: close them up (only then, so an ordinary
  // value is unchanged byte for byte).
  return stripped === clean ? clean : stripped.replace(/ {2,}/g, ' ').trim();
};

function ok(doc) { return doc && !doc.parseError ? doc : null; }

function tierLine(tierCounts) {
  const t = tierCounts || {};
  const n = (k) => (typeof t[k] === 'number' ? t[k] : 0);
  return `Tiers: Confirmed ${n('Confirmed')} · Disputed ${n('Disputed')} · Contested ${n('Contested')} · Singleton ${n('Singleton')}${uncheckedTierSuffix(t)}`;
}

function stageSummary(run) {
  const stages = Array.isArray(run.stages) ? run.stages : [];
  return stages.length ? stages.map((s) => `${t(s.name)}: ${t(s.status)}`).join(' · ') : 'no stages recorded';
}

/**
 * @param {object} o {nonce, project, run, tally?, verdict?, chairText?}
 * @returns {string} the fold block (marker first line; no trailing newline)
 */
function buildFoldText(o) {
  // ⚠️ DE-ROT (F58): mirror formatFoldOutput's v4.0 §9 guard
  // (src/headless.js :: formatFoldOutput). Without it a missing nonce emits
  // `[SIDECAR_FOLD:]`, which the hex-only marker regex
  // (src/utils/fold-marker.js :: extractNonceFromText) never parses — a
  // silently unfoldable block.
  if (!o || !o.nonce) { throw new TypeError('buildFoldText requires a per-run nonce (v4.0 §9)'); }
  const run = o.run || {};
  const verdict = ok(o.verdict);
  const tally = ok(o.tally);
  // Review follow-up #2: verdict.json is NOT re-validated here (the
  // amicus_verdict MCP path types overallVerdict as a bare z.string().nullable()
  // — mcp-tools.js :: amicus_verdict), so a multi-line or marker-bearing value
  // must never reach the head verbatim: an embedded '\n' would shift every line below
  // the terminal line (a raw string containing '\n' becomes several elements once the
  // head array is '\n'-joined), and an embedded marker could spoof the fold.
  // Safe on the shipped engine path (`run-chair.js :: runChair` parses the chair's
  // terminal line with `parse-stage2.js :: parseChairTerminal`, which returns a
  // canonical phrase of the run's OWN scale — CHAIR_VERDICTS on a review run,
  // CHAIR_ANSWERS on a task one) — this is defense-in-depth, not a fix for a real
  // producer.
  // ⚠️ DE-ROT (v4.9 W8): this said "parseChairVerdict returns a canonical
  // CHAIR_VERDICTS phrase", true only until W7 added the second scale — after
  // which it named the wrong parser for every task run.
  const overall = verdict && verdict.overallVerdict
    ? t(String(verdict.overallVerdict)).replace(/[\r\n]+/g, ' ').trim()
    : null;
  // v4.9 W8: the terminal line names the SCALE its phrase belongs to. The two
  // scales are disjoint by pinned construction (tests/council/chair-scale-drift.test.js),
  // so labelling a CHAIR_ANSWERS phrase `VERDICT:` asserts a scale it is not on.
  // `intent` is emit-when-'task' (verdict.js :: buildVerdict, the W5 ruling), so
  // absence — and an explicit 'review' — keep the review fold byte-identical.
  // ⚠️ v4.9 fix round 2 (council B2): `run.intent` is the SECOND carrier, and it
  // is what covers the DEGRADED fold — the one a user reaches for precisely when
  // a task run went wrong. With no verdict.json (or a parse-failed one) there is
  // no verdict.intent, and the fold headed `VERDICT: none` on a run that was
  // never on that scale. `o.run` is the parsed run.json, which checkpoints
  // `intent: 'task'` at start (src/council/run.js :: runCouncil):
  // electron/ipc-workspace.js passes `run: detail.run` and run-detail.js ::
  // getRunDetail reads it straight from `<runDir>/run.json`.
  // PR #200 round-5 B3: parens on the whole disjunction — behaviour-identical.
  const terminalLabel = ((verdict && verdict.intent === 'task') || run.intent === 'task') ? 'ANSWER' : 'VERDICT';
  const tierCounts = (verdict && verdict.tierCounts) || (tally && tally.tierCounts) || null;
  const cost = run.usage && run.usage.cost ? run.usage.cost : null;

  const head = [
    buildFoldMarker(o.nonce),
    `Model: ${t(run.chair || 'unknown')}`,
    `Session: ${t(run.runId || 'unknown')}`,
    'Client: council-workspace',
    `CWD: ${o.project}`,
    'Mode: council',
    '---',
    `${terminalLabel}: ${overall || 'none'}`,
  ];
  if (tierCounts) {
    head.push(tierLine(tierCounts));
  } else {
    head.push(`Run: ${t(run.status || 'unknown')} — ${stageSummary(run)}`);
  }
  // ⚠️ v4.4.1 DOC-5: this used to append ` (${cost.source})` for EVERY source,
  // on top of a glyph formatCost had already spent on the same fact —
  // `~$0.0100 (estimated)`, `? (unknown)`. formatCost (src/utils/pricing.js)
  // prefixes `~` for both 'estimated' and 'mixed', and returns a bare `?` when
  // the source is 'unknown'. So for 'estimated' and 'unknown' the word was pure
  // repetition and is gone.
  //
  // Two sources still spell themselves out, because the glyph vocabulary cannot
  // express them:
  //   - `reported` — a plain `$0.4321` is also what an unrecognised/absent
  //     source renders as, so the absence of a glyph cannot mean "exact".
  //   - `mixed` — `~` encodes *inexact*, not *which kind of inexact*. Collapsing
  //     'mixed' into a bare `~$…` makes it indistinguishable from 'estimated',
  //     and the two are not the same claim: 'mixed' means some legs reported
  //     real usage and some were estimated, i.e. part of this number is
  //     measured. That is strictly more information than 'estimated', and this
  //     is the fold line of a release whose theme is cost truthfulness.
  // Each thing is still said exactly once — the `~` says "inexact", the word
  // says "which kind", and neither restates the other.
  const costSourceLabel = cost && (cost.source === 'reported' || cost.source === 'mixed')
    ? ` (${cost.source})`
    : '';
  head.push(`Cost: ${formatCost(cost)}${costSourceLabel}`);
  // #307: what the council was shown, only when the verdict carries a record (council/coverage.js :: coverageLine, the one rendering).
  const covLine = verdict && verdict.coverage ? require('../council/coverage').coverageLine(verdict.coverage) : null;
  if (covLine) { head.push(covLine); }

  // Review follow-up #1: strip FIRST, then test emptiness on the STRIPPED
  // result — not the raw one. A chair body consisting solely of a marker
  // line (plus whitespace) is non-empty raw but strips to '', and must fall
  // back to the tally-summary label rather than embedding a blank body.
  const stripped = o.chairText ? stripAll(runTextBlock(String(o.chairText))).trim() : '';
  const body = stripped
    || (tierCounts ? '(no chair output — tally summary above)' : '(pre-tally: stage summary above)');

  return `${head.join('\n')}\n${body}`;
}

module.exports = { buildFoldText };
