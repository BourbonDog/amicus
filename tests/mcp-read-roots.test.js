'use strict';
/**
 * Where a file the MCP server reads on an agent's word may lie (src/mcp-path-door.js :: mcpReadRoots, the one
 * root policy for these reads): briefingFile, claudeReviewFile, a pack given as a path, and a template path
 * named inside a pack must lie, by PHYSICAL path, inside the call's project folder, a root the MCP client
 * declared, a folder listed in AMICUS_PROJECT_ROOTS, or the operating system's temp folder. The home folder
 * as such is not one of them; when the project IS the home folder (or holds it), the project does not count
 * (only temp, client roots and listed roots do). Below the root no link is followed, temp included.
 *
 * Everything lives in a local temp tree with an injected home and temp folder; file names are decoys.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { tempRoot } = require('./helpers/temp-root');
const { installDecoySpy } = require('./helpers/fs-decoy-spy');

const DIR_LINK = process.platform === 'win32' ? 'junction' : 'dir';
let root; let home; let project; let tmp; let saved; const links = [];
const write = (p, text = 'a briefing') => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); return p; };
beforeEach(() => {
  saved = { roots: process.env.AMICUS_PROJECT_ROOTS, dir: process.env.AMICUS_PROJECT_DIR };
  delete process.env.AMICUS_PROJECT_ROOTS; delete process.env.AMICUS_PROJECT_DIR;
  root = tempRoot('mcp-read-roots-');
  home = path.join(root, 'home');
  project = path.join(home, 'proj');
  tmp = path.join(root, 'tmp');
  for (const d of [project, tmp]) { fs.mkdirSync(d, { recursive: true }); }
  jest.spyOn(os, 'homedir').mockReturnValue(home);
  jest.spyOn(os, 'tmpdir').mockReturnValue(tmp);
  process.env.AMICUS_PROJECT_DIR = project; // the host pins the project: it counts (the N1 rows below remove this)
});
afterEach(() => {
  jest.restoreAllMocks();
  require('../src/mcp-path-door').setServerStartDir(null);
  while (links.length) { try { fs.unlinkSync(links.pop()); } catch { /* gone */ } }
  fs.rmSync(root, { recursive: true, force: true });
  for (const [k, v] of [['AMICUS_PROJECT_ROOTS', saved.roots], ['AMICUS_PROJECT_DIR', saved.dir]]) {
    if (v === undefined) { delete process.env[k]; } else { process.env[k] = v; }
  }
});

const helpers = (calls = [], clientRoots) => ({ spawnFn: (a) => { calls.push(a); }, clientName: 'cowork', clientRoots,
  autoOpen: { decide: () => false, launch: () => {} } });
const run = (input, proj = project, clientRoots) => require('../src/mcp-council-run').handleCouncilRunTool(
  { models: ['gemini', 'gpt'], ...input }, proj, helpers([], clientRoots));
/** Run with a briefing whose text is unique; the briefing.md the run dir got (proof the file was READ and spawned), or the refusal. */
async function briefed(file, proj = project, clientRoots) {
  const text = `brief ${Math.random()}`;
  write(file, text);
  const calls = [];
  const res = await require('../src/mcp-council-run').handleCouncilRunTool({ models: ['gemini', 'gpt'], briefingFile: file }, proj, helpers(calls, clientRoots));
  if (!calls.length) { return `refused: ${res.content[0].text}`; }
  const got = fs.readFileSync(path.join(calls[0][calls[0].indexOf('--out-dir') + 1], 'briefing.md'), 'utf-8');
  return got === text ? 'read' : `read other text: ${got}`;
}
const OUTSIDE_REFUSED = /^refused: briefingFile is not inside a folder amicus reads over MCP/;
const OUTSIDE = /^briefingFile is not inside a folder amicus reads over MCP: it must be in a folder the MCP client opened, a folder listed in AMICUS_PROJECT_ROOTS, or the temp folder/;

