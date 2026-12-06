// src/council/run-launch.js
'use strict';

/**
 * @module council/run-launch
 * Council-flavored, DI-injected launch wrappers over the fanout transport
 * (spec §5). Every council call — Stage-1 wave, critic/lens solos, Stage-2
 * judge wave, repair re-prompts, chair — goes through runFanout with:
 *   - `--agent Plan` default (fixes the skill-vs-engine 'build' default
 *     mismatch, fanout.js:184),
 *   - `--no-context` (council briefings are self-contained),
 *   - quiet mode (the engine owns stdout; wave docs are consumed in-process).
 * Solos are SINGLE-LEG WAVES: one launch primitive gives every call the same
 * leg contract, budget gate, signal abort, and usage accounting.
 */

const fs = require('fs');
const path = require('path');
// sanitizeName lives in ./seats (v4.8 PR1) so that module can stay
// require-free; re-exported below — run-stage2.js and workspace/artifact-guard.js
// import it from here.
const { sanitizeName, artifactName } = require('./seats');
const { isPromotedLeg } = require('./promoted');

/**
 * Did a launch exit because a SIGNAL killed it (130 = SIGINT, 143 = SIGTERM)
 * rather than because the work failed? Every stage loop short-circuits on this
 * instead of treating the wave as a normal failure.
 *
 * It lives HERE, with the module that produces those exit codes, because every
 * stage loop needs it — including run-stage2.js. Defining it in run-stages.js and
 * importing it back from its own child made the two mutually circular, which is
 * why runStage2 could not be re-exported from run-stages.js (v4.4.1 review F5).
 * @param {number} code
 * @returns {boolean}
 */
function isAbortExit(code) { return code === 130 || code === 143; }

/**
 * @param {{fanoutFn?: Function, remainingBudget?: () => number|null,
 *   reserveBudget?: (waveId: string, estimate: number) => boolean,
 *   onBudgetRefusal?: (info: {waveId, models, message}) => void}} [deps]
 *   fanoutFn: test seam; default = real runFanout.
 *   remainingBudget (v4.4): supplies the council's REMAINING `--max-cost`
 *   allowance (ceiling − known spend − outstanding reservations) at launch time,
 *   threaded into the fanout pre-flight estimate gate. Omitted (or returning
 *   null) leaves `maxCost` off the transport call entirely, exactly as before.
 *   reserveBudget (v4.4 cost-council finding 1): the ATOMIC claim. Reading the
 *   remaining allowance is not enough when two waves launch concurrently — both
 *   read the same unreduced number and both pass. The transport calls this once,
 *   synchronously, with the estimate it just computed; see run-budget.js.
 *   onBudgetRefusal: notified when the ceiling refuses a wave, so a seat that
 *   never launched can never vanish silently.
 *   sharedServer (v4.4.1 Task 0.5): a GETTER returning the run's single
 *   {serverClient, server} pair, or null. A getter (not a value) because run.js
 *   builds the launchers before it acquires the server — see ./run-server for
 *   why one server per run, and why `_scratch` isolation survives it. Returning
 *   null leaves the transport call byte-identical: the wave owns its own server.
 * @returns {{launchWave: Function, launchSolo: Function}}
 */
