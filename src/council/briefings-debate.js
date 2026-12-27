// src/council/briefings-debate.js
'use strict';

/**
 * @module council/briefings-debate
 * Pure Stage-2.5 (debate) template builders for the headless council engine
 * (spec §5.3). Adapted from skills/second-opinion/SEAT-BRIEFS.md § Rebuttal-round
 * templates, hardened from the line-based contract to the v4.0 Stage-2
 * trailing-JSON style (prose first, one fenced ```json block last, nothing
 * after it). Every brief opens with the no-tools preamble (the tree preamble when `tree` is true) and the date stamp
 * (spec §4.3). No IO, no model calls.
 *
 * v4.9 W7 (ruling V2) — the TASK twins live IN THIS FILE rather than in a
 * sibling module the way W6's Stage-1 twins do: the fork is one PARAGRAPH per
 * builder, the file is well under the 300-line gate, and a sibling would have
 * to re-import every renderer below. Each builder takes `intent` on its args
 * object; `'task'` composes the task frame and ANYTHING ELSE — absent included
 * — composes the review frame byte-identically, fail-closed exactly like
 * briefings.js's Stage-1 dispatchers. run-debate.js :: runDefenseSolo and
 * run-debate-revote.js :: runRevoteWave are the only two callers; both thread
 * `ctx.o.intent` straight through.
 *
 * V11 (one vocabulary) as extended here: ONLY the frame paragraph forks. The
 * no-tools preamble, the date line, both trailing-JSON contracts, both
 * finding-block renderers (`- <id> [<severity>]`, the anonymized peer split,
 * the **AMENDED** mark), the shared `repair()` and buildDebateAddendum are one
 * spelling across both intents — which is also why parse-stage2.js ::
 * parseDebateDefense / parseRevote are frame-neutral and W7 does not touch them.
 */

const { dateLine } = require('./briefings-stage2');
const { DEBATE_TREE_PREAMBLE } = require('./briefings-judge-tree'); // a leaf: no requires
const { UNVERIFIABLE, uncheckedIndexSuffix, JUDGE_UNVERIFIABLE_RULE } = require('./unchecked');

const DEBATE_NO_TOOLS_PREAMBLE =
  'Do NOT use any tools or read any files; everything is in this message; ' +
  'begin immediately with the JSON block.';

/** Defense trailing-JSON contract (spec §5.3a). */
const DEFENSE_CONTRACT = [
  'End your response with a fenced ```json block, with no text after it:',
  '',
  '```json',
  '{',
  '  "responses": [',
  '    { "id": "A1", "action": "defend", "argument": "<strongest evidence-based defense, one paragraph max>" },',
  '    { "id": "A3", "action": "amend", "claim": "<full corrected replacement claim>", "argument": "<why, one sentence>" },',
  '    { "id": "B2", "action": "withdraw" }',
  '  ]',
  '}',
  '```',
  '',
  'Every listed finding id must appear exactly once. `defend` requires `argument`; ' +
  '`amend` requires `claim`; `withdraw` requires neither.',
].join('\n');

/** Re-vote trailing-JSON contract (spec §5.3b). */
const REVOTE_CONTRACT = [
  'End your response with a fenced ```json block, with no text after it:',
  '',
  '```json',
  '{',
  '  "revotes": [',
  '    { "id": "A1", "verdict": "agree", "reason": "<one line>" },',
  '    { "id": "A3", "verdict": "dispute", "reason": "<one line>" }',
  '  ]',
  '}',
  '```',
  '',
  '`verdict` is one of agree | dispute | neutral | unverifiable.',
  // Named mutant "REVOTERULEDROPPED": omit this line; reddens tests/council/briefings-debate.test.js "the re-vote contract defines unverifiable".
  JUDGE_UNVERIFIABLE_RULE,
  'Every listed finding id must appear exactly once.',
].join('\n');

/** Count the anonymized peer verdicts carried on a finding. */
function verdictCounts(list) {
  const c = { dispute: 0, agree: 0, neutral: 0, [UNVERIFIABLE]: 0 };
  for (const v of list || []) { if (c[v] !== undefined) { c[v] += 1; } }
  return c;
}

function findingBlockDefense(f) {
  const c = verdictCounts(f.peerVerdicts);
  const reasons = (f.disputeReasons || []).filter(Boolean);
  const loc = f.location ? ` @ ${f.location}` : '';
  // Stage-2's adjudication JSON has no `reason` field, so written reasons are usually
  // absent. Report the REAL anonymized peer split instead of inventing a reason string.
  const why = reasons.length
    ? `  Peers disputed it for:\n${reasons.map(r => `    - ${r}`).join('\n')}`
    : '  No written dispute reasons were captured.';
  return `- ${f.id} [${f.severity}]${loc}: ${f.claim}${uncheckedIndexSuffix(f)}\n`
    + `  Peer verdicts (anonymized): ${c.dispute} dispute, ${c.agree} agree, ${c.neutral} neutral${c.unverifiable ? `, ${c.unverifiable} unverifiable` : ''}.\n`
    + why;
}

