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
});
afterEach(() => {
  jest.restoreAllMocks();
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
const OUTSIDE = /^briefingFile is not inside a folder amicus reads over MCP \(the project, a root the MCP client declared, a folder listed in AMICUS_PROJECT_ROOTS, or the temp folder\)/;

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
  const ok = (res) => expect(res.content[0].text).not.toMatch(/not inside a folder|goes through a link|Failed|Error/);
  test('the project', async () => { ok(await run({ briefingFile: write(path.join(project, 'docs', 'b.md')) })); });
  test('a root the MCP client declared', async () => {
    const client = path.join(root, 'client');
    ok(await run({ briefingFile: write(path.join(client, 'b.md')) }, project, [client]));
  });
  test('a folder listed in AMICUS_PROJECT_ROOTS', async () => {
    process.env.AMICUS_PROJECT_ROOTS = path.join(root, 'listed');
    ok(await run({ briefingFile: write(path.join(root, 'listed', 'b.md')) }));
  });
  test('the temp folder', async () => { ok(await run({ briefingFile: write(path.join(tmp, 'b.md')) })); });
  test('the client root reaches the door through the MCP server (amicus_start, a pack path)', async () => {
    const client = path.join(root, 'client');
    const pk = write(path.join(client, 'p.json'), '{ not json');
    const server = { server: { getClientCapabilities: () => ({ roots: {} }), listRoots: async () => ({ roots: [{ uri: require('url').pathToFileURL(client).href }] }) } };
    const res = await require('../src/mcp-server').handlers.amicus_start({ pack: pk, prompt: 'x', model: 'vendorx/a' }, project, server);
    expect(res.content[0].text).toMatch(/not valid JSON/); // read: the client root counted
  });
});

describe('the project IS the home folder', () => {
  test('a file under home is refused even though it is "inside the project"; temp still counts', async () => {
    const r1 = await run({ briefingFile: write(path.join(home, 'notes.md')) }, home);
    expect(r1.content[0].text).toMatch(OUTSIDE);
    const r2 = await run({ briefingFile: write(path.join(tmp, 'b.md')) }, home);
    expect(r2.content[0].text).not.toMatch(/not inside a folder/);
  });
  test('a project that holds the home folder does not count either', async () => {
    const r = await run({ briefingFile: write(path.join(home, 'notes.md')) }, root);
    expect(r.content[0].text).toMatch(OUTSIDE);
  });
});

describe('temp under home (as on Windows)', () => {
  beforeEach(() => { tmp = path.join(home, 'AppData', 'Local', 'Temp'); fs.mkdirSync(tmp, { recursive: true }); os.tmpdir.mockReturnValue(tmp); });
  test('allowing temp does not allow the rest of home', async () => {
    expect((await run({ briefingFile: write(path.join(tmp, 'b.md')) })).content[0].text).not.toMatch(/not inside a folder/);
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