function createLaunchers(deps = {}) {
  const fanoutFn = deps.fanoutFn || require('../sidecar/fanout').runFanout;
  const remainingBudget = deps.remainingBudget || null;
  const reserveBudget = deps.reserveBudget || null;
  const onBudgetRefusal = deps.onBudgetRefusal || null;
  const sharedServer = deps.sharedServer || null;
  // Spec 2026-09-11 §4: getters, like sharedServer — run.js builds the launchers
  // before it has decided the seat policy.
  const councilAgents = deps.councilAgents || (() => null);
  const agentOverride = deps.agentOverride || (() => undefined);

  /**
   * @param {{models: string[], prompt: string, project: string, waveId: string,
   *   timeout?: number, gateway?: string, noValidateModel?: boolean, agent?: string,
   *   councilRunId?: string, councilName?: string, tag?: string, seats?: Array<object>,
   *   fallback?: object, catalog?: Array, noOutputBackstopMs?: number, role?: 'seat', directory?: string, outputBudget?: number, engine?: {serverClient: object, server: object}, onBudgetRefusal?: Function}} opts (#309: `engine` is the length pass's verified engine, injected in place of the shared one; B-CL-22: `onBudgetRefusal` replaces the run's for this launch)
   *   councilRunId/councilName (v4.3 Task 3, spec §7.2) are additive attribution
   *   ids forwarded verbatim into the runFanout call so it can stamp them onto
   *   every leg. tag (v4.7 F8 D16) rides the same forward — every call site
   *   below that sets councilRunId/councilName sets `tag: o.tag` alongside it.
   *   seats (v4.8 R5 T4.1) rides the same forward again: the wave's launch
   *   roster, index-parallel with `models`. stampLegAttribution
   *   (fanout-wave-io.js, T4.2) consumes it to name each leg's seat; it is
   *   `undefined` for every caller that does not set it.
   *   fallback/catalog (v4.3 Task 18, spec §6.2) are likewise
   *   additive/opt-in — omitted by callers that must never substitute (the
   *   chair, debate legs); run-stages.js's Stage-1/Stage-2 launches pass them.
   *   noOutputBackstopMs (Task 5, #129) is opt-in and spread-guarded on
   *   Number.isFinite (0 is a valid disable value); only run-retry.js sets it,
   *   to escalate the window on a Stage-1 retry.
   *   role (spec 2026-09-11 §4, P2-R11) is the LAUNCH role, not the per-leg
   *   value run-stages.js's `roleFor()` returns — every stage-1 leg (seat,
   *   critic, and lens alike) launches with the literal `role: 'seat'` to get
   *   the tool-capable agent; a caller must pass that literal, never a leg's
   *   own `seat.role`. It also gates `directory` (see the comment above that
   *   option below): only a `role: 'seat'` launch may point tool-exec cwd
   *   anywhere but `opts.project`.
   * @returns {Promise<{wave: object|null, exitCode: number}>}
   */
  async function launchWave(opts) {
    require('../session-manager').assertRunDirWritable(opts.project); // writers follow no link below a run dir
    fs.mkdirSync(opts.project, { recursive: true });
    // v4.4: arm fanout's SOFT total-$ ceiling with the council's remaining
    // allowance. Previously omitted, so fanout fell back to `cfg.maxCost` (a key
    // src/utils/config.js never defines) and the pre-flight estimate gate was
    // inert for every council run — run.js's post-hoc check was the only ceiling,
    // and it can only refuse after the money is gone. Left OFF when there is no
    // provider or no ceiling, so the transport call is byte-identical for
    // non-council callers and for `--max-cost`-less runs.
    const remaining = remainingBudget ? remainingBudget() : null;
    // v4.4.1 Task 0.5: every launch in the run rides the SAME OpenCode server.
    // NOT `client` — that key is fanout's client TYPE string; the SDK client is
    // `serverClient` (see the seam comment in fanout.js). Absent → the wave
    // starts and closes its own server, exactly as before.
    const shared = opts.engine || ((sharedServer && !opts.outputBudget) ? sharedServer() : null); // #309 SHAREDWITHBUDGET: a budgeted launch with no `opts.engine` owns its engine; ENGINEIGNORED: drop `opts.engine ||` (the length pass's verified engine, run-retry-length-engine.js, rides as the shared one would)
    const agents = councilAgents();
    // Spec 2026-09-11 §4: stage-1 seats and their retries run as council-seat,
    // every other role as council-support; an explicit agent (the --agent
    // escape hatch) wins. Without council agents (non-council DI, older
    // callers) the pre-§4 default 'Plan' stands.
    const agent = opts.agent || agentOverride()
      || (agents ? (opts.role === 'seat' ? 'council-seat' : 'council-support') : 'Plan');
    const { wave, exitCode, errorDoc } = await fanoutFn({
      ...(typeof remaining === 'number' ? { maxCost: remaining } : {}),
      ...(shared ? { serverClient: shared.serverClient, server: shared.server } : {}),
      // v4.4 cost-council finding 1: `maxCost` above is a READ taken before the
      // transport resolved routing; a concurrently launching sibling can claim
      // part of that allowance in the meantime. This is the CLAIM that settles
      // it — synchronous by contract, so two callers can never interleave.
      ...(reserveBudget ? { reserveBudget: (est) => reserveBudget(opts.waveId, est) } : {}),
      // SL-2: a Stage-1 retry names the wave it replaces; fanout threads this
      // onto every leg and its spend-ledger row (v4.3 --retry-failed machinery).
      // Spread-guarded so a normal launch's transport call stays byte-identical.
      ...(opts.retryOfWaveId ? { retryOfWaveId: opts.retryOfWaveId } : {}),
      ...(agents ? { serverAgents: agents } : {}),
      ...(opts.outputBudget ? { outputBudget: opts.outputBudget } : {}), // #309 BUDGETKEYALWAYS: send `outputBudget: opts.outputBudget` unguarded
      models: opts.models.join(','),
      prompt: opts.prompt,
      promptMeta: { source: 'council-engine', file: null, chars: opts.prompt.length },
      waveId: opts.waveId,
      project: opts.project,
      agent,
      timeout: opts.timeout,
      summaryLength: 'verbose',
      includeContext: false,
      gatewayMode: opts.gateway,
      noValidateModel: opts.noValidateModel,
      councilRunId: opts.councilRunId,
      councilName: opts.councilName,
      // v4.7 F8 D16: rides the SAME forward as councilRunId/councilName above —
      // undefined when no --tag, so stampLegAttribution's `if (options.tag)`
      // guard (fanout-wave-io.js) simply no-ops, byte-identical to today.
      tag: opts.tag,
      // v4.8 R5 T4.1: the per-wave roster, index-parallel with `models`.
      // stampLegAttribution (fanout-wave-io.js, T4.2) consumes this key to
      // name each leg's seat; `undefined` for every caller that does not set
      // it (every non-council caller, and the chair/debate/repair launches).
      seats: opts.seats,
      // Task 5 (#129): spread-guarded on Number.isFinite, NOT on truthiness —
      // an explicit 0 is this knob's documented disable hatch
      // (no-output-backstop.js:13-15) and a truthiness guard would silently
      // drop it. Guarding at all — rather than a plain
      // `noOutputBackstopMs: opts.noOutputBackstopMs` — keeps the transport
      // call key-identical for run-stage1-launch / run-stage2 / run-chair /
      // run-debate, none of which set it.
      ...(Number.isFinite(opts.noOutputBackstopMs) ? { noOutputBackstopMs: opts.noOutputBackstopMs } : {}),
      // v4.3 Task 18 (spec §6.2): additive/opt-in. Callers that must never
      // substitute (run-chair.js, run-debate.js) simply omit these — runLeg's
      // fallback path only activates when `fallback.enabled` is true.
      fallback: opts.fallback,
      catalog: opts.catalog,
      // v4.1 §4.5d: `--no-cost-gate` is a WHOLE-RUN opt-out (an intentional
      // o3-class council), so it has to ride every council launch — otherwise
      // fanout's per-$/Mtok gate refuses the first repair or the chair
      // mid-council. Transport key is literally `noCostGate` (fanout.js
      // guards with `if (!options.noCostGate)`); the CALLERS assemble these
      // option objects, so run-stages/run-chair/run-debate each set it.
      noCostGate: !!opts.noCostGate,
      json: false,
      quiet: true,
      // Spec §6 judge isolation: pin every leg's OpenCode tool-exec cwd to its
      // own session dir (judges' `project` is `<runDir>/_scratch`, so this
      // scopes them there) and strip inherited MCP servers, so a tool-capable
      // judge can't read the de-anonymized review-*.md files or the plaintext
      // labelMap in run.json sitting in the parent run dir. Every launch is
      // scoped to `opts.project` — the ONLY exception is a stage-1 seat launch
      // (`opts.role === 'seat'`) that also passes `opts.directory`: a later
      // task uses that to point a local-tools seat at the real project tree
      // while the run's own metadata stays in `opts.project` (P2-R11 review).
      // Judge, debate, and chair legs never set `role: 'seat'`, so `_scratch`
      // isolation cannot be escaped through this option.
      // Named mutant DIRGATEDROP: dropping the `opts.role === 'seat' &&`
      // conjunct below lets ANY caller redirect tool-exec cwd via
      // `opts.directory` — reddens "a non-seat launch ignores opts.directory"
      // (tests/council/run-launch.test.js).
      directory: (opts.role === 'seat' && opts.directory) || opts.project,
      noMcp: true,
    });
    // A ceiling refusal returns `wave: null`, which the council driver's
    // addWave() treats as a no-op — so before v4.4 the seats simply vanished
    // from the bench with nothing on stdout, stderr or run.json to say so. A
    // partial bench is an acceptable outcome; an UNANNOUNCED one is not.
    const announce = opts.onBudgetRefusal || onBudgetRefusal; if (announce && errorDoc && errorDoc.code === 'BUDGET_EXCEEDED') { // B-CL-22: a caller that falls back on a refusal announces it itself (findings-repair-engine.js)
      announce({ waveId: opts.waveId, models: opts.models.slice(), message: errorDoc.message });
    }
    return { wave, exitCode, errorDoc: errorDoc || null };
  }

  /**
   * One-model launch (critic/lens legs, repairs, the chair) as a 1-leg wave.
   * @returns {Promise<{wave: object|null, exitCode: number, leg: object|null,
   *   errorDoc: object|null}>}
   */
  async function launchSolo(opts) {
    const { wave, exitCode, errorDoc } = await launchWave({ ...opts, models: [opts.model] });
    const leg = (wave && Array.isArray(wave.legs) && wave.legs[0]) || null;
    return { wave, exitCode, leg, errorDoc };
  }

  return { launchWave, launchSolo };
}

