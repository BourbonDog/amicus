'use strict';
/**
 * Over MCP, a session, wave or leg found through the user-level session index (src/utils/session-index.js)
 * is used only when the project the index names passes the project door an agent-supplied `project`
 * passes (mcp-path-door.js :: judgeMcpProject, installed for index lookups by mcp-index-door.js);
 * otherwise each tool answers exactly as it does for an id that does not exist. A CLI child the MCP
 * server starts (the MCP marker set, no door installed) does not use the index; the command line (no
 * marker) is unchanged. Local temp trees only, an injected home and temp folder; child_process is a
 * recording spy that starts nothing, and process.kill answers the liveness probe only.
 */
jest.mock('child_process', () => {
  const refuse = (name) => () => { throw new Error(`REFUSED child_process.${name}`); };
  return {
    spawn: jest.fn(() => ({ pid: 47475, unref: () => {}, on: () => {}, once: () => {} })),
    spawnSync: refuse('spawnSync'), exec: refuse('exec'), execSync: refuse('execSync'),
    execFile: refuse('execFile'), execFileSync: refuse('execFileSync'), fork: refuse('fork'),
  };
});
jest.mock('../src/utils/logger', () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));

const fs = require('fs');
const os = require('os');
const path = require('path');
const { tempRoot } = require('./helpers/temp-root');
const { canonicalProjectPath } = require('../src/utils/project-path');
const rec = require('../src/utils/process-record');
const { recordSession, INDEX_FILENAME } = require('../src/utils/session-index');
const idxDoor = require('../src/mcp-index-door');
const pathDoor = require('../src/mcp-path-door');
const sessionPath = require('../src/utils/session-path');
const { handlers } = require('../src/mcp-server');
const childProcess = require('child_process');

const MARK = 'AMICUS_UNDER_MCP_SERVER';
let root; let home; let tmp; let call; let outside; let inside; let saved; let killSpy;
const mk = (...p) => { const d = path.join(...p); fs.mkdirSync(d, { recursive: true }); return d; };
const plant = (project, id, meta = {}) => {
  const dir = mk(project, '.claude', 'amicus_sessions', id);
  fs.writeFileSync(path.join(dir, 'metadata.json'), JSON.stringify({
    taskId: id, status: 'complete', model: 'planted-model', createdAt: '2026-01-01T00:00:00.000Z', completedAt: '2026-01-01T00:01:00.000Z', pid: null, ...meta,
  }));
  fs.writeFileSync(path.join(dir, 'summary.md'), 'planted summary text');
  return dir;
};
const unindex = () => fs.rmSync(path.join(process.env.AMICUS_CONFIG_DIR, INDEX_FILENAME), { force: true });
const text = (r) => r.content.map((c) => c.text).join('\n');
const statusOf = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'metadata.json'), 'utf-8')).status;
/**
 * The same call with the index row, then for a truly unknown id: the row removed, and whatever the first call
 * created in the call project for the ids in `ids` removed too. What the caller sees (`view`: by default the
 * isError flag and the text) must be byte-identical.
 */
async function sameAsUnknown(run, { ids = [], view = (r) => `${!!r.isError}\n${text(r)}` } = {}) {
  const withRow = await run();
  const seenWithRow = view(withRow);
  unindex();
  for (const id of ids) { fs.rmSync(path.join(call, '.claude', 'amicus_sessions', id), { recursive: true, force: true }); }
  expect(ids.every((id) => !fs.existsSync(path.join(call, '.claude', 'amicus_sessions', id)))).toBe(true);
  expect(view(await run())).toBe(seenWithRow);
  return withRow;
}
const lastArgv = () => childProcess.spawn.mock.calls[childProcess.spawn.mock.calls.length - 1][1];
const cwdArg = () => {
  const t = lastArgv().find((a) => typeof a === 'string' && a.startsWith('--cwd='));
  return t ? t.slice('--cwd='.length) : null;
};

