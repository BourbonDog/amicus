/**
 * @module council/launch-role
 * One launch role decides both the engine agent and the tool folder (#307 step 4, Task 3).
 *
 * `agentForRole(role, agents)` is the pick run-launch.js used to make inline. Spec 2026-09-11 §4:
 * stage-1 seats and their retries (`role: 'seat'`) run as council-seat, a judge leg (`role: 'judge'`)
 * runs as council-judge when that agent is registered (it is only when the run gave judges a tool
 * allowlist), and every other role runs as council-support. A judge launch with no council-judge
 * agent registered falls back to council-support, so a run that does not want judge reading is
 * unchanged. The explicit `--agent` override and the 'Plan' default stay in run-launch.js.
 *
 * `directoryForRole(opts, agent)` is the gate on the engine's tool-exec folder (spec §6 judge
 * isolation, P2-R11 review). Every launch is scoped to `opts.project`; the only exceptions are a
 * stage-1 seat launch and a judge launch that really runs as council-judge, and only when they pass
 * `opts.directory`. Chair legs, repairs, and any judge or debate leg not running as `council-judge` (the agent
 * is not registered, or an `--agent` override is in force) stay scoped to `opts.project`; a judge or debate
 * launch that does run as `council-judge` is redirected only to `opts.directory`, which the caller sets to the copy.
 */

'use strict';

/**
 * @param {string|undefined} role the LAUNCH role ('seat', 'judge', or anything else)
 * @param {object} agents the agents object registered for the run (never null here)
 * @returns {string} the engine agent name
 */
function agentForRole(role, agents) {
  if (role === 'seat') {return 'council-seat';}
  if (role === 'judge' && agents && agents['council-judge']) {return 'council-judge';}
  return 'council-support';
}

/**
 * @param {{role?: string, directory?: string, project: string}} opts the launchWave options
 * @param {string} agent the agent just chosen for this launch
 * @returns {string} the folder the engine runs tools in
 */
function directoryForRole(opts, agent) {
  const mayRedirect = opts.role === 'seat' || (opts.role === 'judge' && agent === 'council-judge');
  // Named mutant "DIRGATEDROP": return `opts.directory || opts.project` for every role (drop `mayRedirect`);
  // reddens tests/council/run-launch.test.js "a non-seat launch ignores opts.directory".
  return (mayRedirect && typeof opts.directory === 'string' && opts.directory) || opts.project;
}

/**
 * What a leg in the copy is told on its Project line: its working folder, by description, never by path (spec
 * 2026-12-05, step 3a builder call: the snapshot's absolute path is never put in a prompt or a report). The one
 * place this wording lives; no site builds its own.
 */
const COPY_PROJECT_TEXT = 'the folder you are working in (a copy of the project under review)';

/** What a seat working in the live project (no copy) is told on its Project line: by description, never by path. */
const LIVE_PROJECT_TEXT = 'the folder you are working in (the project itself, not a copy)';

/**
 * What a leg's system text names on its Project line (#307 step 4 Task 13). A leg the engine runs in the copy
 * (directoryForRole gave it `treeDir`: a seat or seat retry on a tree run, or a judge or debate leg running as
 * council-judge) is told COPY_PROJECT_TEXT, so it does not aim its tools at the run folder it may not read, and the
 * copy's path stays out of the prompt (and so out of initial_context.md and the conversation log). On a run with no
 * copy, a seat the engine runs in a folder other than `opts.project` is told LIVE_PROJECT_TEXT: the only source of that
 * folder is seat-dir.js :: seatDirectory, where `o.seatToolsLocal` (a local `--tools` id, review or task run) gives
 * `o.project`, the live project. Every other leg is told `opts.project` as before: a no-tools judge, a repair, the
 * chair, and every non-seat leg of a run with no copy. Only the text changes; `opts.project` still scopes sessions and records.
 * @param {{role?: string, directory?: string, project: string}} opts the launchWave options
 * @param {string} agent the agent just chosen for this launch
 * @param {string|null|undefined} treeDir the run's copy folder, when it has one
 * @returns {string} the text to put after `Project: `
 */
function projectTextForRole(opts, agent, treeDir) {
  const dir = directoryForRole(opts, agent);
  // Named mutant "PROJECTALWAYSCOPY": `return treeDir ? COPY_PROJECT_TEXT : opts.project;` (every leg of a copy run told
  // the copy); reddens tests/council/launch-role.test.js "a no-tools judge (fell back to council-support) keeps opts.project".
  // Named mutant "COPYPATHINPROMPT": `? dir :` for `? COPY_PROJECT_TEXT :` (the tree dir in the prompt); reddens
  // tests/council/launch-role.test.js "a seat launch in the copy is told COPY_PROJECT_TEXT, never the copy path".
  if (typeof treeDir === 'string' && treeDir) { return dir === treeDir ? COPY_PROJECT_TEXT : opts.project; }
  // Named mutant "LIVEPATHINPROMPT": `? dir :` for `? LIVE_PROJECT_TEXT :` (the live path in the prompt); reddens
  // tests/council/launch-role.test.js "with no copy (%p) a seat in the live folder is told LIVE_PROJECT_TEXT, never the path".
  // Named mutant "LIVEEVERYLEG": drop the `opts.role === 'seat'` conjunct; reddens tests/council/launch-role.test.js
  // "with no copy, a judge, the chair, a repair and a seat with no folder keep opts.project".
  return (opts.role === 'seat' && typeof opts.directory === 'string' && opts.directory && dir !== opts.project)
    ? LIVE_PROJECT_TEXT : opts.project;
}

module.exports = { agentForRole, directoryForRole, projectTextForRole, COPY_PROJECT_TEXT, LIVE_PROJECT_TEXT };
