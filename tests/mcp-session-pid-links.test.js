'use strict';
/**
 * The MCP server's own session paths follow the lane's two rules:
 * - a pid read from a session's metadata.json is never signalled: amicus_abort signals only the pid in
 *   the user-level process record (utils/abort-signal.js) and, with none, says so with the CLI's fixed
 *   sentence (SENTENCES.none) when the file names a pid; amicus_status probes it only when it is a valid shape, else reads no pid;
 * - a `.claude` or sessions dir that is itself a link is never followed: getSessionDir and the
 *   session path resolver refuse it, and amicus_list does not list through it.
 * process.kill is a recording mock in every test; no real process is signalled.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { tempRoot } = require('./helpers/temp-root'); // canonical temp roots (8.3 names expanded)

jest.mock('../src/utils/logger', () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));

const { handlers } = require('../src/mcp-server');
const LEGACY = require('../src/utils/abort-signal').SENTENCES.none;
const { plantRecord } = require('./helpers/process-record');
const { getSessionDir } = require('../src/session-manager');
const { safeSessionDir } = require('../src/utils/session-path');

const DIR_LINK = process.platform === 'win32' ? 'junction' : 'dir';
let root; let project; let killSpy;
beforeEach(() => {
  process.env.AMICUS_ABORT_GRACE_MS = '20';
  killSpy = jest.spyOn(process, 'kill').mockImplementation(() => true);
  root = tempRoot('mcp-pid-links-');
  project = path.join(root, 'proj');
  fs.mkdirSync(project);
});
afterEach(async () => {
  await new Promise((r) => setTimeout(r, 300)); // fire-and-forget aborts finish against the mock
  jest.restoreAllMocks(); // killSpy, and the text-gate spy the linked-sessions tests install
  delete process.env.AMICUS_ABORT_GRACE_MS;
  fs.rmSync(root, { recursive: true, force: true });
});
function writeSession(taskId, meta) {
  const dir = path.join(project, '.claude', 'amicus_sessions', taskId);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'metadata.json'), JSON.stringify({ taskId, ...meta }));
}
const parse = (res) => JSON.parse(res.content[0].text);

describe('amicus_abort: a metadata.json pid with no record is reported with the CLI sentence and never signalled', () => {
  test.each([[-1], [1], [process.pid]])('single session, pid %p', async (pid) => {
    writeSession('beefb0b1', { status: 'running', pid });
    const body = parse(await handlers.amicus_abort({ taskId: 'beefb0b1' }, project));
    expect(body.status).toBe('aborted');
    expect(body.notice).toBe(pid > 1 ? LEGACY : undefined); // a value that is no pid shape says nothing about a process
    await new Promise((r) => setTimeout(r, 300));
    expect(killSpy).not.toHaveBeenCalled();
  });

  test('wave, pid -1', async () => {
    writeSession('beefb0b2', { status: 'running', type: 'wave', legs: [], pid: -1 });
    const body = parse(await handlers.amicus_abort({ taskId: 'beefb0b2' }, project));
    expect(body.notice).toBeUndefined(); // -1 is no pid shape
    await new Promise((r) => setTimeout(r, 300));
    expect(killSpy.mock.calls.filter(([p]) => p === -1)).toEqual([]);
  });

  test('a recorded pid carries no notice', async () => {
    writeSession('beefb0b3', { status: 'running', pid: 54321 });
    plantRecord(project, 'session', 'beefb0b3', 54321);
    const body = parse(await handlers.amicus_abort({ taskId: 'beefb0b3' }, project));
    expect('notice' in body).toBe(false);
  });
});

describe('amicus_status: an unusable metadata.json pid is not probed (it reads as no pid)', () => {
  test.each([[-1], [1]])('single session, pid %p: no probe, still running', async (pid) => {
    writeSession('beefb0c1', { status: 'running', pid, headless: true });
    await handlers.amicus_status({ taskId: 'beefb0c1' }, project);
    expect(killSpy).not.toHaveBeenCalled();
    const meta = JSON.parse(fs.readFileSync(path.join(project, '.claude', 'amicus_sessions', 'beefb0c1', 'metadata.json'), 'utf-8'));
    expect(meta.status).toBe('running');
  });

  test('wave, pid -1: no probe', async () => {
    writeSession('beefb0c2', { status: 'running', type: 'wave', legs: [], pid: -1 });
    await handlers.amicus_status({ taskId: 'beefb0c2' }, project);
    expect(killSpy).not.toHaveBeenCalled();
  });

  test('this process\'s own pid may be probed (signal 0 delivers nothing): probed, still running', async () => {
    writeSession('beefb0c4', { status: 'running', pid: process.pid, headless: true });
    await handlers.amicus_status({ taskId: 'beefb0c4' }, project);
    expect(killSpy.mock.calls).toEqual([[process.pid, 0]]);
  });

  test('an ordinary pid is still probed (unchanged)', async () => {
    writeSession('beefb0c3', { status: 'running', pid: 54321, headless: true });
    await handlers.amicus_status({ taskId: 'beefb0c3' }, project);
    expect(killSpy).toHaveBeenCalledWith(54321, 0);
  });
});

// A link to a LOCAL directory is followed (tests/session-dir-links.test.js); a link whose target is a
// network path is refused. On every platform: a real link (a junction on Windows, a symlink elsewhere)
// to a LOCAL decoy directory that the text gate is made to judge as a network path
// (tests/helpers/hostile-tree.js :: markRemote), so no network-shaped string reaches a filesystem call.
describe('a .claude or sessions dir linked to a network path is never followed by the MCP session paths', () => {
  function linkSessions() {
    const decoy = path.join(root, 'decoy');
    fs.mkdirSync(path.join(decoy, 'beefb0d1'), { recursive: true });
    fs.writeFileSync(path.join(decoy, 'beefb0d1', 'metadata.json'), JSON.stringify({ taskId: 'beefb0d1', status: 'complete' }));
    fs.mkdirSync(path.join(project, '.claude'));
    fs.symlinkSync(decoy, path.join(project, '.claude', 'amicus_sessions'), DIR_LINK);
    require('./helpers/hostile-tree').markRemote([decoy]);
  }
  const LINKED = /^The project's \.claude[\\/]amicus_sessions is a link to a network, device or unreadable location, which amicus does not follow\. Replace it with a real directory, or with a link to a local one\.$/;

  test('getSessionDir and safeSessionDir refuse it, naming the entry', () => {
    linkSessions();
    expect(() => getSessionDir(project, 'beefb0d1')).toThrow(LINKED);
    expect(() => safeSessionDir(project, 'beefb0d1')).toThrow(LINKED);
  });

  test('amicus_list lists nothing through it, and nothing under it is read', async () => {
    linkSessions();
    const reads = jest.spyOn(fs, 'readFileSync');
    const lists = jest.spyOn(fs, 'readdirSync');
    const exists = jest.spyOn(fs, 'existsSync');
    const res = await handlers.amicus_list({}, project);
    const under = (s) => s.mock.calls.filter(([p]) => String(p).startsWith(path.join(project, '.claude', 'amicus_sessions')));
    expect(res.content[0].text).toBe('No amicus sessions found.');
    expect(under(reads)).toEqual([]);
    expect(under(lists)).toEqual([]);
    expect(under(exists)).toEqual([]); // existsSync on the linked dir would follow it
  });

  test('amicus_status on a session behind the link is an error, and nothing under it is read', async () => {
    linkSessions();
    const reads = jest.spyOn(fs, 'readFileSync');
    let res;
    try { res = await handlers.amicus_status({ taskId: 'beefb0d1' }, project); } catch (e) { res = { thrown: e.message }; }
    expect(reads.mock.calls.filter(([p]) => String(p).includes('amicus_sessions'))).toEqual([]);
    expect(JSON.stringify(res)).not.toContain('"status":"complete"');
  });

  test('an ordinary sessions dir is unchanged', () => {
    expect(getSessionDir(project, 'beefb0e1')).toBe(path.join(project, '.claude', 'amicus_sessions', 'beefb0e1'));
  });
});
