'use strict';

/**
 * #339 follow-up (items 7, 9a): the refusals runCouncil makes before the seat-tools gate, so before any engine server
 * is acquired, before `settleJudgeTree` runs and before the copy is touched. Order: an unknown intent, then `agent` on
 * a review run. On a refusal the engine does not release a copy the caller made (even a default one): the caller that
 * built it releases it, as after every other early refusal.
 *
 * v4.9 W5.3: downstream `o.intent` is 'task' or ABSENT. ⚠️ PR #200 A3 (round-3 ruling): 'review' — the default
 * spelled out loud, which both transports already strip (cli-handlers-council-run.js, mcp-council-run.js) —
 * NORMALIZES to absent here rather than being refused, because runCouncil is a public door too and one input must
 * not mean two things at two doors. `delete`, never `= undefined` (a present-but-undefined key still changes JSON
 * output paths — the T10 lesson). Only a genuinely unknown value is BAD_ARGS. Pinned: tests/council/run-intent.test.js.
 * ⚠️ Round-4 C2 (that this normalization runs AFTER the run.json seed and so materializes intent:'review' on run.json)
 * is REFUTED BY MEASUREMENT, not by argument: the ordering is real — runCouncil calls this after
 * `runState.initCouncilRun` — but that seed literal (`run-state.js :: initCouncilRun`) has no `intent` key to copy,
 * and BOTH run.json writers of it (run.js's post-seat checkpoint and `cli-handlers-council-run.js`'s) are
 * `=== 'task'` spreads that 'review' cannot pass. Mutant SEEDCOPY (a `...(o.intent ? {intent:o.intent} : {})` added to
 * that seed) reddens exactly the pin, so no reordering is needed.
 *
 * #307 council r2 item 4: the engine refuses `agent` on a review run as both doors do (tree-text.js ::
 * agentOnReview), so a caller that reaches runCouncil directly cannot run every leg on the engine's agent.
 *
 * Named mutant "INTENTAFTERAGENT": swap the two checks below; reddens tests/council/run-intent.test.js "an unknown intent wins over an agent: the intent error is reported".
 * @param {{intent?: string, agent?: string}} o mutated only by deleting `o.intent` when it is 'review'
 * @returns {{code: 'BAD_ARGS', message: string, reason?: string}|null}
 */
function earlyRefusal(o) {
  if (o.intent === 'review') { delete o.intent; } else if (o.intent !== undefined && o.intent !== 'task') {
    // A string is quoted as typed; anything else is named by typeof alone, never coerced (a Symbol, or an object whose toString throws, would throw here).
    // Named mutant "INTENTCOERCED": restore the bare `'${o.intent}'` interpolation in place of `got`; reddens tests/council/run-intent.test.js "an intent that cannot be turned into text is a BAD_ARGS refusal, not a throw".
    const got = typeof o.intent === 'string' ? `'${o.intent}'` : o.intent === null ? 'null' : `a value of type ${typeof o.intent}`;
    return { code: 'BAD_ARGS', message: `Error: intent must be 'task' or 'review' (omitted means review); got ${got}` };
  }
  // Named mutant "ENGINEAGENTREVIEW": delete this line; reddens tests/council/run-tools.test.js "runCouncil refuses agent on a review run before anything launches".
  if (require('./tree-text').agentOnReview(o)) { return { code: 'BAD_ARGS', message: 'Error: agent is not available on a review run; review runs use the council agents (an agent is for a task run, intent \'task\')', reason: 'a review run does not take an agent' }; }
  return null;
}

module.exports = { earlyRefusal };