describe('refused: the home folder is not a read root', () => {
  test('a file directly under home', async () => {
    const res = await run({ briefingFile: write(path.join(home, 'notes.md')) });
    expect(res.content[0].text).toMatch(OUTSIDE);
  });
  test('a file in a home subfolder (an .ssh-style decoy)', async () => {
    const f = write(path.join(home, '.decoy-ssh', 'id_decoy'), 'not a key');
    const spy = installDecoySpy([path.dirname(f)]);
    let res;
    try { res = await run({ briefingFile: f }); } finally { spy.uninstall(); }
    expect(res.content[0].text).toMatch(OUTSIDE);
    expect(spy.touches).toEqual([]); // refused before the folder is looked at
  });
  test('claudeReviewFile and a pack path under home, too', async () => {
    const brief = write(path.join(project, 'b.md'));
    const r1 = await run({ briefingFile: brief, claudeReviewFile: write(path.join(home, 'r.md')) });
    expect(r1.content[0].text).toMatch(/^claudeReviewFile is not inside a folder amicus reads over MCP/);
    const r2 = await run({ briefingFile: brief, pack: write(path.join(home, 'p.json'), '{}') });
    expect(r2.content[0].text).toMatch(/^pack is not inside a folder amicus reads over MCP/);
  });
});

describe('allowed: project, client root, AMICUS_PROJECT_ROOTS, temp', () => {
  test('the project, when it lies in AMICUS_PROJECT_DIR', async () => { expect(await briefed(path.join(project, 'docs', 'b.md'))).toBe('read'); });
  test('a root the MCP client declared', async () => {
    const client = path.join(root, 'client');
    expect(await briefed(path.join(client, 'b.md'), project, [client])).toBe('read');
  });
  test('a folder listed in AMICUS_PROJECT_ROOTS', async () => {
    process.env.AMICUS_PROJECT_ROOTS = path.join(root, 'listed');
    expect(await briefed(path.join(root, 'listed', 'b.md'))).toBe('read');
  });
  test('the temp folder', async () => { expect(await briefed(path.join(tmp, 'b.md'))).toBe('read'); });
  test('the client root reaches the door through the MCP server (amicus_start, a pack path)', async () => {
    const client = path.join(root, 'client');
    const pk = write(path.join(client, 'p.json'), '{ not json');
    const server = { server: { getClientCapabilities: () => ({ roots: {} }), listRoots: async () => ({ roots: [{ uri: require('url').pathToFileURL(client).href }] }) } };
    const res = await require('../src/mcp-server').handlers.amicus_start({ pack: pk, prompt: 'x', model: 'vendorx/a' }, project, server);
    expect(res.content[0].text).toMatch(/not valid JSON/); // read: the client root counted
  });
});

describe("N1: the call's project counts only at or below a source the agent cannot pick", () => {
  const door = () => require('../src/mcp-path-door');
  beforeEach(() => { delete process.env.AMICUS_PROJECT_DIR; });
  test('a project under home that lies under no source: a file inside it is refused, and not touched', async () => {
    const picked = path.join(home, '.decoy-aws');
    const f = write(path.join(picked, 'credentials-decoy'), 'not a secret');
    const spy = installDecoySpy([picked]);
    let res;
    try { res = await run({ briefingFile: f }, picked, []); } finally { spy.uninstall(); }
    expect(res.content[0].text).toMatch(OUTSIDE);
    expect(spy.touches).toEqual([]);
  });
  test('the client declares no roots and nothing else is set: the project does not count', async () => {
    expect(await briefed(path.join(project, 'b.md'), project, [])).toMatch(OUTSIDE_REFUSED);
  });
  test('the project lies below a root the client declared', async () => {
    expect(await briefed(path.join(project, 'b.md'), project, [home + path.sep + 'proj'])).toBe('read');
  });
  test('the project lies below AMICUS_PROJECT_DIR', async () => {
    process.env.AMICUS_PROJECT_DIR = home + path.sep + 'proj';
    expect(await briefed(path.join(project, 'sub', 'b.md'), project)).toBe('read');
  });
  test('the project lies below the folder the server was started in', async () => {
    door().setServerStartDir(project);
    expect(await briefed(path.join(project, 'b.md'), project)).toBe('read');
  });
  test('the project lies below an AMICUS_PROJECT_ROOTS entry', async () => {
    process.env.AMICUS_PROJECT_ROOTS = project;
    expect(await briefed(path.join(project, 'b.md'), project)).toBe('read');
  });
  test('temp still counts', async () => { expect(await briefed(path.join(tmp, 'b.md'), project)).toBe('read'); });
  test('a server started in the home folder does not make a project under home count', async () => {
    door().setServerStartDir(home);
    expect(await briefed(path.join(project, 'b.md'), project)).toMatch(OUTSIDE_REFUSED);
  });
  test('AMICUS_PROJECT_DIR set to the home folder does not count either', async () => {
    process.env.AMICUS_PROJECT_DIR = home;
    expect(await briefed(path.join(project, 'b.md'), project)).toMatch(OUTSIDE_REFUSED);
  });
});

