/**
 * The engine start's visible preparation (BACKLOG B-CL-32 (a)): opencode-client.js :: startServer awaits
 * prepareBeforeEngineStart once, after its engine-binary check and before the engine starts.
 *
 * Each line engine-prepare.js :: prepareEngine notifies is written as `Notice: <line>\n` to stderr, once per
 * distinct line per process, and to logger.warn every time (the pattern of
 * project-config-trust.js :: reportTrustProblem; the logger's default level is `error`, so the stderr
 * line is the one a person sees). Never throws and never rejects: a failed preparation, a dead stderr or a
 * dead logger never blocks an engine start (the engine then installs its plugin itself).
 */
'use strict';

const surfaced = new Set();

function report(line) {
  const text = `Notice: ${line}`;
  try { require('./logger').logger.warn(text); } catch { /* logging never blocks an engine start */ }
  if (!surfaced.has(line)) {
    surfaced.add(line);
    try { process.stderr.write(`${text}\n`); } catch { /* a dead stderr never blocks an engine start */ }
  }
}

/**
 * @param {{prepare?: (opts: {notify: (line: string) => void}) => Promise<unknown>}} [opts] `prepare` is the
 *   test seam (startServer's options._prepareEngine); the default is engine-prepare.js :: prepareEngine.
 * @returns {Promise<void>}
 */
async function prepareBeforeEngineStart({ prepare } = {}) {
  try {
    const run = prepare || require('./engine-prepare').prepareEngine;
    await run({ notify: report });
  } catch { /* an engine start never fails on its preparation */ }
}

/** Test seam: forget which lines this process has printed. */
function _resetForTests() { surfaced.clear(); }

module.exports = { prepareBeforeEngineStart, _resetForTests };
