// src/utils/spend-ledger.js
'use strict';

/**
 * @module spend-ledger
 * Cross-run cost ledger (B24). One JSONL row per completed RUN, appended at
 * the same points the per-run `usage` block is already resolved and written
 * into that run's own `metadata.json` (src/utils/pricing.js usageFromResult):
 * `start` (src/sidecar/start.js, mode headless|interactive), a headless start
 * the MCP server runs in its own process (src/mcp-server.js) and
 * `continue`/`resume` (both through src/sidecar/reopen-spend.js), and each
 * attempt of a fanout leg (src/sidecar/fanout-leg-fallback.js, mode leg).
 * `amicus spend` (src/cli-handlers-spend.js) reads this file to build a
 * cross-run rollup; nothing else consumes it.
 *
 * Precedent: src/council/ledger.js (council-ledger.jsonl). Same tradeoffs:
 *   - plain fs.appendFileSync — a torn/lost row on a hard crash mid-write is
 *     an acceptable loss for a ledger (best-effort spend visibility, not a
 *     billing record of truth — the per-run metadata.json is that).
 *   - corrupt/partial lines are skipped on read, never thrown.
 * Departure from council/ledger.js: appendSpend() itself is wrapped so it
 * NEVER throws — a run's usage must never fail the run it's recording. Every
 * call site is expected to call this fire-and-forget with its own try/catch
 * as a second belt (defense in depth), but the ledger guarantees it too.
 */

const fs = require('fs');
const path = require('path');
const { getConfigDir } = require('./config');
const { logger } = require('./logger');

const SPEND_LEDGER_SCHEMA_VERSION = 1;
const SPEND_LEDGER_FILE = 'spend-ledger.jsonl';

/**
 * Append one row for a completed run. Best-effort: swallows any failure
 * (unwritable config dir, disk full, etc.) and logs at debug — never throws,
 * never rejects, never blocks/fails the run it's recording. A no-op when
 * `usage` is null (nothing priced to record, e.g. an errored run that never
 * reached resolveUsage).
 *
 * @param {object} opts
 * @param {string} opts.taskId
 * @param {string} [opts.waveId] present for a fanout leg
 * @param {string} opts.model resolved model id (or alias, if that's all the caller has)
 * @param {'headless'|'interactive'|'leg'} opts.mode
 * @param {{tokens:object, cost:{amount:number|null,currency:string,source:string},
 *   subtree?:object, subtreeUnknown?:boolean}|null} opts.usage `subtree` (what the
 *   run's subagents spent, NOT part of `cost`) is copied onto the row when present.
 *   `subtreeUnknown` (v4.4.1 CA-2) is copied when truthy — this leg's own cost
 *   resolved, but a child session it spawned could not be priced, so the row is a FLOOR
 * @param {string} [opts.op] 'leg' | 'start' | 'continue' | 'resume'
 * @param {string} [opts.status] terminal status
 * @param {string} [opts.councilRunId] council run id (additive attribution)
 * @param {string} [opts.councilName] council name (additive attribution)
 * @param {string} [opts.project] project directory (additive attribution)
 * @param {string} [opts.gateway] resolved gateway ('direct'|'openrouter'|'local', additive attribution)
 * @param {string} [opts.tag] user-chosen tag (v4.7 F8 D16, additive attribution) —
 *   nullable dim, same null-not-absent convention as councilRunId/project below;
 *   deliberately the OPPOSITE convention from createSessionMetadata's tag (D13,
 *   absent-not-null) — see the dim-list comment below.
 * @param {number} [opts.attempt] fallback attempt count (omitted if absent)
 * @param {string} [opts.substitutedFor] substituted model (omitted if absent)
 * @param {string} [opts.retryOfWaveId] wave id being retried (omitted if absent)
 * @param {string} [opts.finish] the leg's finish reason (omitted if absent) — #218 PR 3: 'length' on a row is the Mode 2 receipt
 * @param {string} [opts.variant] the effort level sent (omitted if absent) — #218 PR 4
 * @param {number} [opts.outputBudget] the output budget the leg's ENGINE HANDLE states it was spawned
 *   with (`server.outputBudget`, the value `headless.js :: readOutputBudgetSafe` reads first) — #309,
 *   BACKLOG B-CL-19. Written only when a positive integer; omitted otherwise, never null
 * @param {{dir?:string}} [ctx] test seam — dir overrides getConfigDir()
 */
