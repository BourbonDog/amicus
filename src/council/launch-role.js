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

module.exports = { agentForRole, directoryForRole };
