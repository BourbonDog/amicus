'use strict';
/**
 * A path is judged by its LENGTH, by text, before any walk or filesystem call (src/utils/path-length.js):
 * one longer than the platform can open (PATH_MAX 4096 bytes on Linux, 1024 on macOS and the BSDs,
 * 32,767 UTF-16 units on Windows; 255 per name everywhere) is refused by the text gate every door uses
 * (root-gate.js :: passesRootGate, project-root-allowlist.js :: passesPathTextRule), and an MCP path
 * argument gets a fixed sentence that never repeats the value. Rows inject the platform, so the Linux and
 * macOS bounds are proven on every runner. The resolver's walk does linear text work per path.
 */
const os = require('os');
const path = require('path');
const { installFsTouchSpy } = require('./helpers/fs-touch-spy');

const lengthMod = () => require('../src/utils/path-length');
const BS = String.fromCharCode(92);

/** A path of `total` units on `platform`, every name `name` units long (the last one shorter). */
function longPath(platform, total, name = 200) {
  const root = platform === 'win32' ? `C:${BS}` : '/';
  const sep = platform === 'win32' ? BS : '/';
  let p = root;
  while (p.length < total) {
    const room = total - p.length - (p.endsWith(sep) ? 0 : 1);
    if (room <= 0) { break; }
    p += (p.endsWith(sep) ? '' : sep) + 'a'.repeat(Math.min(name, room));
  }
  return p;
}

describe('pathTextTooLong: the platform limits, by text', () => {
  test.each([
    ['win32', 32767], ['linux', 4096], ['darwin', 1024], ['freebsd', 1024],
  ])('%s: a path of exactly %i units passes; one unit more is refused', (platform, limit) => {
    const { pathTextTooLong } = lengthMod();
    const at = longPath(platform, limit);
    expect(at.length).toBe(limit);
    expect(pathTextTooLong(at, platform)).toBe(false);
    expect(pathTextTooLong(`${at}b`, platform)).toBe(true);
  });

  test.each(['win32', 'linux', 'darwin'])('%s: a name of 255 units passes; 256 is refused', (platform) => {
    const { pathTextTooLong } = lengthMod();
    const sep = platform === 'win32' ? BS : '/';
    const root = platform === 'win32' ? `C:${BS}` : '/';
    expect(pathTextTooLong(`${root}x${sep}${'n'.repeat(255)}`, platform)).toBe(false);
    expect(pathTextTooLong(`${root}x${sep}${'n'.repeat(256)}`, platform)).toBe(true);
  });

  test.each(['linux', 'darwin', 'win32'])('%s: a name is counted in UTF-16 units (HFS+, NTFS and ntfs3 allow 255 of them), so 255 accented letters pass', (platform) => {
    const { pathTextTooLong } = lengthMod();
    const sep = platform === 'win32' ? BS : '/';
    const head = platform === 'win32' ? `C:${BS}x${BS}` : '/x/';
    expect(pathTextTooLong(`${head}${String.fromCharCode(0xe9).repeat(255)}`, platform)).toBe(false); // 510 bytes
    expect(pathTextTooLong(`${head}${String.fromCharCode(0xe9).repeat(256)}`, platform)).toBe(true);
    expect(sep).toBeTruthy();
  });

  test('POSIX counts bytes for the whole path too: 3,000 units of two-byte letters are over 4096 bytes', () => {
    const { pathTextTooLong } = lengthMod();
    const name = String.fromCharCode(0xe9).repeat(100); // 200 bytes
    const p = `/${Array(30).fill(name).join('/')}`; // 3,030 units, 6,030 bytes
    expect(p.length).toBeLessThan(4096);
    expect(pathTextTooLong(p, 'linux')).toBe(true);
    expect(pathTextTooLong(p.slice(0, 1500), 'linux')).toBe(false);
  });

  test('Windows judges a name split by either separator', () => {
    const { pathTextTooLong } = lengthMod();
    expect(pathTextTooLong(`C:${BS}x/${'n'.repeat(256)}`, 'win32')).toBe(true);
  });

  test('anything that is not a string is not judged here', () => {
    expect(lengthMod().pathTextTooLong(undefined, 'linux')).toBe(false);
  });
});

