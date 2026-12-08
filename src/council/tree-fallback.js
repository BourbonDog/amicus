/**
 * @module council/tree-fallback
 * #307 step 3a, council round 1 C4: runCouncil's seat-tools gate (moved out of run.js, which sits at the size cap):
 * preflightSeatTools, the shared server, validateSeatToolsAgainstEngine, in that order, as before.
 *
 * A tree the CLI built as the untyped DEFAULT (`tree.defaulted === true`, set by cli-council-run-tree.js; never written
 * to run.json) never turns a run into a hard failure at the engine door (council round 2 A1, controller ruling): when
 * the gate refuses such a run for ANY reason, the copy is released, `o.tree` is dropped and the SAME gate (preflight,
 * the shared server, the engine check) runs once more for the run with no tree. That decides by construction whether the
 * refusal came from the tree: if the no-tree run passes, it goes on exactly as with --no-tree (no tree tools, no tree
 * sentence, coverage briefing-only) and the TREE_DEFAULT_SKIPPED notice names the first refusal; if it also refuses,
 * that no-tree refusal is the run's error (the user's real problem; no tree notice). At most one fallback per run.
 * A typed tree is still refused. A run with no tree passes through unchanged (one gate, as before).
 *
 * Council round 2 A2/C3: the copy's own notices (the CLI puts them on `tree.announce`) print only here, once the engine
 * door has accepted the tree; a fallback prints only the skipped notice, a refusal only the refusal.
 */
'use strict';

const { TOOLS_UNLISTED_REASON } = require('./seat-dir');
/** The reason named when a refusal carries none of its own (every gate refusal does today: run-seat-tools.js). */
const UNNAMED_REASON = 'a check before launch did not accept the copy';

/** True for a tree nobody typed. Named mutants: DEFAULTDOORREFUSES (return false), TYPEDDOORFALLSBACK (return !!o.tree). */
function fallsBack(o) { return !!(o.tree && o.tree.defaulted === true); }

/**
 * The reason of a gate refusal, for the skipped notice. Council round 3 C3: each refusal that can reach here carries a
 * short phrase chosen beside its sentence (`error.reason`: run-seat-tools.js, seat-dir.js :: treeRefusalOf,
 * launch-check-text.js, run-seat-tools-verify.js :: toolOutputReason); the notice names that, never a sentence cut
 * down (which could still say "amicus refused the run" while the run goes on).
 * Named mutant TRIMMEDREASON: return the refusal's message with its `Error: ` lead removed instead.
 * @param {{error?: {reason?: string}, toolsUnlisted?: boolean}} gate @returns {string}
 */
function refusalReason(gate) {
  const r = gate.error && gate.error.reason;
  if (typeof r === 'string' && r.trim()) { return r; }
  return gate.toolsUnlisted ? TOOLS_UNLISTED_REASON : UNNAMED_REASON;
}

/** Release the default copy and drop it from the run (no notice: the caller says why once the no-tree gate has passed). */
function dropDefaultTree(o) {
  const tree = o.tree;
  delete o.tree;
  try { if (tree && typeof tree.release === 'function') { tree.release(); } } catch { /* the CLI's own release is the backstop */ }
}

/**
 * @param {object} o runCouncil's options (mutated: seatTools, seatToolsLocal, councilAgents; `tree` dropped on a fallback)
 * @param {object} deps runCouncil's deps (launchers, the server and lister seams; treeNotice: tests)
 * @param {object} degrade the run's degrade sink, for acquireRunServer
 * @returns {Promise<{error: object|null, sharedServer: object|null}>} the caller owns (and releases) `sharedServer`
 */
async function seatToolsGate(o, deps, degrade) {
  const rst = require('./run-seat-tools');
  const server = require('./run-server');
  const defaulted = fallsBack(o);
  const seen = new Set(); // route notices print once even when the server starts twice
  // Review M2: on a default tree the first attempt's degrades (a failed engine start) are held, and recorded only if that
  // attempt is the one that stands; a restart drops them, so only the surviving attempt's outcome is recorded and printed.
  // Named mutant STALEDEGRADE: make `sink` below always `degrade`.
  const held = [];
  let sink = defaulted ? { note: (r) => { held.push(r); } } : degrade;
  const prepare = async () => {
    const st = rst.preflightSeatTools(o);
    if (st.error) { return { error: st.error, sharedServer: null, acquired: false }; }
    Object.assign(o, { seatTools: st.seatTools, seatToolsLocal: st.seatToolsLocal, councilAgents: st.councilAgents });
    const shared = deps.launchers ? null : await server.acquireRunServer({ ...o, degrade: sink }, { ...deps, routeNoticesSeen: seen });
    const ev = await rst.validateSeatToolsAgainstEngine(o, shared, deps);
    return { error: ev.error || null, toolsUnlisted: ev.toolsUnlisted === true, sharedServer: shared, acquired: !deps.launchers };
  };
  let gate = await prepare();
  // Named mutants: DEFAULTRENDERABORTS (add `&& gate.toolsUnlisted` to the condition: only the old reasons fall back),
  // FALLBACKLOOPS (make this `if` a `while`: a refusal that persists without the tree would restart again and again).
  if (gate.error && defaulted) {
    const reason = refusalReason(gate);
    // A server started with the tree's council agents is closed before the no-tree start. This is the one pre-launch close
    // site besides run.js's finalize (no leg exists yet). Named mutant RESTARTLEAKSSERVER: delete the next line.
    await server.releaseRunServer(gate.sharedServer);
    // The second start's record replaces the first's (never a closed goPid beside a later failure). checkpoint writes JSON,
    // which drops a key whose value is undefined (run-state.js :: writeRun), so both keys leave run.json here.
    if (gate.acquired) { try { require('./run-state').checkpoint(o.runDir, { sharedServer: undefined, sharedServerUnavailable: undefined }); } catch { /* best effort */ } }
    dropDefaultTree(o);
    held.length = 0; // the first attempt's degrades go with it
    sink = degrade;
    gate = await prepare();
    if (!gate.error) {
      const say = deps.treeNotice || ((s) => process.stderr.write(`${s}\n`));
      say(require('./tree-default-text').treeDefaultSkipped(reason));
      // #307 step 3b: the run.json twin of that notice (the reason as it is worded, one line). Named mutant FALLBACKUNRECORDED: delete the next two lines.
      o.treeSkipped = require('./tree-outcome').skipRecord(reason);
      try { require('./run-state').checkpoint(o.runDir, { treeSkipped: o.treeSkipped }); } catch { /* best effort, like the notice */ }
    }
  }
  for (const r of held) { degrade.note(r); } // no restart: the first attempt stands, and so do its degrades
  // A2/C3: the copy is announced only now that the engine door has accepted it. Named mutant ANNOUNCEBEFOREDOOR lives in
  // cli-council-run-tree.js (print the notices before fn() again).
  if (!gate.error && o.tree && typeof o.tree.announce === 'function') { o.tree.announce(); }
  return { error: gate.error, sharedServer: gate.sharedServer };
}

module.exports = { seatToolsGate, TOOLS_UNLISTED_REASON };