/**
 * Write one review file per surviving Stage-1 leg (skill layout). Dead legs and
 * empty summaries are skipped — the caller applies the wave-degrade rules to
 * what remains, which is why a BOUND seat can still end up dead here. A promoted leg
 * (#257) is skipped too: `complete` with text, but the text is its reasoning.
 *
 * With `seatOf` the filename is the SEAT's (artifactName), byte-identical to the
 * alias name for every bench that has ever run, and what stops two twins from
 * clobbering one file. An unbound leg keeps its alias name rather than being
 * dropped: it is unattributable, not unusable, and dropping it would lose a
 * review that lands today.
 *
 * @param {string} runDir
 * @param {Array<object>} legs run documents from the wave/solo docs
 * @param {Map<object, object>} [seatOf] leg document -> seat, keyed by object identity
 * @returns {Array<{model: string, modelInput: string, file: string, text: string,
 *   leg: object, seat: ?object}>}
 */
function materializeReviews(runDir, legs, seatOf) {
  const out = [];
  for (const leg of legs) {
    if (!leg || leg.status !== 'complete') { continue; }
    const text = leg.summary;
    if (!text || !String(text).trim()) { continue; }
    // #257: a promoted leg is `complete` with text, and the text is not a review — it is the
    // model's deliberation, promoted to output because no answer text ever arrived. Skipping it
    // HERE is what routes it into the once-only retry (run-stages.js's deadLegs0 is "every leg
    // this function rejected", and run-retry.js's `usable` set is this same function over the
    // retry wave). Named mutant "PROMOTEDKEPT" (tests/council/run-launch.test.js).
    if (isPromotedLeg(leg)) { continue; }
    const modelInput = leg.modelInput || leg.model;
    const seat = (seatOf && seatOf.get(leg)) || null;
    const name = seat ? artifactName(seat, 'review') : `review-${sanitizeName(modelInput)}.md`;
    const file = path.join(runDir, name);
    require('../utils/run-file-write').writeRunFile(file, text, { mode: 0o600 });
    out.push({ model: leg.model, modelInput, file, text, leg, seat });
  }
  return out;
}

