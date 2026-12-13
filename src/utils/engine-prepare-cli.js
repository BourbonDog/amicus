/**
 * The engine start's visible preparation (BACKLOG B-CL-32 (a)): opencode-client.js :: startServer awaits
 * prepareBeforeEngineStart once, after its engine-binary check and before the engine starts.
 *
 * Each line engine-prepare.js :: prepareEngine notifies is written as `Notice: <line>\n` to stderr, once per
 * distinct line per process, and to logger.warn every time (the pattern of
 * project-config-trust.js :: reportTrustProblem; the logger's default level is `error`, so the stderr
 * line is the one a person sees). Never throws and never rejects: a failed preparation, a dead stderr or a
 * dead logger never blocks an engine start (the engine then installs its plugin itself).
 *
 * While it prepares, a process told to end stops npm first (guardEndOfProcess): npm is a plain child, and
 * nothing else stops it when this process dies (an MCP amicus_abort signalling a CLI child, a SIGTERM, a SIGHUP).
 */
'use strict';

const surfaced = new Set();

/** The signals that end a process and can be caught. SIGKILL cannot be: npm then runs on, and its lock reads stale. */
const SIGNALS = ['SIGTERM', 'SIGINT', 'SIGHUP'];

/** The one guard while preparations overlap in this process (J2): { proc, users, remove }, or null. */
let shared = null;

/**
 * Listen, while a preparation runs, on each of SIGNALS (where the platform has it) and on `exit`; each calls
 * `abort` (engine-prepare.js :: abortPreparation, synchronous: npm's tree is stopped and its lock released
 * before it returns). For a signal the process had NO other listener for when ours was added, ours are then all
 * removed and the signal is raised again (proc.kill(proc.pid, sig)), so the process ends as it would have; when
 * another listener exists (a council run's, the MCP server's) the decision is left to it. Preparations that
 * overlap (two engine starts at once) share ONE guard, added by the first and removed when the last settles, so
 * one guard never counts another as "another listener" and swallows the re-raise; the first one's `abort` serves.
 * @param {NodeJS.Process|import('events').EventEmitter & {pid: number, kill: Function}} proc
 * @param {() => void} abort
 * @returns {() => void} this preparation's release (once); the last one removes every listener
 */
function guardEndOfProcess(proc, abort) {
  if (!shared || shared.proc !== proc) { shared = listenFor(proc, abort); }
  const g = shared;
  g.users += 1;
  let released = false;
  return () => {
    if (released) { return; }
    released = true;
    g.users -= 1;
    if (g.users === 0) { g.remove(); }
  };
}

function listenFor(proc, abort) {
  const added = [];
  const g = { proc, users: 0, remove: null };
  const remove = () => {
    for (const [event, fn] of added.splice(0)) { proc.removeListener(event, fn); }
    if (shared === g) { shared = null; }
  };
  g.remove = remove;
  const stop = () => { try { abort(); } catch { /* the process ends anyway */ } };
  const listen = (event, fn) => { try { proc.on(event, fn); added.push([event, fn]); } catch { /* not on this platform */ } };
  for (const sig of SIGNALS) {
    const alone = proc.listenerCount(sig) === 0;
    listen(sig, () => {
      stop();
      if (alone) { remove(); try { proc.kill(proc.pid, sig); } catch { /* the process ends anyway */ } }
    });
  }
  listen('exit', stop);
  return g;
}

function report(line) {
  const text = `Notice: ${line}`;
  try { require('./logger').logger.warn(text); } catch { /* logging never blocks an engine start */ }
  if (!surfaced.has(line)) {
    surfaced.add(line);
    try { process.stderr.write(`${text}\n`); } catch { /* a dead stderr never blocks an engine start */ }
  }
}

/**
 * @param {{prepare?: (opts: {notify: (line: string) => void}) => Promise<unknown>, proc?: object, abort?: () => void}} [opts]
 *   `prepare` is the test seam (startServer's options._prepareEngine); the default is engine-prepare.js ::
 *   prepareEngine. `proc` (default: process) and `abort` (default: engine-prepare.js :: abortPreparation) are
 *   guardEndOfProcess's seams.
 * @returns {Promise<void>}
 */
async function prepareBeforeEngineStart({ prepare, proc = process, abort } = {}) {
  let unguard = () => {};
  try {
    unguard = guardEndOfProcess(proc, abort || (() => require('./engine-prepare').abortPreparation()));
    const run = prepare || require('./engine-prepare').prepareEngine;
    await run({ notify: report });
  } catch { /* an engine start never fails on its preparation */ } finally {
    unguard();
  }
}

/** Test seam: forget which lines this process has printed, and any guard left behind. */
function _resetForTests() {
  surfaced.clear();
  shared = null;
}

module.exports = { prepareBeforeEngineStart, _resetForTests };