function findingBlockRevote(f) {
  const mark = f.amended ? ' **AMENDED**' : '';
  return `- ${f.id} [${f.severity}]${mark}: ${f.claim}\n  Raiser's response: ${f.argument}`;
}

/** Defense frame — REVIEW intent, verbatim from v4.0 (spec §5.3a). */
const DEFENSE_FRAME =
  'You reviewed an artifact and raised the findings below. Peer reviewers ' +
  '(anonymous) disputed them for the stated reasons. For EACH finding decide: ' +
  'DEFEND it with evidence, AMEND it with corrected replacement text, or WITHDRAW ' +
  'it. Withdraw anything you cannot defend with evidence — an unsupported repeat ' +
  'of the original claim is weaker than a withdrawal.';

/**
 * Defense frame — TASK intent (v4.9 W7, ruling V2). Mirrors the review frame's
 * structure: same three actions, same DEFENSE_CONTRACT, same block list. What
 * a raiser defends here is a load-bearing CLAIM under its OWN answer, not a
 * finding about someone else's artifact — the frame is the only thing that has
 * to know that.
 *
 * ⚠️ PR #200 C4: the closing sentence is the review frame's CALIBRATION
 * INCENTIVE, restored claim-worded. W7 wrote this frame fresh and dropped it,
 * which quietly made the task debate a worse instrument than the review one:
 * without it the cheapest move for a disputed raiser is to restate the claim,
 * and a debate that rewards stubbornness measures conviction rather than
 * evidence. Only 'anything' → 'any claim' changes; the rest is the review
 * wording verbatim, because the point it makes is mode-neutral.
 */
const TASK_DEFENSE_FRAME =
  'You produced an answer and declared the claims below as load-bearing. Peer ' +
  'analysts (anonymous) disputed them. For each claim: defend it with your ' +
  'strongest argument, amend it if the dispute exposed a real flaw, or withdraw it. ' +
  'Withdraw any claim you cannot defend with evidence — an unsupported repeat ' +
  'of the original claim is weaker than a withdrawal.';

/** Re-vote frame — REVIEW intent, verbatim from v4.0 (spec §5.3b). */
const REVOTE_FRAME =
  'You previously adjudicated findings on this artifact and disputed at least ' +
  'one of those below. The (anonymous) raiser has now responded. Re-adjudicate ' +
  'ONLY the findings listed, in light of each response. Changing your verdict ' +
  'when the defense is convincing is good judging, not weakness; so is holding ' +
  'your dispute when it isn\'t.';

/**
 * Re-vote frame — TASK intent (v4.9 W7, ruling V2); same REVOTE_CONTRACT verdicts.
 * ⚠️ PR #200 C4: closes on the review frame's judge-side calibration incentive,
 * reused VERBATIM — nothing in it speaks of findings-vs-claims, and a judge who
 * reads holding a dispute as strength is the same failure on either scale.
 */
const TASK_REVOTE_FRAME =
  'You previously adjudicated claims from this bench\'s answers and disputed at ' +
  'least one of those below. The raiser has now responded. Re-vote each claim: ' +
  'agree / dispute / neutral / unverifiable. Changing your verdict ' +
  'when the defense is convincing is good judging, not weakness; so is holding ' +
  'your dispute when it isn\'t.';

/** One defense solo per raiser (spec §5.3a). `intent`: 'task' | absent (review). `tree` is `true` only on a review run whose judges read the copy (a no-read launch passes false or omits it); a task run never has a copy. */
function buildDefenseBrief({ findings, date, intent, tree }) {
  const parts = [tree === true ? DEBATE_TREE_PREAMBLE : DEBATE_NO_TOOLS_PREAMBLE]; // #307 step 4 Task 8: `tree` = the judges read the copy (Named mutant "TREETRUTHY": `tree ?` for `tree === true ?`; reddens tests/council/briefings-debate.test.js "tree absent, false or not exactly true is today's output")
  if (date) { parts.push(dateLine(date)); }
  parts.push(
    intent === 'task' ? TASK_DEFENSE_FRAME : DEFENSE_FRAME,
    findings.map(findingBlockDefense).join('\n\n'),
    DEFENSE_CONTRACT,
  );
  return parts.join('\n\n');
}

/** One shared re-vote bundle, fanned out to disputing judges (spec §5.3b). `tree` is `true` only on a review run whose judges read the copy (a no-read launch passes false or omits it); a task run never has a copy. */
function buildRevoteBundle({ findings, date, intent, tree }) {
  const parts = [tree === true ? DEBATE_TREE_PREAMBLE : DEBATE_NO_TOOLS_PREAMBLE];
  if (date) { parts.push(dateLine(date)); }
  parts.push(
    intent === 'task' ? TASK_REVOTE_FRAME : REVOTE_FRAME,
    findings.map(findingBlockRevote).join('\n\n'),
    REVOTE_CONTRACT,
  );
  return parts.join('\n\n');
}

