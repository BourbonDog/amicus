'use strict';
/**
 * `amicus doctor`'s metadata-tmp sweep (and its `--fix` deletes), resume's drift check and session reads
 * and writes, continue's session read, `abort --all`, the result rebuild and the fanout retry plan obey
 * the resolver's rule (src/utils/fence-resolver.js: read its contract), observed on a REAL tree with
 * every filesystem call watched (tests/helpers/hostile-tree.js :: defineFenceObservation): no link below
 * the sessions dir is listed, walked, read, written or deleted through; a link on the way, or on the way
 * to a `filesRead` entry, is followed only to a local target and only through the physical path returned.
 *
 * Entry points, found by an uncapped grep on 01cdca74 (session-metadata-tmp-sweep.js, resume.js,
 * continue.js, cli-handlers-abort.js, result-schema-rebuild.js, fanout-retry.js). None launches a model:
 * the resume and continue rows call the session readers and writers those commands run before any
 * launch. No planted record carries a pid. doctor reads process.cwd(), which each row points at the
 * planted project.
 */
const path = require('path');
const { defineFenceObservation } = require('./helpers/hostile-tree');

const src = (m) => require(path.join('..', 'src', m));
/** Run fn with process.cwd() answering `project` (doctor's sweep is cwd-scoped). */
const inCwd = (project, fn) => { jest.spyOn(process, 'cwd').mockReturnValue(project); return fn(); };
const sweep = () => src('utils/session-metadata-tmp-sweep');
const SESSION = ['.claude', 'sessions dir', 'session s1', 's1 metadata.json'];
const DOCTOR = ['.claude', 'sessions dir', 'leg l2', 'l2 subagents', 'l2 sub1', 'l2 tmp file (a directory link)'];
/** A read or write of one session by its id: the door refuses, and says why. */
const REFUSED = 'refused';

defineFenceObservation('observe-doctor-', [
  ['doctor: the metadata-tmp sweep lists', DOCTOR, (p) => inCwd(p, () => sweep().listSessionMetadataTmpFiles())],
  ['doctor --fix: the metadata-tmp sweep deletes', DOCTOR, (p) => inCwd(p, () => sweep().evaluateSessionMetadataTmpSweep({
    listSessionMetadataTmpFiles: sweep().listSessionMetadataTmpFiles, unlinkSessionMetadataTmp: sweep().unlinkSessionMetadataTmp,
    fix: true, now: () => Date.now() }))],
  ['doctor --fix: one named tmp file deleted', ['l2 subagents', 'l2 sub1', 'l2 tmp file (a directory link)'],
    (p) => inCwd(p, () => sweep().unlinkSessionMetadataTmp(path.join('l2', 'subagents', 'sub1', '.metadata.json.1.tmp'))), REFUSED],
  ['resume: the drift check', ['lib (a filesRead dir)', 'lib a.txt (a directory link)'], (p) => src('sidecar/resume').checkFileDrift(
    { filesRead: ['lib/a.txt'], completedAt: '2026-01-01T00:00:00.000Z' }, p)],
  ['resume: the session read', SESSION, (p) => {
    const dir = src('sidecar/session-utils').SessionPaths.resolveSessionDir(p, 's1');
    return [src('sidecar/resume').loadSessionMetadata(dir), src('sidecar/resume').loadInitialContext(dir)];
  }, REFUSED],
  ['resume: the session status write', SESSION,
    (p) => src('sidecar/resume').updateSessionStatus(src('sidecar/session-utils').SessionPaths.resolveSessionDir(p, 's1'), 'running'), REFUSED],
  ['continue: the previous session read', SESSION, (p) => src('sidecar/continue').loadPreviousSession('s1', p), REFUSED],
  ['CLI abort --all --json (marks every running session)', ['.claude', 'sessions dir', 'wave w2', 'leg l2'],
    (p) => src('cli-handlers-abort').handleAbort({ _: ['abort'], all: true, json: true, cwd: p })],
  ['the run result rebuilt from a session', SESSION, (p) => src('utils/result-schema-rebuild').buildRunResultFromSession(p, 's1'), REFUSED],
  ['the wave result rebuilt from a session', ['wave w2', 'leg l2'], (p) => src('utils/result-schema-rebuild').buildWaveResultFromSession(p, 'w2'), { 'wave w2': 'refused' }],
  ['the fanout retry plan of a wave', ['wave w2'], (p) => src('sidecar/fanout-retry').buildRetryPlan('w2', p), { 'wave w2': 'refused' }],
]);
