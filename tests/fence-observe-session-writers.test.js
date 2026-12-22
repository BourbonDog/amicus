'use strict';
/**
 * The writers into an EXISTING session directory obey the resolver's rule (src/utils/fence-resolver.js,
 * contract point 4) for the files they write there, observed on a REAL tree with every filesystem call
 * watched (tests/helpers/hostile-tree.js :: defineFenceObservation): a link at the MCP server's child log
 * (debug.log), at the conversation mirror file (conversation.jsonl), at the summary or at the session lock
 * is never written through, and the decoy behind it is left as it was.
 *
 * Entry points: MCP `amicus_resume` (the session door, then the child log opened through
 * utils/run-file-write.js), and the writers a CLI resume runs after its door: the conversation mirror's
 * append (conversation-mirror.js :: logMessage), the summary write (session-utils.js :: finalizeSession)
 * and the session lock (utils/session-lock.js :: acquireLock). The temp-file-and-rename writers
 * (metadata.json, progress.json) are covered in tests/session-dir-writers.test.js. Nothing is launched:
 * child_process is a recording spy that starts nothing. A FILE link needs symlink privilege on Windows;
 * where it cannot be made those rows are listed as skipped by name, and tests/session-dir-writers.test.js
 * covers the same writers with a model filesystem on every platform.
 */
const path = require('path');
const { defineFenceObservation } = require('./helpers/hostile-tree');

jest.mock('child_process', () => {
  const refuse = (name) => () => { throw new Error(`REFUSED child_process.${name}`); };
  return {
    spawn: () => ({ pid: undefined, unref: () => {}, on: () => {}, once: () => {} }),
    spawnSync: refuse('spawnSync'), exec: refuse('exec'), execSync: refuse('execSync'),
    execFile: refuse('execFile'), execFileSync: refuse('execFileSync'), fork: refuse('fork'),
  };
});

const src = (m) => require(path.join('..', 'src', m));
const S1 = (p) => path.join(p, '.claude', 'amicus_sessions', 's1');
const both = (n) => [`s1 ${n}`, `s1 ${n} (a directory link)`];

defineFenceObservation('observe-sess-writers-', [
  ['MCP amicus_resume: the child debug.log', both('debug.log'), (p) => src('mcp-server').handlers.amicus_resume({ taskId: 's1' }, p, null), 'refused'],
  ['the conversation mirror append (conversation.jsonl)', both('conversation.jsonl'),
    (p) => src('sidecar/conversation-mirror').logMessage(path.join(S1(p), 'conversation.jsonl'), { role: 'user', content: 'x' }), 'refused'],
  ['resume: the summary write (finalizeSession)', both('summary.md'),
    (p) => src('sidecar/session-utils').finalizeSession(S1(p), 'the summary', p, { taskId: 's1', createdAt: '2026-12-03T00:00:00.000Z' }, { status: 'complete' }),
    'refused'],
  ['resume: the session lock', both('session.lock'), (p) => {
    const lock = src('utils/session-lock');
    lock.acquireLock(S1(p), 'headless');
    lock.releaseLock(S1(p)); // where nothing was refused (the control): stops the refresh timer
  }, 'refused'],
]);