/**
 * ⚠️ LC-12: same omission as LC-6 one stage earlier — a repair solo is a FRESH
 * session and cannot see the response it is repairing unless we hand it over.
 * `prior` is embedded verbatim and uncapped; the absent case is stated rather
 * than papered over with an empty block, so a model with nothing to correct is
 * told to say so instead of left to invent a position.
 *
 * NO intent fork (v4.9 W7, ruling V2 — verified, not forked): a repair turn
 * carries the trailing-JSON CONTRACT and the prior text, never a frame, so
 * there is nothing here that speaks in findings-vs-claims. Both repair builders
 * therefore stay one spelling for both intents; pinned in
 * tests/council/briefings-debate.test.js ("frame-neutral in both intents").
 *
 * ⚠️ #257 R-X34 — this function has TWO arms, and a PROMOTED previous answer is
 * not one of them. R-X29 briefly added a third ("written in the reasoning
 * channel … answer afresh"); owner decision A′ then removed the case that
 * reached it. A leg that answered only in its reasoning channel never produced
 * an answer to repair AGAINST, so run-debate.js and run-debate-revote.js do not
 * call a repair builder for it at all — they RELAUNCH the seat with its original
 * briefing (the defence brief, or the shared re-vote bundle). Nothing may pass a
 * promoted `summary` here: it is deliberation, not an answer, and it is
 * unbounded (~165,000 characters in the motivating case).
 * @param {string} kind 'defense' | 're-vote'
 * @param {string} contract the trailing-JSON contract for that kind
 * @param {Array<{code:string,detail:string}>} errors
 * @param {string} [prior] the text that ACTUALLY failed validation
 */
function repair(kind, contract, errors, prior) {
  const lines = (errors || []).map(e => `- ${e.code}: ${e.detail}`).join('\n');
  const text = typeof prior === 'string' ? prior.trim() : '';
  const absent = `Your previous ${kind} response was empty — there is no prior text to correct. `
    + 'Do not invent a position to satisfy the schema: say so in your output.';
  const block = text
    ? [`--- YOUR PREVIOUS ${kind.toUpperCase()} (verbatim — this is the text to correct) ---`,
      text,
      `--- END OF YOUR PREVIOUS ${kind.toUpperCase()} ---`].join('\n')
    : absent;
  return [
    'Do NOT use any tools or read any files; everything is in this message; begin '
    + 'immediately with the JSON block.',
    block,
    `That ${kind} response's trailing JSON failed validation with these errors:`,
    lines,
    'Re-emit ONLY the corrected JSON block (the same position, fixed — do not change '
    + 'your votes), as a single fenced ```json block:',
    contract,
  ].join('\n\n');
}

function buildDefenseRepairPrompt({ errors, defense }) { return repair('defense', DEFENSE_CONTRACT, errors, defense); }
function buildRevoteRepairPrompt({ errors, revote }) { return repair('re-vote', REVOTE_CONTRACT, errors, revote); }

/**
 * Chair-packet "Debate round outcomes" section (spec §5.3c). De-anonymized —
 * built by run.js from debate.json + both tally records. `priorVerdicts` is the
 * finding's ACTUAL Stage-2 adjudication map from the provisional tally record and
 * `revotes` the map of judges who re-voted; `before` is derived here so no caller
 * can assume it. A re-vote recipient qualified by disputing SOME bundled finding,
 * so its prior verdict on THIS finding is often 'agree' or 'neutral'.
 * @param {{outcomes: Array<{id, originalClaim, action, amendedClaim,
 *   priorVerdicts: Object<string,string>, revotes: Object<string,string>,
 *   revoteReasons?: Object<string,string>}>}} args `revoteReasons`: what a judge gave for its re-vote, keyed as `revotes`
 */
// Named mutant "REASONRAW": print the reason without collapsing its whitespace; reddens tests/council/briefings-debate.test.js "a re-vote reason follows its vote on one line; a judge without one prints as before".
function buildDebateAddendum({ outcomes }) {
  const blocks = outcomes.map(o => {
    const head = `- ${o.id}: "${o.originalClaim}" → ${o.action}`;
    const amended = o.action === 'amended' && o.amendedClaim ? `\n  Amended claim: "${o.amendedClaim}"` : '';
    const prior = o.priorVerdicts || {};
    const revotes = o.revotes || {};
    const reasons = o.revoteReasons || {};
    const judges = Object.keys(revotes);
    const changes = judges.length
      ? '\n  Re-vote changes: ' + judges.map(
        j => `${j}: ${prior[j] || 'no prior verdict'} → ${revotes[j]}${reasons[j] ? ` ("${reasons[j].replace(/\s+/g, ' ').trim()}")` : ''}`).join('; ')
      : '\n  Re-vote changes: none';
    return head + amended + changes;
  }).join('\n');
  return ['--- Debate round outcomes ---', blocks].join('\n\n');
}

module.exports = {
  DEBATE_NO_TOOLS_PREAMBLE, DEFENSE_CONTRACT, REVOTE_CONTRACT,
  buildDefenseBrief, buildRevoteBundle,
  buildDefenseRepairPrompt, buildRevoteRepairPrompt, buildDebateAddendum,
};