describe('the text gate every door uses refuses a path that is too long', () => {
  test.each(['win32', 'linux', 'darwin'])('%s: passesRootGate', (platform) => {
    const { passesRootGate } = require('../src/utils/root-gate');
    const { limitsFor } = lengthMod();
    const base = platform === 'win32' ? `C:${BS}proj` : '/proj';
    expect(passesRootGate(base, longPath(platform, limitsFor(platform).path), platform)).toBe(true);
    expect(passesRootGate(base, longPath(platform, limitsFor(platform).path + 1), platform)).toBe(false);
  });

  test('passesPathTextRule refuses a local path that is too long, and keeps one at the limit', () => {
    const { passesPathTextRule } = require('../src/project-root-allowlist');
    const { limitsFor } = lengthMod();
    const p = process.platform;
    expect(passesPathTextRule(longPath(p, limitsFor(p).path), [], p)).toBe(true);
    expect(passesPathTextRule(longPath(p, limitsFor(p).path + 1), [], p)).toBe(false);
  });

  test('the resolver refuses it before any filesystem call', () => {
    const R = require('../src/utils/fence-resolver');
    const calls = [];
    const record = (k) => () => { calls.push(k); const e = new Error('x'); e.code = 'ENOENT'; throw e; };
    const fs = { realpathSync: record('realpath'), lstatSync: record('lstat'), readlinkSync: record('readlink'), readdirSync: record('readdir') };
    const o = R.resolverOptions({ fs, platform: 'linux', memo: null });
    const r = R.resolvePhysical('/proj', longPath('linux', 5000), { ...o, trustedRoots: false });
    expect(r).toMatchObject({ ok: false, reason: 'escapes' });
    expect(calls).toEqual([]);
  });
});

describe('an MCP path argument that is too long', () => {
  const limit = () => lengthMod().limitsFor(process.platform).path;
  const tooLong = () => `${longPath(process.platform, limit() + 10, 50)}${path.sep}MARKER`;

  test('agentPath refuses it with a fixed sentence, no filesystem call, and no echo', () => {
    const { agentPath } = require('../src/mcp-path-door');
    const spy = installFsTouchSpy(['']);
    let d;
    try { d = agentPath(tooLong(), { label: 'briefingFile' }); } finally { spy.uninstall(); }
    expect(spy.touches).toEqual([]);
    expect(d.ok).toBe(false);
    expect(d.message).toMatch(/^briefingFile is longer than any path this system can open/);
    expect(d.message).not.toContain('MARKER');
  });

  test('judgeMcpProject refuses it the same way', () => {
    const { judgeMcpProject } = require('../src/mcp-path-door');
    const d = judgeMcpProject(tooLong());
    expect(d.ok).toBe(false);
    expect(d.message).toMatch(/^project is longer than any path this system can open/);
    expect(d.message).not.toContain('MARKER');
  });

  test('mcpPathArgsError names the argument and not the value', () => {
    const { mcpPathArgsError } = require('../src/mcp-path-args');
    const msg = mcpPathArgsError({ briefingFile: tooLong() }, os.tmpdir());
    expect(msg).toMatch(/^briefingFile is longer than any path this system can open/);
    expect(msg).not.toContain('MARKER');
  });

  test('positive control: a short path inside the temp folder is still judged on its merits (missing, not too long)', () => {
    const { agentPath } = require('../src/mcp-path-door');
    const d = agentPath(path.join(os.tmpdir(), 'amicus-path-length-absent', 'brief.md'), { label: 'briefingFile' });
    expect(d.ok).toBe(false);
    expect(d.message).not.toMatch(/longer than any path/);
  });
});

describe('the walk does linear text work per refusal; existing components cost one step each', () => {
  test('a Windows path at the limit with sixteen thousand names is judged quickly', () => {
    const R = require('../src/utils/fence-resolver');
    const enoent = () => { const e = new Error('x'); e.code = 'ENOENT'; throw e; };
    const fs = { realpathSync: enoent, lstatSync: enoent, readlinkSync: enoent, readdirSync: () => [] };
    const target = longPath('win32', 32767, 1);
    const o = R.resolverOptions({ fs, platform: 'win32', memo: null });
    const t0 = Date.now();
    const r = R.resolvePhysical(`C:${BS}proj`, target, { ...o, trustedRoots: false });
    expect(Date.now() - t0).toBeLessThan(1500);
    expect(r).toMatchObject({ ok: true, exists: false });
  });
  test('a Windows path of 2,000 EXISTING folders is walked within a bound (each step works on the path so far)', () => {
    // Measured on the development machine (model fs, string work only): 2,000 folders 148 ms, 4,000 536 ms,
    // 8,000 2.1 s, 16,000 8.8 s: quadratic in the depth of a tree that really exists, as each lstat is of the
    // whole path so far. The bound here is set so a regression to a higher order of growth shows.
    const R = require('../src/utils/fence-resolver');
    const fs = {
      realpathSync: (p) => p,
      lstatSync: () => ({ isSymbolicLink: () => false }),
      readlinkSync: () => { throw Object.assign(new Error('x'), { code: 'EINVAL' }); },
      readdirSync: () => [{ name: 'a', isSymbolicLink: () => false }],
    };
    const target = `C:${BS}${Array(2000).fill('a').join(BS)}`;
    const o = R.resolverOptions({ fs, platform: 'win32', memo: null });
    const t0 = Date.now();
    const r = R.resolvePhysical(`C:${BS}`, target, { ...o, trustedRoots: false });
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(r).toMatchObject({ ok: true, exists: true });
  });
});
