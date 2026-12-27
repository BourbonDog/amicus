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
 *
 * #307 step 4 (judge-tree.js): every attempt first settles whether the judges read the copy (`o.judgeTree`); a typed-on
 * run with no copy is refused there. When the launch check refuses the judge agent itself (`error.agent ===
 * 'council-judge'`) and nobody typed --tree-judges / --no-tree-judges, the server is released exactly as the default-copy
 * fallback releases it, judge reading is dropped (the copy stays for the seats) and the gate runs once more; on success
 * the TREE_JUDGES_SKIPPED notice prints and run.json records `treeJudgesSkipped`. That branch runs before the
 * default-copy one, which can still apply to the attempt it leaves (each branch at most once per run). A judge-agent
 * refusal with judges TYPED on restarts nothing: it is returned as it is, the copy kept (fix round 1).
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
 * Close an attempt's server and, when the attempt acquired it, drop the run.json record
 * run-server.js :: acquireRunServer wrote (`sharedServer`, and `sharedServerUnavailable`), so run.json never names a
 * closed server. Every release before the gate returns goes through here: the restarts' releaseAttempt (whose next
 * attempt writes its own record) and the #322 throw paths (R15), which call it only for an attempt that holds a server:
 * a start that failed keeps its true `sharedServerUnavailable`, as nothing follows to write another. checkpoint writes
 * JSON, which drops a key whose value is undefined (run-state.js :: writeRun), so both keys leave run.json. Best
 * effort; never throws, so a throw path's original error is the one that propagates.
 * Named mutant RESTARTLEAKSSERVER: delete the releaseRunServer line.
 * @param {object} o runCouncil's options (`runDir`)
 * @param {{sharedServer: object|null, acquired: boolean}} g the attempt
 */
async function releaseServer(o, g) {
  await require('./run-server').releaseRunServer(g.sharedServer).catch(() => {});
  if (g.acquired) { try { require('./run-state').checkpoint(o.runDir, { sharedServer: undefined, sharedServerUnavailable: undefined }); } catch { /* best effort */ } }
}

/**
 * @param {object} o runCouncil's options (mutated: seatTools, seatToolsLocal, councilAgents, webSearch; `tree` dropped on a fallback)
 * @param {object} deps runCouncil's deps (launchers, the server and lister seams; treeNotice: tests)
 * @param {object} degrade the run's degrade sink, for acquireRunServer
 * @returns {Promise<{error: object|null, sharedServer: object|null}>} the caller owns (and releases) `sharedServer`
 */
async function seatToolsGate(o, deps, degrade) {
  // The attempt whose server a throw must release: null before the first attempt and once released. A successful return
  // hands the server to the caller and leaves `cur` as it is, as no catch runs after the return (A6).
  const held = { cur: null };
  try { return await gateBody(o, deps, degrade, held); } catch (e) {
    // #322: a throw anywhere between the server's start and the gate's return releases the server it holds (and its
    // run.json record, R15), then rethrows as it is.
    const g = held.cur;
    held.cur = null;
    if (g && g.sharedServer) { await releaseServer(o, g); }
    throw e;
  }
}

