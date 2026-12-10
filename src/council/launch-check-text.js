/**
 * @module council/launch-check-text
 * The refusals of the engine-rendered verification (run-seat-tools.js :: validateSeatToolsAgainstEngine), kept here
 * because run-seat-tools.js sits at the size cap. Council round 2 review I1 (controller ruling: the refusal stays, the
 * sentence says what is true for the run in hand):
 * - an `external_directory` allow/ask after the wildcard deny has its own sentence. Such an entry can only come from an
 *   opencode.json the engine loaded: the project's own (loaded only because project configuration is trusted) or the
 *   user's global engine configuration. A tree copy never holds one (tree-withheld.js leaves engine configuration out).
 * - any other mismatch keeps the general sentence, with the same two places named.
 * The tool-output sentence (run-seat-tools-verify.js :: toolOutputRefusal) is separate and unchanged.
 */
'use strict';

const { runText } = require('./run-text');

const WHERE = 'the project\'s own engine configuration (loaded only because project configuration is trusted: '
  + '--trust-project-config, AMICUS_TRUST_PROJECT_CONFIG or "trustProjectConfig" in the amicus config), '
  + 'or your global engine configuration';

/**
 * @param {string} reason verifyAgentRendering's / verifyAgentFields' reason
 * @param {string} dir the directory the engine answered for
 * @param {string} [agent] the council agent whose permissions failed (absent for a fields mismatch)
 * @param {string} [checked] the council agent whose check failed, either kind (#307 step 4: names council-judge below)
 * @param {string} [intent] 'task' keeps the `--agent Plan` way out; a review run (anything else) no longer has it (#307 step 4 part 2)
 * @returns {string} the refusal, starting `Error: `
 */
function renderMismatchMessage(reason, dir, agent, checked, intent) {
  if (agent && /^external_directory\[/.test(String(reason))) {
    return `Error: an opencode.json the engine loaded gives amicus's ${agent} agent an external_directory entry that `
      + `allows or asks (${runText(reason)}, directory ${runText(dir)}), so that agent would not be confined to its folder, `
      + `and amicus refused the run. Such a file is ${WHERE}. Remove that entry, or run with --no-trust-project-config `
      + 'when it is the project\'s file. Nothing was launched.';
  }
  // Named mutant "MISMATCHAGENTALWAYS": replace `intent === 'task'` in the closing sentence with `true`; reddens tests/council/agent-review-refusal.test.js "the render-mismatch message: a review run stops offering --agent, a task run is unchanged".
  return 'Error: the engine rendered the council agents differently from what this run registered '
    + `(${runText(reason)}, directory ${runText(dir)}) — an opencode.json or .opencode/agent file the engine loads for `
    + `that directory (${WHERE}) defines council-seat/council-support${(checked || agent) === 'council-judge' ? '/council-judge' : ''} and alters them; remove those entries, or run with `
    + '--no-trust-project-config when it is the project\'s file'
    + (intent === 'task' ? ', or with --agent Plan to use the engine\'s own agent knowingly (v4.9.7 behaviour). Nothing was launched.' : '. Nothing was launched.');
}

/**
 * Council round 3 C3: the phrase a skipped default copy's notice names for a render mismatch (the run then goes on
 * without the copy, so nothing in it says the run was refused or that nothing was launched).
 * @param {string} reason as renderMismatchMessage @param {string} [agent] @returns {string}
 */
function renderMismatchReason(reason, agent) {
  if (agent && /^external_directory\[/.test(String(reason))) {
    return `an opencode.json the engine loaded gives amicus's ${agent} agent an external_directory entry that allows or asks (${runText(reason)})`;
  }
  return `the engine rendered the council agents differently from what this run registered (${runText(reason)})`;
}

module.exports = { renderMismatchMessage, renderMismatchReason };