/**
 * Write per-leg debate artifacts for each leg with a non-empty summary. Mirrors
 * materializeReviews — but these are plain `{model, summary}` literals built by
 * the debate callers, never leg documents, so materializeReviews' object-identity
 * `seatOf` Map does not transfer: the seat rides ON the literal instead.
 *
 * With `seat` the filename is the SEAT's (artifactName, v4.8 PR3 Task 6),
 * byte-identical to `<prefix>-<sanitizeName(model)>.md` for every bench without
 * a repeated alias, and what stops two twins from clobbering one file. Without
 * it the alias name is kept — today's exact behaviour.
 *
 * A promoted entry (#257) is skipped for the same reason materializeReviews skips one:
 * the text is the seat's deliberation, so writing it would publish a rebuttal or a
 * re-vote deliverable made of reasoning nobody chose to say.
 * @param {string} runDir
 * @param {Array<{model: string, summary: string, seat?: ?object, promoted?: boolean}>} legs
 * @param {string} prefix 'rebuttal' | 'revote'
 * @returns {Array<{model: string, file: string}>}
 */
function materializeDebate(runDir, legs, prefix) {
  const out = [];
  for (const leg of legs) {
    if (!leg || !leg.summary || !leg.summary.trim()) { continue; }
    // #257 R-X30: a promoted defence or re-vote is its raiser's reasoning, not a rebuttal — no
    // artifact (the reasoning stays in the leg's session summary.md and wave.json); named mutant
    // "DEBATEPROMOTEDMATERIALIZED" (tests/council/run-launch.test.js).
    if (isPromotedLeg(leg)) { continue; }
    const name = leg.seat ? artifactName(leg.seat, prefix) : `${prefix}-${sanitizeName(leg.model)}.md`;
    const file = path.join(runDir, name);
    require('../utils/run-file-write').writeRunFile(file, leg.summary, { mode: 0o600 });
    out.push({ model: leg.model, file });
  }
  return out;
}

module.exports = {
  createLaunchers, materializeReviews, materializeDebate, sanitizeName, isAbortExit,
};