/** seatToolsGate's body; `own.cur` always names the live attempt (the server a throw must release). */
async function gateBody(o, deps, degrade, own) {
  const rst = require('./run-seat-tools');
  const server = require('./run-server');
  const jt = require('./judge-tree');
  const defaulted = fallsBack(o);
  const dflt = jt.TREE_JUDGES_DEFAULT;
  const judgeWish = jt.judgeTreeWanted(o, dflt);
  const judgeFallsBack = judgeWish.wanted && !judgeWish.typed && !!o.tree;
  let skipReason; // set once the default copy is dropped: the reason a typed-on judge run then names
  const seen = new Set(); // route notices print once even when the server starts twice
  // Review M2: on a default tree the first attempt's degrades (a failed engine start) are held, and recorded only if that
  // attempt is the one that stands; a restart drops them, so only the surviving attempt's outcome is recorded and printed.
  // Named mutant STALEDEGRADE: make `sink` below always `degrade`.
  const heldDegrades = [];
  let sink = defaulted || judgeFallsBack ? { note: (r) => { heldDegrades.push(r); } } : degrade;
  const prepare = async () => {
    const no = jt.settleJudgeTree(o, dflt, skipReason);
    if (no) { return { error: { code: 'BAD_ARGS', message: `Error: ${no.sentence}`, reason: no.reason }, sharedServer: null, acquired: false }; }
    const st = rst.preflightSeatTools(o);
    if (st.error) { return { error: st.error, sharedServer: null, acquired: false }; }
    Object.assign(o, { seatTools: st.seatTools, seatToolsLocal: st.seatToolsLocal, councilAgents: st.councilAgents, webSearch: st.webSearch });
    const shared = deps.launchers ? null : await server.acquireRunServer({ ...o, degrade: sink }, { ...deps, routeNoticesSeen: seen });
    // #322: a throw from here on leaves the acquired server running; release it (and its record, R15) and rethrow as it is.
    let ev;
    try { ev = await rst.validateSeatToolsAgainstEngine(o, shared, deps); } catch (e) { if (shared) { await releaseServer(o, { sharedServer: shared, acquired: true }); } throw e; }
    return { error: ev.error || null, toolsUnlisted: ev.toolsUnlisted === true, sharedServer: shared, acquired: !deps.launchers };
  };
  let gate = await prepare();
  own.cur = gate;
  // r2 B1/C1: once the run's signal has fired, no restart (a second engine preparation and start) and no notice: the refused
  // attempt and its server are returned as they are, and run.js finalizes with the signal's exit code and releases the server.
  const signalled = () => !!(deps.isSignalled && deps.isSignalled());
  const say = deps.treeNotice || ((s) => process.stderr.write(`${s}\n`));
  /** Close the refused attempt's server and drop its run.json record (both restarts below). */
  const releaseAttempt = async (g) => {
    if (own.cur === g) { own.cur = null; }
    await releaseServer(o, g);
    heldDegrades.length = 0; // the refused attempt's degrades go with it
  };
  // #307 step 4: the judge agent alone was refused and nobody typed the setting: judges stop reading, the copy stays.
  // Named mutant "JUDGEDROPSCOPY": make the next condition `false` (the judge refusal falls through to dropDefaultTree); reddens tests/council/judge-tree-gate.test.js "4. a default tree, judges wanted by default, council-judge not registered: judges drop reading, the copy stays"
  if (gate.error && gate.error.agent === 'council-judge' && judgeFallsBack && !signalled()) {
    const reason = refusalReason(gate);
    await releaseAttempt(gate);
    jt.dropJudgeTree(o, reason);
    gate = await prepare();
    own.cur = gate;
    if (!gate.error && !signalled()) {
      say(require('./tree-text').TREE_JUDGES_SKIPPED(reason));
      try { require('./run-state').checkpoint(o.runDir, { treeJudgesSkipped: o.treeJudgesSkipped }); } catch { /* best effort, like the notice */ }
    }
  }
  // Fix round 1 (Important 2): a refusal of the judge agent when judges were TYPED on is the run's error as it is; it
  // never drops a default copy (which would hide the real refusal behind "this run has no copy").
  const judgeTypedRefusal = !!(gate.error && gate.error.agent === 'council-judge' && judgeWish.typed);
  // Named mutants: DEFAULTRENDERABORTS (add `&& gate.toolsUnlisted` to the condition: only the old reasons fall back),
  // FALLBACKLOOPS (make this `if` a `while`: a refusal that persists without the tree would restart again and again).
  if (gate.error && defaulted && !judgeTypedRefusal && !signalled()) {
    const reason = refusalReason(gate);
    // A server started with the tree's council agents is closed before the no-tree start. These restarts and the #322
    // throw paths, all through releaseServer, are the only pre-launch close sites besides run.js's finalize (no leg
    // exists yet). Named mutant RESTARTLEAKSSERVER: delete the releaseRunServer line in releaseServer. The second
    // start's record replaces the first's (never a closed goPid beside a later failure): releaseServer drops the
    // first's from run.json.
    await releaseAttempt(gate);
    dropDefaultTree(o);
    // Fix round 1 (minor 1): the run ends with no copy, and the copy-skipped record says why; a judge drop is moot.
    delete o.treeJudgesSkipped; // in memory only: a judge drop is never in run.json when this branch runs
    skipReason = reason; // a typed-on judge run now refuses for want of a copy, naming this
    sink = degrade;
    gate = await prepare();
    own.cur = gate;
    if (!gate.error && !signalled()) {
      say(require('./tree-default-text').treeDefaultSkipped(reason));
      // #307 step 3b: the run.json twin of that notice (the reason as it is worded, one line). Named mutant FALLBACKUNRECORDED: delete the next two lines.
      o.treeSkipped = require('./tree-outcome').skipRecord(reason);
      try { require('./run-state').checkpoint(o.runDir, { treeSkipped: o.treeSkipped }); } catch { /* best effort, like the notice */ }
    }
  }
  if (gate.error) { o.judgeTree = false; } // fix round 1 (minor 3): a refused run never says its judges read
  for (const r of heldDegrades) { degrade.note(r); } // no restart: the first attempt stands, and so do its degrades
  // A2/C3: the copy is announced only now that the engine door has accepted it. Named mutant ANNOUNCEBEFOREDOOR lives in
  // cli-council-run-tree.js (print the notices before fn() again).
  if (!gate.error && !signalled() && o.tree && typeof o.tree.announce === 'function') { o.tree.announce(); }
  // #376: the run's one line about web search, once, only for a gate that passed. Named mutant "NOTICEBEFOREDOOR": drop `!gate.error &&`; reddens tests/council/web-search-default.test.js "a refused gate says nothing about search".
  const searchLine = !gate.error && !signalled() ? require('./seat-web-search').webSearchLine(o) : null;
  if (searchLine) { say(searchLine); }
  return { error: gate.error, sharedServer: gate.sharedServer };
}

module.exports = { seatToolsGate, TOOLS_UNLISTED_REASON };