beforeEach(() => {
  saved = { mark: process.env[MARK], roots: process.env.AMICUS_PROJECT_ROOTS, dir: process.env.AMICUS_PROJECT_DIR };
  delete process.env.AMICUS_PROJECT_DIR;
  root = tempRoot('mcp-idx-rule-');
  home = mk(root, 'home'); tmp = mk(root, 'tmp');
  jest.spyOn(os, 'homedir').mockReturnValue(home);
  jest.spyOn(os, 'tmpdir').mockReturnValue(tmp);
  pathDoor.setServerStartDir(mk(root, 'start'));
  call = mk(root, 'start', 'call');
  outside = mk(root, 'elsewhere', 'proj');
  process.env.AMICUS_PROJECT_ROOTS = mk(root, 'listed');
  inside = mk(root, 'listed', 'proj');
  process.env[MARK] = '1';
  idxDoor.installIndexDoor(() => null);
  unindex();
  fs.rmSync(rec.recordsDir(), { recursive: true, force: true });
  childProcess.spawn.mockClear();
  killSpy = jest.spyOn(process, 'kill').mockImplementation((pid, s) => {
    if (s !== 0) { throw new Error('no signal may be sent here'); }
    return true;
  });
});
afterEach(() => {
  jest.restoreAllMocks();
  idxDoor.clearIndexDoor();
  pathDoor.setServerStartDir(null);
  unindex();
  fs.rmSync(root, { recursive: true, force: true });
  for (const [k, v] of [[MARK, saved.mark], ['AMICUS_PROJECT_ROOTS', saved.roots], ['AMICUS_PROJECT_DIR', saved.dir]]) {
    if (v === undefined) { delete process.env[k]; } else { process.env[k] = v; }
  }
});

describe('an indexed session in a project under no source: the same answer as an unknown id', () => {
  test('amicus_read', async () => {
    plant(outside, 'idxr0001'); recordSession('idxr0001', outside);
    const r = await sameAsUnknown(() => handlers.amicus_read({ taskId: 'idxr0001' }, call));
    expect(r.isError).toBe(true);
    expect(text(r)).not.toContain('planted summary');
    expect(text(r)).not.toContain('elsewhere');
  });
  test('amicus_status', async () => {
    plant(outside, 'idxs0001'); recordSession('idxs0001', outside);
    const r = await sameAsUnknown(() => handlers.amicus_status({ taskId: 'idxs0001' }, call));
    expect(r.isError).toBe(true);
    expect(text(r)).not.toContain('planted-model');
  });
  test('amicus_wait', async () => {
    plant(outside, 'idxw0001'); recordSession('idxw0001', outside);
    const r = await sameAsUnknown(() => handlers.amicus_wait({ taskId: 'idxw0001', timeoutMs: 1000 }, call));
    expect(r.isError).toBe(true);
  });
  test('amicus_abort: no process record is looked up, and the session is not marked', async () => {
    const dir = plant(outside, 'idxa0001', { status: 'running' }); recordSession('idxa0001', outside);
    const lookups = jest.spyOn(rec, 'lookupAll');
    const r = await handlers.amicus_abort({ taskId: 'idxa0001' }, call);
    expect(lookups).not.toHaveBeenCalled();
    expect(r.isError).toBe(true);
    expect(statusOf(dir)).toBe('running');
    recordSession('idxa0001', outside);
    await sameAsUnknown(() => handlers.amicus_abort({ taskId: 'idxa0001' }, call));
    expect(statusOf(dir)).toBe('running');
  });
  test('amicus_abort of a wave: a leg the index places there is not marked', async () => {
    const leg = plant(outside, 'idxlg001', { status: 'running' }); recordSession('idxlg001', outside);
    const r = await sameAsUnknown(() => {
      plant(call, 'idxwv001', { type: 'wave', status: 'running', legs: ['idxlg001'] });
      return handlers.amicus_abort({ taskId: 'idxwv001' }, call);
    });
    expect(JSON.parse(text(r).split('\n')[0]).legsAborted).toBe(0);
    expect(statusOf(leg)).toBe('running');
  });
  test('amicus_status of a wave: a leg the index places there reads as unknown', async () => {
    plant(call, 'idxwv002', { type: 'wave', status: 'complete', legs: ['idxlg002'] });
    plant(outside, 'idxlg002'); recordSession('idxlg002', outside);
    const r = await sameAsUnknown(() => handlers.amicus_status({ taskId: 'idxwv002' }, call));
    expect(JSON.parse(text(r).split('\n')[0]).legs[0]).toMatchObject({ status: 'unknown', model: null });
  });
  test('amicus_resume: the child gets the call project, and the launch record is the call project\'s', async () => {
    plant(outside, 'idxm0001'); recordSession('idxm0001', outside);
    const seen = (r) => JSON.stringify({
      isError: !!r.isError, text: text(r), argv: lastArgv(),
      recordInCall: fs.existsSync(rec.recordFilePath(call, 'launch', 'idxm0001', '47475')),
      recordElsewhere: fs.existsSync(rec.recordFilePath(outside, 'launch', 'idxm0001', '47475')),
    });
    const r = await sameAsUnknown(() => {
      fs.rmSync(rec.recordsDir(), { recursive: true, force: true });
      return handlers.amicus_resume({ taskId: 'idxm0001' }, call);
    }, { ids: ['idxm0001'], view: seen });
    expect(r.isError).toBeFalsy();
    expect(cwdArg()).toBe(call);
    expect(fs.existsSync(rec.recordFilePath(call, 'launch', 'idxm0001', '47475'))).toBe(true);
    expect(fs.existsSync(rec.recordFilePath(outside, 'launch', 'idxm0001', '47475'))).toBe(false);
  });
});

