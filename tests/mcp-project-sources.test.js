'use strict';
/**
 * Over MCP, an agent-supplied `project` is accepted only when its PHYSICAL path equals or lies below a root
 * the MCP client declared, AMICUS_PROJECT_DIR, the folder the server was started in (captured once at
 * start, counted even when it is the home folder or holds it), an AMICUS_PROJECT_ROOTS entry, or the temp
 * folder (mcp-path-door.js :: mcpProjectRoots). The home folder as such is not one. With no `project`
 * argument the default chain (client root, AMICUS_PROJECT_DIR, the server's folder, the home fallback)
 * is unchanged. The read doors keep their own rule: on a server started in home, a project under home is
 * accepted as a project, but files in it are read only through temp, client roots or listed folders.
 * Local temp trees only, with an injected home and temp folder.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { tempRoot } = require('./helpers/temp-root');
const { canonicalProjectPath } = require('../src/utils/project-path');

let root; let home; let tmp; let saved;
const mk = (...p) => { const d = path.join(...p); fs.mkdirSync(d, { recursive: true }); return d; };
beforeEach(() => {
  saved = { roots: process.env.AMICUS_PROJECT_ROOTS, dir: process.env.AMICUS_PROJECT_DIR };
  delete process.env.AMICUS_PROJECT_ROOTS; delete process.env.AMICUS_PROJECT_DIR;
  root = tempRoot('mcp-project-sources-');
  home = mk(root, 'home'); tmp = mk(root, 'tmp');
  jest.spyOn(os, 'homedir').mockReturnValue(home);
  jest.spyOn(os, 'tmpdir').mockReturnValue(tmp);
  require('../src/mcp-path-door').setServerStartDir(mk(root, 'start'));
});
afterEach(() => {
  jest.restoreAllMocks();
  require('../src/mcp-path-door').setServerStartDir(null);
  fs.rmSync(root, { recursive: true, force: true });
  for (const [k, v] of [['AMICUS_PROJECT_ROOTS', saved.roots], ['AMICUS_PROJECT_DIR', saved.dir]]) {
    if (v === undefined) { delete process.env[k]; } else { process.env[k] = v; }
  }
});
const serverWith = (dir) => ({ server: { getClientCapabilities: () => ({ roots: dir ? {} : undefined }),
  listRoots: async () => ({ roots: dir ? [{ uri: require('url').pathToFileURL(dir).href }] : [] }) } });
const resolve = async (project, server = null) => {
  try { return await require('../src/mcp-server').resolveProjectDir(project, server); } catch (e) { return `refused: ${e.message}`; }
};
const REFUSED = /^refused: project is not inside a folder amicus accepts as a project over MCP: it must be in a folder the MCP client opened, the folder the server was started in, a folder listed in AMICUS_PROJECT_ROOTS/;

describe('refused: a project under home that lies under no source', () => {
  test('the client declares a root elsewhere, the server started elsewhere', async () => {
    const picked = mk(home, 'picked');
    const got = await resolve(picked, serverWith(mk(root, 'client')));
    expect(got).toMatch(REFUSED);
    expect(got).not.toContain('picked');
  });
  test('the client declares nothing, the server started elsewhere', async () => {
    expect(await resolve(mk(home, 'picked'), serverWith(null))).toMatch(REFUSED);
  });
  test('the home folder itself', async () => { expect(await resolve(home)).toMatch(REFUSED); });
});

describe('accepted: each source, and temp (at the physical path)', () => {
  test('below a root the client declared', async () => {
    const p = mk(root, 'client', 'proj');
    expect(await resolve(p, serverWith(path.join(root, 'client')))).toBe(canonicalProjectPath(p));
  });
  test('below AMICUS_PROJECT_DIR', async () => {
    process.env.AMICUS_PROJECT_DIR = mk(root, 'pinned');
    const p = mk(root, 'pinned', 'sub');
    expect(await resolve(p)).toBe(canonicalProjectPath(p));
  });
  test('below the folder the server was started in', async () => {
    const p = mk(root, 'start', 'proj');
    expect(await resolve(p)).toBe(canonicalProjectPath(p));
  });
  test('below an AMICUS_PROJECT_ROOTS entry', async () => {
    process.env.AMICUS_PROJECT_ROOTS = mk(root, 'listed');
    const p = mk(root, 'listed', 'proj');
    expect(await resolve(p)).toBe(canonicalProjectPath(p));
  });
  test('below the temp folder', async () => {
    const p = mk(tmp, 'proj');
    expect(await resolve(p)).toBe(canonicalProjectPath(p));
  });
  test('the server was started in the home folder: a project anywhere below home is accepted', async () => {
    require('../src/mcp-path-door').setServerStartDir(home);
    const p = mk(home, 'a', 'b');
    expect(await resolve(p)).toBe(canonicalProjectPath(p));
  });
});

test('on a server started in home, a project under home is accepted, but its files are read only through temp, client roots or listed folders', async () => {
  require('../src/mcp-path-door').setServerStartDir(home);
  const p = mk(home, 'proj');
  expect(await resolve(p)).toBe(canonicalProjectPath(p));
  fs.writeFileSync(path.join(p, 'b.md'), 'a briefing');
  fs.writeFileSync(path.join(tmp, 't.md'), 'a briefing');
  const run = (f) => require('../src/mcp-council-run').handleCouncilRunTool({ briefingFile: f, models: ['gemini', 'gpt'] }, p,
    { spawnFn: () => {}, clientName: 'cowork', autoOpen: { decide: () => false, launch: () => {} } });
  expect((await run(path.join(p, 'b.md'))).content[0].text).toMatch(/^briefingFile is not inside a folder amicus reads over MCP/);
  expect((await run(path.join(tmp, 't.md'))).content[0].text).not.toMatch(/not inside a folder/);
});

describe('no project argument: the default chain is unchanged', () => {
  test('the client root', async () => {
    const c = mk(root, 'client');
    expect(await resolve(undefined, serverWith(c))).toBe(canonicalProjectPath(c));
  });
  test('AMICUS_PROJECT_DIR', async () => {
    process.env.AMICUS_PROJECT_DIR = mk(home, 'pinned-anywhere');
    expect(await resolve(undefined)).toBe(canonicalProjectPath(process.env.AMICUS_PROJECT_DIR));
  });
  test("the server's folder (its cwd)", async () => {
    expect(await resolve(undefined)).toBe(canonicalProjectPath(process.cwd()));
  });
  test('the home fallback store when the cwd is the filesystem root', async () => {
    jest.spyOn(process, 'cwd').mockReturnValue('/');
    expect(require('../src/mcp-server').getProjectDir(undefined)).toBe(canonicalProjectPath(home));
  });
});
