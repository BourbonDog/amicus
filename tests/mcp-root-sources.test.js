'use strict';
/**
 * A filesystem root (`/`, a drive root, a share root) never counts as a source for the MCP project rule or the
 * read rule (src/mcp-root-sources.js): not the folder the server was started in, AMICUS_PROJECT_DIR, an
 * AMICUS_PROJECT_ROOTS entry or a root the MCP client declared. It is judged on the physical path (a link to a
 * root is a root: shown by an injected realpath, POSIX and Windows rows on every runner). The server says so once
 * in its log and on the next tool result. With no project argument a server started in a filesystem root falls
 * back to the home folder, as it always did for `/`. Local temp trees; share roots are TEST-NET-1 text only.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { tempRoot } = require('./helpers/temp-root');
const { canonicalProjectPath } = require('../src/utils/project-path');

const BS = String.fromCharCode(92);
const sources = () => require('../src/mcp-root-sources');
const door = () => require('../src/mcp-path-door');
const notices = () => require('../src/mcp-pending-notices');

let root; let home; let tmp; let saved; let volume;
const mk = (...p) => { const d = path.join(...p); fs.mkdirSync(d, { recursive: true }); return d; };
beforeEach(() => {
  saved = { roots: process.env.AMICUS_PROJECT_ROOTS, dir: process.env.AMICUS_PROJECT_DIR };
  delete process.env.AMICUS_PROJECT_ROOTS; delete process.env.AMICUS_PROJECT_DIR;
  root = tempRoot('mcp-root-sources-');
  volume = path.parse(root).root;
  home = mk(root, 'home'); tmp = mk(root, 'tmp');
  jest.spyOn(os, 'homedir').mockReturnValue(home);
  jest.spyOn(os, 'tmpdir').mockReturnValue(tmp);
  door().setServerStartDir(mk(root, 'start'));
  sources().resetRootSourceNotes();
  notices().takeMcpNotices();
});
afterEach(() => {
  jest.restoreAllMocks();
  door().setServerStartDir(null);
  notices().takeMcpNotices();
  fs.rmSync(root, { recursive: true, force: true });
  for (const [k, v] of [['AMICUS_PROJECT_ROOTS', saved.roots], ['AMICUS_PROJECT_DIR', saved.dir]]) {
    if (v === undefined) { delete process.env[k]; } else { process.env[k] = v; }
  }
});

const resolve = async (project, server = null) => {
  try { return await require('../src/mcp-server').resolveProjectDir(project, server); } catch (e) { return `refused: ${e.message}`; }
};
const serverWith = (dir) => ({ server: { getClientCapabilities: () => ({ roots: {} }),
  listRoots: async () => ({ roots: [{ uri: require('url').pathToFileURL(dir).href }] }) } });
const REFUSED = /^refused: project is not inside a folder amicus accepts as a project over MCP/;
const ROOT_NOTICE = /is a filesystem root, so amicus does not count it as a folder that allows projects or file reads over MCP/;

describe('isFilesystemRoot, on the physical path', () => {
  const never = () => { throw new Error('realpath must not be asked'); };
  test.each([
    ['win32', `C:${BS}`], ['win32', 'C:/'], ['win32', `${BS}${BS}192.0.2.7${BS}share`], ['win32', `${BS}${BS}192.0.2.7${BS}share${BS}`],
    ['linux', '/'], ['darwin', '/'],
  ])('%s: %s is a root by its text (no realpath asked)', (platform, p) => {
    expect(sources().isFilesystemRoot(p, { platform, realpath: never })).toBe(true);
  });
  test.each([
    ['linux', '/srv/link', '/'], ['darwin', '/Users/me/link', '/'], ['win32', `D:${BS}link`, `D:${BS}`],
  ])('%s: %s is a root when its real path is %s', (platform, p, real) => {
    expect(sources().isFilesystemRoot(p, { platform, realpath: () => real })).toBe(true);
  });
  test.each([
    ['linux', '/srv/proj', '/srv/proj'], ['win32', `C:${BS}proj`, `C:${BS}proj`],
  ])('positive control, %s: %s is not a root', (platform, p, real) => {
    expect(sources().isFilesystemRoot(p, { platform, realpath: () => real })).toBe(false);
  });
  test('a path whose real path cannot be read is not called a root', () => {
    expect(sources().isFilesystemRoot('/srv/x', { platform: 'linux', realpath: () => { throw new Error('ENOENT'); } })).toBe(false);
  });
});

describe('the project rule: a filesystem-root source accepts nothing', () => {
  test('the server started in the volume root: a project elsewhere on the volume is refused', async () => {
    door().setServerStartDir(volume);
    const p = mk(root, 'elsewhere', 'proj');
    expect(await resolve(p)).toMatch(REFUSED);
    expect(door().mcpProjectRoots({})).not.toContain(volume);
  });
  test('AMICUS_PROJECT_DIR at the volume root is not a source', async () => {
    process.env.AMICUS_PROJECT_DIR = volume;
    expect(await resolve(mk(root, 'elsewhere'))).toMatch(REFUSED);
  });
  test('an AMICUS_PROJECT_ROOTS entry at the volume root is not a source', async () => {
    process.env.AMICUS_PROJECT_ROOTS = volume;
    expect(await resolve(mk(root, 'elsewhere'))).toMatch(REFUSED);
  });
  test('a client root at the volume root is not a source', async () => {
    expect(await resolve(mk(root, 'elsewhere'), serverWith(volume))).toMatch(REFUSED);
  });
  test('positive control: a project below an ordinary start folder is accepted', async () => {
    const p = mk(root, 'start', 'proj');
    expect(await resolve(p)).toBe(canonicalProjectPath(p));
  });
  test('a project in the temp folder is still accepted', async () => {
    door().setServerStartDir(volume);
    const p = mk(tmp, 'proj');
    expect(await resolve(p)).toBe(canonicalProjectPath(p));
  });
});

describe('the read rule leaves a filesystem-root source out', () => {
  test('an AMICUS_PROJECT_ROOTS entry judged a root is not a read root; an ordinary one is', () => {
    const listed = mk(root, 'listed');
    process.env.AMICUS_PROJECT_ROOTS = listed;
    expect(door().mcpReadRoots({})).toContain(listed);
    jest.spyOn(sources(), 'isFilesystemRoot').mockImplementation((p) => p === listed);
    expect(door().mcpReadRoots({})).not.toContain(listed);
  });
  test('a client root judged a root is not a read root, and does not admit the project', () => {
    const client = mk(root, 'client');
    const project = mk(client, 'proj');
    expect(door().mcpReadRoots({ project, clientRoots: [client] })).toEqual(expect.arrayContaining([client, project]));
    jest.spyOn(sources(), 'isFilesystemRoot').mockImplementation((p) => p === client);
    const roots = door().mcpReadRoots({ project, clientRoots: [client] });
    expect(roots).not.toContain(client);
    expect(roots).not.toContain(project);
  });
  test('the start folder judged a root does not admit the project as a read root', () => {
    const project = mk(root, 'start', 'proj');
    expect(door().mcpReadRoots({ project })).toContain(project);
    jest.spyOn(sources(), 'isFilesystemRoot').mockImplementation((p) => p === path.join(root, 'start'));
    expect(door().mcpReadRoots({ project })).not.toContain(project);
  });
});

describe('said once: in the log and on the next tool result', () => {
  test('one log line and one queued notice, naming the source; a second call adds neither', async () => {
    const warn = jest.spyOn(require('../src/utils/logger').logger, 'warn').mockImplementation(() => {});
    door().setServerStartDir(volume);
    await resolve(mk(root, 'elsewhere'));
    await resolve(mk(root, 'elsewhere2'));
    expect(warn.mock.calls.filter((c) => /filesystem root/.test(c[0]))).toHaveLength(1);
    const queued = notices().takeMcpNotices();
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatch(ROOT_NOTICE);
    expect(queued[0]).toMatch(/^Notice: the folder the MCP server was started in \(/);
  });
  test('withMcpNotices appends the queued notice to the next result once', () => {
    notices().queueMcpNotice('Notice: x');
    const r = notices().withMcpNotices({ content: [{ type: 'text', text: 'a' }] });
    expect(r.content.map((c) => c.text)).toEqual(['a', 'Notice: x']);
    expect(notices().withMcpNotices({ content: [] }).content).toEqual([]);
  });
  test('the tool registration appends the queued notices to every result', () => {
    const text = fs.readFileSync(path.join(__dirname, '..', 'src', 'mcp-server.js'), 'utf8');
    expect(text).toMatch(/withMcpNotices\(withClientRootNotice\(await handlers\[tool\.name\]/);
  });
});

describe('no project argument: a server started in a filesystem root falls back to the home folder', () => {
  test.each([['the volume root of the temp folder', () => volume]])('%s', (_label, cwdOf) => {
    const originalCwd = process.cwd;
    const cwd = cwdOf();
    process.cwd = () => cwd;
    try {
      expect(require('../src/mcp-server').getProjectDir()).toBe(canonicalProjectPath(home));
    } finally { process.cwd = originalCwd; }
  });
});