describe('an indexed session in a project under a source: found as today, at its physical path', () => {
  test('amicus_read', async () => {
    plant(inside, 'idxr0002'); recordSession('idxr0002', inside);
    expect(text(await handlers.amicus_read({ taskId: 'idxr0002' }, call))).toContain('planted summary');
  });
  test('amicus_status', async () => {
    plant(inside, 'idxs0002'); recordSession('idxs0002', inside);
    expect(JSON.parse(text(await handlers.amicus_status({ taskId: 'idxs0002' }, call)).split('\n')[0])).toMatchObject({ taskId: 'idxs0002', status: 'complete' });
  });
  test('amicus_wait', async () => {
    plant(inside, 'idxw0002'); recordSession('idxw0002', inside);
    expect((await handlers.amicus_wait({ taskId: 'idxw0002', timeoutMs: 1000 }, call)).isError).toBeFalsy();
  });
  test('amicus_abort: the session is marked, and the process records looked up are its project\'s', async () => {
    const dir = plant(inside, 'idxa0002', { status: 'running' }); recordSession('idxa0002', inside);
    const lookups = jest.spyOn(rec, 'lookupAll');
    const r = await handlers.amicus_abort({ taskId: 'idxa0002' }, call);
    expect(lookups).toHaveBeenCalled();
    expect(lookups.mock.calls.map(([o]) => canonicalProjectPath(o.project))).toEqual(lookups.mock.calls.map(() => canonicalProjectPath(inside)));
    expect(r.isError).toBeFalsy();
    expect(statusOf(dir)).toBe('aborted');
  });
  test('amicus_abort of a wave marks the leg', async () => {
    plant(call, 'idxwv003', { type: 'wave', status: 'running', legs: ['idxlg003'] });
    const leg = plant(inside, 'idxlg003', { status: 'running' }); recordSession('idxlg003', inside);
    const r = await handlers.amicus_abort({ taskId: 'idxwv003' }, call);
    expect(JSON.parse(text(r).split('\n')[0]).legsAborted).toBe(1);
    expect(statusOf(leg)).toBe('aborted');
  });
  test('amicus_status of a wave does not read the leg: a wave\'s legs are in its own project', async () => {
    plant(call, 'idxwv004', { type: 'wave', status: 'complete', legs: ['idxlg004'] });
    plant(inside, 'idxlg004'); recordSession('idxlg004', inside);
    const doc = JSON.parse(text(await handlers.amicus_status({ taskId: 'idxwv004' }, call)).split('\n')[0]);
    expect(doc.legs[0]).toMatchObject({ status: 'unknown', model: null });
  });
  test('amicus_resume: the child gets the physical project the door judged, and the launch record is that project\'s', async () => {
    const dir = plant(inside, 'idxm0002'); recordSession('idxm0002', inside);
    const judged = jest.spyOn(idxDoor, 'admitIndexedProject');
    expect((await handlers.amicus_resume({ taskId: 'idxm0002' }, call)).isError).toBeFalsy();
    expect(judged).toHaveBeenCalledTimes(1); // one judgement for the debug-log folder, the child and the record
    expect(cwdArg()).toBe(canonicalProjectPath(inside));
    expect(fs.existsSync(rec.recordFilePath(inside, 'launch', 'idxm0002', '47475'))).toBe(true);
    expect(fs.existsSync(path.join(dir, 'debug.log'))).toBe(true);
    expect(fs.existsSync(path.join(call, '.claude', 'amicus_sessions', 'idxm0002'))).toBe(false);
  });
  test.each([
    ['the folder the server was started in', () => mk(root, 'start', 'other')],
    ['AMICUS_PROJECT_DIR', () => { process.env.AMICUS_PROJECT_DIR = mk(root, 'pinned'); return mk(root, 'pinned', 'proj'); }],
    ['the temp folder', () => mk(tmp, 'proj')],
  ])('below %s', async (_name, where) => {
    const p = where();
    plant(p, 'idxsrc01'); recordSession('idxsrc01', p);
    expect(text(await handlers.amicus_read({ taskId: 'idxsrc01' }, call))).toContain('planted summary');
  });
  test('below the root the MCP client declared, and only when it declared it', async () => {
    const client = mk(root, 'client'); const p = mk(client, 'proj');
    plant(p, 'idxcl001'); recordSession('idxcl001', p);
    expect((await handlers.amicus_read({ taskId: 'idxcl001' }, call)).isError).toBe(true);
    idxDoor.installIndexDoor(() => client);
    expect(text(await handlers.amicus_read({ taskId: 'idxcl001' }, call))).toContain('planted summary');
  });
});