describe('the project IS the home folder', () => {
  test('a file under home is refused even though it is "inside the project"; temp still counts', async () => {
    const r1 = await run({ briefingFile: write(path.join(home, 'notes.md')) }, home);
    expect(r1.content[0].text).toMatch(OUTSIDE);
    expect(await briefed(path.join(tmp, 'b.md'), home)).toBe('read');
  });
  test('a project that holds the home folder does not count either', async () => {
    const r = await run({ briefingFile: write(path.join(home, 'notes.md')) }, root);
    expect(r.content[0].text).toMatch(OUTSIDE);
  });
});

describe('a client root or listed root that is, or holds, the home folder does not count (and the refusal says so)', () => {
  const DROPPED = /A client root or AMICUS_PROJECT_ROOTS entry that is, or holds, the home folder does not count\./;
  test('a client root that IS the home folder', async () => {
    const r = await run({ briefingFile: write(path.join(home, 'notes.md')) }, project, [home]);
    expect(r.content[0].text).toMatch(OUTSIDE);
    expect(r.content[0].text).toMatch(DROPPED);
  });
  test('an AMICUS_PROJECT_ROOTS entry that holds the home folder', async () => {
    process.env.AMICUS_PROJECT_ROOTS = root;
    const r = await run({ briefingFile: write(path.join(home, 'notes.md')) });
    expect(r.content[0].text).toMatch(OUTSIDE);
    expect(r.content[0].text).toMatch(DROPPED);
  });
  test('control: an ordinary refusal does not carry that sentence', async () => {
    const r = await run({ briefingFile: write(path.join(home, 'notes.md')) });
    expect(r.content[0].text).not.toMatch(DROPPED);
  });
});

describe('the home check fails closed', () => {
  test("when the home folder's real path cannot be read, a project does not count as a read root", async () => {
    os.homedir.mockReturnValue(path.join(root, 'no-such-home'));
    expect(await briefed(path.join(project, 'b.md'))).toMatch(OUTSIDE_REFUSED);
  });
});

describe('temp under home (as on Windows)', () => {
  beforeEach(() => { tmp = path.join(home, 'AppData', 'Local', 'Temp'); fs.mkdirSync(tmp, { recursive: true }); os.tmpdir.mockReturnValue(tmp); });
  test('allowing temp does not allow the rest of home', async () => {
    expect(await briefed(path.join(tmp, 'b.md'))).toBe('read');
    expect((await run({ briefingFile: write(path.join(home, 'AppData', 'notes.md')) })).content[0].text).toMatch(OUTSIDE);
  });
  test('a link below temp is still refused, and its target is not touched', async () => {
    const secret = write(path.join(home, '.decoy-ssh', 'id_decoy'), 'not a key');
    fs.symlinkSync(path.dirname(secret), path.join(tmp, 'lnk'), DIR_LINK); links.push(path.join(tmp, 'lnk'));
    const spy = installDecoySpy([path.dirname(secret)]);
    let res;
    try { res = await run({ briefingFile: path.join(tmp, 'lnk', 'id_decoy') }); } finally { spy.uninstall(); }
    expect(res.content[0].text).toMatch(/^briefingFile goes through a link/);
    expect(spy.touches).toEqual([]);
  });
});

