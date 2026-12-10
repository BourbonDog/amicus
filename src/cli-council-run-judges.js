/**
 * @module cli-council-run-judges
 * `--tree-judges` / `--no-tree-judges` for `council run` (#307 step 4): what the flags ask, refused before any
 * engine starts, and handed to `runCouncil` as the option `treeJudges` (true = typed on, false = typed off, absent =
 * not typed). Typed off is never a refusal: nothing was asked for. The sentences live in `council/tree-text.js`.
 */

'use strict';

const { ERROR_CODES } = require('./utils/error-doc');
const { isLocal } = require('./council/seat-tools');
const { treeFlag } = require('./cli-council-run-tree');
const text = require('./council/tree-text');

const refuse = (message) => ({ error: { code: ERROR_CODES.BAD_ARGS, message: `Error: ${message}` } });

/**
 * The reason a typed-on run makes no copy, or null when the run has (or may get) one. No `--agent` reason: a review run
 * with `--agent` is refused before this runs (cli-council-run-tools.js), and a task run is answered by the task reason.
 * @returns {string|null}
 */
function noCopyReason({ args, intent, tools, tr }) {
  const local = (tools || []).filter((id) => isLocal([id]));
  if (args['no-tree'] === true) { return text.TREE_JUDGES_WHY.noTree; }
  // Named mutant "TREEOFFNAMEDNOTREE": return `text.TREE_JUDGES_WHY.noTree` here; reddens tests/cli-council-run-judges.test.js "typed on with --tree=false".
  if (args.tree !== undefined && treeFlag(args).off === true) { return text.TREE_JUDGES_WHY.treeOff([].concat(args.tree)[0]); }
  if (intent === 'task') { return text.TREE_JUDGES_WHY.task; }
  if (local.length) { return text.TREE_JUDGES_WHY.local(local); }
  if (tr && tr.skipped && typeof tr.skipped.reason === 'string') { return tr.skipped.reason; }
  return null;
}

/**
 * @param {object} args parsed arguments
 * @param {{intent?: string, tools?: string[], tr?: object}} ctx `tr` is checkCouncilRunTree's result
 * @returns {Promise<{treeJudges?: boolean, error?: {code: string, message: string}}>} a refusal first releases a copy `tr` holds
 */
async function checkTreeJudges(args, ctx) {
  const result = judgesAsked(args, ctx);
  if (result.error && ctx.tr && ctx.tr.tree && typeof ctx.tr.around === 'function') { await ctx.tr.around(async () => null); }
  return result;
}

function judgesAsked(args, ctx) {
  const typedOn = args['tree-judges'] !== undefined && args['tree-judges'] !== null;
  const noFlag = args['no-tree-judges'] !== undefined && args['no-tree-judges'] !== null && args['no-tree-judges'] !== false;
  if (typedOn && noFlag) { return refuse(text.TREE_JUDGES_CONFLICT); }
  // Named mutant "NOTYPEDOFF": return {} here; reddens tests/cli-council-run-judges.test.js "--no-tree-judges is forwarded as treeJudges: false".
  if (noFlag) { return { treeJudges: false }; }
  if (!typedOn) { return {}; }
  // Reuse --tree's reading of an inline value: the same parse, this flag's own sentences.
  const s = args.__spacedValues;
  const asked = treeFlag({ tree: args['tree-judges'], __spacedValues: new Set(s && typeof s.has === 'function' && s.has('tree-judges') ? ['tree'] : []) });
  const sentences = { [text.TREE_SPACED_VALUE]: text.TREE_JUDGES_SPACED_VALUE, [text.TREE_BAD_VALUE]: text.TREE_JUDGES_BAD_VALUE, [text.TREE_CONFLICT]: text.TREE_JUDGES_ON_OFF };
  if (asked.refusal) { return refuse(sentences[asked.refusal] || asked.refusal); }
  if (asked.off) { return { treeJudges: false }; }
  const why = noCopyReason({ args, ...ctx });
  return why ? refuse(text.TREE_JUDGES_NO_COPY(why)) : { treeJudges: true };
}

module.exports = { checkTreeJudges };