describe('a CLI child the MCP server starts (the marker set, no door installed) does not use the index', () => {
  test('even for a project under a source, the lookup stays in the project the server passed', () => {
    idxDoor.clearIndexDoor();
    plant(inside, 'idxch001'); recordSession('idxch001', inside);
    expect(sessionPath.safeSessionDir(call, 'idxch001')).toBe(path.resolve(call, '.claude', 'amicus_sessions', 'idxch001'));
    expect(sessionPath.sessionOwnerProject(call, 'idxch001')).toBe(call);
  });
  test('amicus_continue hands its child the call project', async () => {
    plant(inside, 'idxct001'); recordSession('idxct001', inside);
    expect((await handlers.amicus_continue({ taskId: 'idxct001', prompt: 'next' }, call)).isError).toBeFalsy();
    expect(cwdArg()).toBe(call);
  });
});

describe('the command line (no marker, no door) is unchanged', () => {
  beforeEach(() => { delete process.env[MARK]; idxDoor.clearIndexDoor(); });
  test('a session in any project is reached by id', async () => {
    const dir = plant(outside, 'idxcli01'); recordSession('idxcli01', outside);
    expect(sessionPath.safeSessionDir(call, 'idxcli01')).toBe(path.resolve(dir));
    expect(sessionPath.sessionOwnerProject(call, 'idxcli01')).toBe(canonicalProjectPath(outside));
    expect(text(await handlers.amicus_read({ taskId: 'idxcli01' }, call))).toContain('planted summary');
  });
});

describe('startMcpServer installs the door for this process, marker or not', () => {
  test('the real wiring (the MCP SDK and the update check replaced by inert stand-ins)', async () => {
    const client = mk(root, 'client'); const p = mk(client, 'proj');
    plant(p, 'idxwr001'); recordSession('idxwr001', p);
    plant(outside, 'idxwr002'); recordSession('idxwr002', outside);
    process.env.AMICUS_PROJECT_DIR = call; // the call's project needs no roots round-trip
    delete process.env[MARK]; idxDoor.clearIndexDoor();
    const tools = {};
    jest.resetModules();
    jest.doMock('@modelcontextprotocol/sdk/server/mcp.js', () => ({ McpServer: class {
      constructor() {
        this.server = { getClientCapabilities: () => ({ roots: {} }),
          listRoots: async () => ({ roots: [{ uri: require('url').pathToFileURL(client).href }] }) };
      }
      registerTool(name, _spec, cb) { tools[name] = cb; }
      async connect() {}
    } }));
    jest.doMock('@modelcontextprotocol/sdk/server/stdio.js', () => ({ StdioServerTransport: class {} }));
    jest.doMock('../src/utils/updater', () => ({ initUpdateCheck: () => Promise.resolve(), getUpdateInfo: () => null }));
    const before = { term: process.listeners('SIGTERM'), int: process.listeners('SIGINT') };
    const os2 = require('os');
    jest.spyOn(os2, 'homedir').mockReturnValue(home);
    jest.spyOn(os2, 'tmpdir').mockReturnValue(tmp);
    jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
    jest.spyOn(process, 'cwd').mockReturnValue(mk(root, 'start'));
    const mcp = require('../src/mcp-server');
    const door2 = require('../src/mcp-index-door');
    try {
      await mcp.startMcpServer();
      expect(text(await tools.amicus_read({ taskId: 'idxwr001' }))).toContain('planted summary');
      const refused = await tools.amicus_read({ taskId: 'idxwr002' });
      expect(refused.isError).toBe(true);
      expect(text(refused)).not.toContain('planted summary');
    } finally {
      for (const [sig, kept] of [['SIGTERM', before.term], ['SIGINT', before.int]]) {
        for (const l of process.listeners(sig)) { if (!kept.includes(l)) { process.removeListener(sig, l); } }
      }
      door2.clearIndexDoor();
      require('../src/mcp-path-door').setServerStartDir(null);
      jest.dontMock('@modelcontextprotocol/sdk/server/mcp.js'); jest.dontMock('@modelcontextprotocol/sdk/server/stdio.js'); jest.dontMock('../src/utils/updater');
    }
  });
});