describe('a template path named inside a pack goes through the same door (I1)', () => {
  const pack = (template) => ({ schemaVersion: 1, type: 'pack', name: 'tpl-review', version: '1.0.0', kind: 'council',
    description: 'x', bench: ['vendorx/model-a', 'vendorx/model-b'], chair: 'vendorx/pack-chair', critic: null, lenses: null,
    options: {}, briefing: { template } });
  const packFile = (template) => write(path.join(project, 'packs', 'tpl-review.json'), JSON.stringify(pack(template)));
  test('a template under home (outside every read root) is refused, and never read', async () => {
    const tpl = write(path.join(home, '.decoy-ssh', 'tpl.md'), 'secret {{prompt}}');
    const spy = installDecoySpy([path.dirname(tpl)]);
    let res;
    try { res = await run({ briefingFile: write(path.join(project, 'b.md')), pack: packFile(tpl), models: undefined }); } finally { spy.uninstall(); }
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toMatch(/briefing\.template is not inside a folder amicus reads over MCP/);
    expect(res.content[0].text).not.toContain('decoy');
    expect(spy.touches).toEqual([]);
  });
  test('a template reached through a link inside the project is refused, and its target is not touched', async () => {
    const real = write(path.join(root, 'elsewhere', 'tpl.md'), 'x {{prompt}}');
    fs.symlinkSync(path.dirname(real), path.join(project, 'tl'), DIR_LINK); links.push(path.join(project, 'tl'));
    const spy = installDecoySpy([path.dirname(real)]);
    let res;
    try { res = await run({ briefingFile: write(path.join(project, 'b.md')), pack: packFile(path.join(project, 'tl', 'tpl.md')), models: undefined }); } finally { spy.uninstall(); }
    expect(res.content[0].text).toMatch(/briefing\.template goes through a link/);
    expect(spy.touches).toEqual([]);
  });
  const foldsCase = process.platform === 'win32' || process.platform === 'darwin' ? test : test.skip;
  foldsCase('the template is read only at the spelling the door returned (validation and rendering)', async () => {
    write(path.join(project, 'tpl', 'review.md'), 'WRAPPED: {{prompt}}');
    const reads = jest.spyOn(fs, 'readFileSync');
    await require('../src/mcp-council-run').handleCouncilRunTool(
      { briefingFile: write(path.join(project, 'b.md'), 'the ask'), pack: packFile(path.join(project, 'TPL', 'REVIEW.MD')) }, project, helpers());
    const named = [...new Set(reads.mock.calls.map(([p]) => String(p)).filter((p) => /review\.md$/i.test(p)))];
    expect(named).toEqual([path.join(project, 'tpl', 'review.md')]);
  });
  test('when the first read of the pack fails, the pack is not read a second time (its template would go unjudged)', () => {
    const tpl = write(path.join(home, '.decoy-ssh', 'tpl.md'), 'secret {{prompt}}');
    const pk = packFile(tpl);
    jest.spyOn(require('../src/pack/pack-store'), 'readPack').mockReturnValueOnce({ error: 'Error: cannot read pack (EBUSY)' });
    const input = { briefingFile: 'b.md' };
    const r = require('../src/mcp-pack-apply').applyPackForMcp({ toolName: 'amicus_council_run', packRef: pk, expectedKind: 'council', input,
      paramMap: require('../src/mcp-council-pack-map').COUNCIL_PACK_PARAM_MAP, readRoots: require('../src/mcp-path-door').mcpReadRoots({ project }) });
    expect(r.error && r.error.code).toBe('PACK_NOT_FOUND');
    expect(input.template).toBeUndefined();
  });
  test('control: a template inside the project is applied', async () => {
    const tpl = write(path.join(project, 'tpl', 'review.md'), 'WRAPPED: {{prompt}}');
    const calls = [];
    const res = await require('../src/mcp-council-run').handleCouncilRunTool(
      { briefingFile: write(path.join(project, 'b.md'), 'the ask'), pack: packFile(tpl) }, project, helpers(calls));
    expect(res.isError).toBeUndefined();
    const runDir = calls[0][calls[0].indexOf('--out-dir') + 1];
    expect(fs.readFileSync(path.join(runDir, 'briefing.md'), 'utf-8')).toBe('WRAPPED: the ask');
  });
});

describe('a project below a legitimate source that leads out through a link does not count', () => {
  test('<start folder>/lnk -> a folder under home: the project door refuses it on its physical target, and the read door does not count the target either', async () => {
    delete process.env.AMICUS_PROJECT_DIR;
    const start = path.join(root, 'start'); fs.mkdirSync(start);
    const secret = path.join(home, '.decoy-ssh');
    write(path.join(secret, 'id_decoy'), 'not a key');
    fs.symlinkSync(secret, path.join(start, 'lnk'), DIR_LINK); links.push(path.join(start, 'lnk'));
    require('../src/mcp-path-door').setServerStartDir(start);
    // 1. The project door follows the link (its target is local) and judges the PHYSICAL target: under no source, refused.
    let err = null;
    try { await require('../src/mcp-server').resolveProjectDir(path.join(start, 'lnk'), null); } catch (e) { err = e; }
    expect(err && err.message).toMatch(/^project is not inside a folder amicus accepts as a project over MCP/);
    // 2. Handed the target itself as the call's project, the read door does not count it: the start folder lies above the
    //    link, not above the target, so a file there is refused and never touched.
    const spy = installDecoySpy([secret]);
    let res;
    try { res = await run({ briefingFile: path.join(secret, 'id_decoy') }, secret, []); } finally { spy.uninstall(); }
    expect(res.content[0].text).toMatch(OUTSIDE);
    expect(spy.touches).toEqual([]);
  });
});
