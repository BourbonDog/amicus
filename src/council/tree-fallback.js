/**
 * @module council/tree-fallback
 * #307 step 3a, council round 1 C4: runCouncil's seat-tools gate (moved out of run.js, which sits at the size cap):
 * preflightSeatTools, the shared server, validateSeatToolsAgainstEngine, in that order, as before.
 *
 * New here: a tree the CLI built as the untyped DEFAULT (`tree.defaulted === true`, set by cli-council-run-tree.js;
 * never written to run.json) that the engine door refuses for a reason of the tree's own (seat-dir.js ::
 * treeOwnRefusal: no usable folder, an unknown source, the placement rule, a `.git` above the copy; or the engine
 * cannot list its tools) does not abort the run. The copy is released, `o.tree` is dropped, the TREE_DEFAULT_SKIPPED
 * notice names the reason, and the run goes on exactly as with --no-tree: no tree tools, no tree sentence, coverage
 * briefing-only. A typed tree is still refused. A run with no tree passes through unchanged.
 */
'use strict';

const NOTHING_LAUNCHED = /[,;]?\s*(so )?nothing was launched\.?$/;
const TOOLS_UNLISTED_REASON = "the run's engine did not list its tools, so the seats' read access to the copy could not be confirmed";

/** True for a tree nobody typed. Named mutants: DEFAULTDOORREFUSES (return false), TYPEDDOORFALLSBACK (return !!o.tree). */
function fallsBack(o) { return !!(o.tree && o.tree.defaulted === true); }

/** Release the default copy, drop it from the run and say why on stderr (deps.treeNotice: tests). */
function dropDefaultTree(o, reason, deps) {
  const tree = o.tree;
  delete o.tree;
  try { if (typeof tree.release === 'function') { tree.release(); } } catch { /* the CLI's own release is the backstop */ }
  const say = deps.treeNotice || ((s) => process.stderr.write(`${s}\n`));
  say(require('./tree-default-text').treeDefaultSkipped(String(reason).replace(NOTHING_LAUNCHED, '')));
}

/**
 * @param {object} o runCouncil's options (mutated: seatTools, seatToolsLocal, councilAgents; `tree` dropped on a fallback)
 * @param {object} deps runCouncil's deps (launchers, the server and lister seams)
 * @param {object} degrade the run's degrade sink, for acquireRunServer
 * @returns {Promise<{error: object|null, sharedServer: object|null}>} the caller owns (and releases) `sharedServer`
 */
async function seatToolsGate(o, deps, degrade) {
  const rst = require('./run-seat-tools');
  const server = require('./run-server');
  if (fallsBack(o)) {
    const why = require('./seat-dir').treeOwnRefusal(o);
    if (why) { dropDefaultTree(o, why, deps); }
  }
  const seen = new Set(); // route notices print once even when the server starts twice
  const prepare = async () => {
    const st = rst.preflightSeatTools(o);
    if (st.error) { return { error: st.error, sharedServer: null }; }
    Object.assign(o, { seatTools: st.seatTools, seatToolsLocal: st.seatToolsLocal, councilAgents: st.councilAgents });
    const shared = deps.launchers ? null : await server.acquireRunServer({ ...o, degrade }, { ...deps, routeNoticesSeen: seen });
    const ev = await rst.validateSeatToolsAgainstEngine(o, shared, deps);
    return { error: ev.error || null, toolsUnlisted: ev.toolsUnlisted === true, sharedServer: shared };
  };
  let gate = await prepare();
  if (gate.error && gate.toolsUnlisted && fallsBack(o)) {
    // The server was started with the tree's council agents: close it and start again with the no-tree ones.
    // This is the one pre-launch close site besides run.js's finalize (no leg exists yet). Named mutant
    // RESTARTLEAKSSERVER: delete the next line.
    await server.releaseRunServer(gate.sharedServer);
    // The second start's record replaces the first's (never a closed goPid beside a later failure).
    try { require('./run-state').checkpoint(o.runDir, { sharedServer: undefined, sharedServerUnavailable: undefined }); } catch { /* best effort */ }
    dropDefaultTree(o, TOOLS_UNLISTED_REASON, deps);
    gate = await prepare();
  }
  return { error: gate.error, sharedServer: gate.sharedServer };
}

module.exports = { seatToolsGate, TOOLS_UNLISTED_REASON };