function appendSpend({ taskId, waveId, model, mode, usage,
  op, status, councilRunId, councilName, project, gateway, tag,
  attempt, substitutedFor, retryOfWaveId, finish, variant, outputBudget }, ctx = {}) {
  if (!usage) { return; }
  try {
    const dir = ctx.dir || getConfigDir();
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const row = {
      schemaVersion: SPEND_LEDGER_SCHEMA_VERSION,
      ts: new Date().toISOString(),
      taskId: taskId || null,
      waveId: waveId || null,
      model: model || null,
      mode: mode || null,
      tokens: usage.tokens || null,
      cost: usage.cost || null,
      // v4.3 additive attribution (spec 7.1), extended v4.7 F8 D16 with `tag`.
      // Nullable dimensions (op/status/councilRunId/councilName/project/
      // gateway/tag) default to null (so a row is always groupable); linkage
      // fields are OMITTED unless present (they only exist on fallback/retry
      // rows).
      op: op || null,
      status: status || null,
      councilRunId: councilRunId || null,
      councilName: councilName || null,
      project: project || null,
      gateway: gateway || null,
      tag: tag || null,
    };
    if (attempt !== undefined) { row.attempt = attempt; }
    if (substitutedFor !== undefined) { row.substitutedFor = substitutedFor; }
    if (retryOfWaveId !== undefined) { row.retryOfWaveId = retryOfWaveId; }
    if (typeof finish === 'string') { row.finish = finish; }
    if (typeof variant === 'string') { row.variant = variant; } // #218 PR 4: emit-when-sent (named mutant "VARIANTNULLED")
    // #309 (B-CL-19): additive like `variant`, so no schema-version bump; a handle that states no
    // budget (null = unset, absent, or malformed) writes no key. Named mutant "LEDGERBUDGETUNGUARDED":
    // `if (outputBudget !== undefined)` (a null or a string reaches the row).
    if (Number.isInteger(outputBudget) && outputBudget > 0) { row.outputBudget = outputBudget; }
    // v4.4.1 CA-2: a leg whose OWN cost is known but which spawned a child
    // session the walk could not price writes a PRICED row — so `unpricedRows`
    // never catches it and `amicus spend` reads as a complete measurement while
    // `council run` says `costExact:false` about the same dollars. Omitted (not
    // `|| false`) so a pre-4.4.1 row and an ordinary row stay identical, matching
    // the linkage-field convention above.
    if (usage.subtreeUnknown) { row.subtreeUnknown = true; }
    // Additive like the fields above (no schema-version bump): `cost` stays the run's own session,
    // and the readers add this beside it (src/spend-query.js :: addCost).
    if (usage.subtree) { row.subtree = usage.subtree; }
    fs.appendFileSync(path.join(dir, SPEND_LEDGER_FILE), JSON.stringify(row) + '\n');
  } catch (e) {
    logger.debug('spend-ledger append failed (best-effort, run unaffected)', { taskId, error: e.message });
  }
}

/**
 * Read the ledger. Corrupt lines are skipped — and v4.4.1 A2 widens "corrupt"
 * from "does not parse" to "does not parse AS A ROW". A line that is valid JSON
 * but not a plain object (`"foo"`, `42`, `[1,2]`) used to survive `filter(Boolean)`
 * and be treated as a row by every consumer: `aggregateSpend` counted it in
 * `runs`, scored it into `unpricedRows`/`sourceMix.unknown` off its absent cost
 * block, and `--rows` echoed it into a published document that says rows are
 * objects. A scalar in a JSONL ledger of row objects is a corrupt line, so it is
 * now dropped like any other — one fewer way the totals can be inflated by damage.
 * @param {string} [dir] @returns {Array<object>} parsed rows; corrupt lines skipped
 */
function readSpendRows(dir) {
  const file = path.join(dir || getConfigDir(), SPEND_LEDGER_FILE);
  if (!fs.existsSync(file)) { return []; }
  return fs.readFileSync(file, 'utf-8').split('\n').map(l => l.trim()).filter(Boolean)
    .map(l => { try { return JSON.parse(l); } catch { return null; } })
    .filter(r => r !== null && typeof r === 'object' && !Array.isArray(r));
}

module.exports = { appendSpend, readSpendRows, SPEND_LEDGER_FILE, SPEND_LEDGER_SCHEMA_VERSION };
