// tests/utils/engine-prepare-manifest.test.js
'use strict';

/**
 * src/utils/engine-prepare-manifest.js :: declarePlugin, on real temp folders: the plugin package is written
 * into the folder's package.json `dependencies` at an exact version, whatever else the file holds.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { declarePlugin, PLUGIN } = require('../../src/utils/engine-prepare-manifest');

const V = '1.18.15';
let tmp;
let file;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-prepare-manifest-'));
  file = path.join(tmp, 'package.json');
});
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

const read = () => fs.readFileSync(file, 'utf8');

test('PLUGIN is the engine plugin package', () => {
  expect(PLUGIN).toBe('@opencode-ai/plugin');
});

test('no package.json: writes {"dependencies":{"@opencode-ai/plugin":"1.18.15"}} and a newline', () => {
  expect(declarePlugin(tmp, V)).toEqual({ ok: true });
  expect(JSON.parse(read())).toEqual({ dependencies: { '@opencode-ai/plugin': V } });
  expect(read().endsWith('\n')).toBe(true);
  expect(fs.readdirSync(tmp)).toEqual(['package.json']);
});

test.each(['devDependencies', 'peerDependencies', 'optionalDependencies'])(
  'the plugin in %s moves to dependencies', (key) => {
    fs.writeFileSync(file, JSON.stringify({ [key]: { '@opencode-ai/plugin': '^1.0.0', other: '2.0.0' } }));
    expect(declarePlugin(tmp, V)).toEqual({ ok: true });
    const out = JSON.parse(read());
    expect(out.dependencies['@opencode-ai/plugin']).toBe(V);
    expect(out[key]).toEqual({ other: '2.0.0' });
  });

test('a range already in dependencies becomes the exact version', () => {
  fs.writeFileSync(file, JSON.stringify({ dependencies: { '@opencode-ai/plugin': '^1.18.0' } }));
  expect(declarePlugin(tmp, V)).toEqual({ ok: true });
  expect(JSON.parse(read()).dependencies['@opencode-ai/plugin']).toBe(V);
});

test.each(['    ', '\t'])('other keys, their order, indentation %j and the trailing newline are kept', (indent) => {
  const src = { name: 'x', version: '1.0.0', dependencies: { a: '1.0.0' }, scripts: { t: 'echo' } };
  fs.writeFileSync(file, JSON.stringify(src, null, indent) + '\n');
  expect(declarePlugin(tmp, V)).toEqual({ ok: true });
  const out = JSON.parse(read());
  expect(Object.keys(out)).toEqual(['name', 'version', 'dependencies', 'scripts']);
  expect(out.dependencies).toEqual({ a: '1.0.0', '@opencode-ai/plugin': V });
  expect(read()).toBe(JSON.stringify(out, null, indent) + '\n');
});

test('a BOM and CRLF line endings are read, and CRLF is kept on rewrite', () => {
  fs.writeFileSync(file, '\uFEFF{\r\n  "name": "x"\r\n}\r\n');
  expect(declarePlugin(tmp, V)).toEqual({ ok: true });
  const text = read();
  expect(text.startsWith('\uFEFF')).toBe(true);
  expect(/(^|[^\r])\n/.test(text)).toBe(false);
  expect(JSON.parse(text.slice(1))).toEqual({ name: 'x', dependencies: { '@opencode-ai/plugin': V } });
  expect(text.endsWith('\r\n')).toBe(true);
});

test('an unchanged file is not rewritten', () => {
  fs.writeFileSync(file, `{"dependencies":{"@opencode-ai/plugin":"${V}"}}`);
  const old = new Date(Date.now() - 3600 * 1000);
  fs.utimesSync(file, old, old);
  const before = fs.statSync(file).mtimeMs;
  expect(declarePlugin(tmp, V)).toEqual({ ok: true });
  expect(fs.statSync(file).mtimeMs).toBe(before);
});

test.each([
  ['{', 'is not valid JSON'],
  ['[]', 'is not a JSON object'],
  ['{"dependencies":"x"}', 'has a dependencies field that is not an object'],
])('refusal of %j names the file', (content, tail) => {
  fs.writeFileSync(file, content);
  expect(declarePlugin(tmp, V)).toEqual({ ok: false, cause: `the folder's package.json (${file}) ${tail}` });
  expect(read()).toBe(content);
});

test('a failed write names the error code', () => {
  const failing = { ...fs, renameSync: () => { throw Object.assign(new Error('x'), { code: 'EPERM' }); } };
  expect(declarePlugin(tmp, V, { fs: failing })).toEqual({
    ok: false, cause: `the folder's package.json (${file}) could not be written (EPERM)`,
  });
  expect(fs.readdirSync(tmp)).toEqual([]);
});

test('a package.json that cannot be read names the error code and is left alone', () => {
  const content = '{"name":"x"}';
  fs.writeFileSync(file, content);
  const writes = jest.fn();
  const failing = {
    ...fs,
    readFileSync: () => { throw Object.assign(new Error('x'), { code: 'EACCES' }); },
    writeFileSync: writes,
  };
  expect(declarePlugin(tmp, V, { fs: failing })).toEqual({
    ok: false, cause: `the folder's package.json (${file}) could not be read (EACCES)`,
  });
  expect(writes).not.toHaveBeenCalled();
  expect(read()).toBe(content);
  expect(fs.readdirSync(tmp)).toEqual(['package.json']);
});

/** Whether this machine lets the test create a file symlink (non-admin Windows does not: EPERM). */
function canSymlink() {
  const probe = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-prepare-symlink-probe-'));
  try {
    fs.writeFileSync(path.join(probe, 'a'), '');
    fs.symlinkSync(path.join(probe, 'a'), path.join(probe, 'b'), 'file');
    return true;
  } catch { return false; } finally { fs.rmSync(probe, { recursive: true, force: true }); }
}
const linkTest = canSymlink() ? test : test.skip.bind(test); // skipped here: symlink creation needs privileges (EPERM)

describe('a package.json that is a symbolic link', () => {
  linkTest('keeps the link and writes the file it points to', () => {
    const real = path.join(tmp, 'dotfiles', 'real-package.json');
    fs.mkdirSync(path.dirname(real));
    fs.writeFileSync(real, '{"name":"x"}\n');
    fs.symlinkSync(real, file, 'file');
    expect(declarePlugin(tmp, V)).toEqual({ ok: true });
    expect(fs.lstatSync(file).isSymbolicLink()).toBe(true);
    expect(JSON.parse(fs.readFileSync(real, 'utf8')).dependencies['@opencode-ai/plugin']).toBe(V);
    expect(fs.readdirSync(path.dirname(real))).toEqual(['real-package.json']);
  });

  // Runs everywhere: the link is simulated by realpathSync, and the rename must land on the real target.
  test('the temporary file is written beside the real target and renamed over it', () => {
    const realDir = path.join(tmp, 'dotfiles');
    const real = path.join(realDir, 'real-package.json');
    fs.mkdirSync(realDir);
    fs.writeFileSync(file, '{"name":"x"}\n');
    const renames = [];
    const sim = { ...fs, realpathSync: () => real, renameSync: (a, b) => { renames.push([a, b]); } };
    expect(declarePlugin(tmp, V, { fs: sim })).toEqual({ ok: true });
    expect(renames).toHaveLength(1);
    expect(path.dirname(renames[0][0])).toBe(realDir);
    expect(renames[0][1]).toBe(real);
    fs.unlinkSync(renames[0][0]);
  });

  test('a link whose target is gone is reported, not replaced', () => {
    const lstat = jest.fn();
    const sim = {
      ...fs,
      readFileSync: () => { throw Object.assign(new Error('x'), { code: 'ENOENT' }); },
      lstatSync: lstat,
      writeFileSync: jest.fn(),
    };
    expect(declarePlugin(tmp, V, { fs: sim })).toEqual({ ok: false, cause: `the folder's package.json (${file}) could not be read (ENOENT)` });
    expect(sim.writeFileSync).not.toHaveBeenCalled();
  });

  test('a realpath error is reported as unreadable', () => {
    fs.writeFileSync(file, '{}');
    const sim = { ...fs, realpathSync: () => { throw Object.assign(new Error('x'), { code: 'ELOOP' }); } };
    expect(declarePlugin(tmp, V, { fs: sim })).toEqual({ ok: false, cause: `the folder's package.json (${file}) could not be read (ELOOP)` });
    expect(read()).toBe('{}');
  });
});

describe('a rename the platform refuses for a moment (antivirus, the indexer)', () => {
  const err = (code) => Object.assign(new Error(code), { code });
  const run = (platform, renameSync) => {
    fs.writeFileSync(file, '{"name":"x"}\n');
    const sleeps = [];
    const sim = { ...fs, renameSync };
    const res = declarePlugin(tmp, V, { fs: sim, platform, sleep: (ms) => sleeps.push(ms) });
    return { res, sleeps };
  };

  test('win32: EPERM twice, then it succeeds', () => {
    let n = 0;
    const { res, sleeps } = run('win32', (a, b) => { n += 1; if (n <= 2) { throw err('EPERM'); } fs.renameSync(a, b); });
    expect(res).toEqual({ ok: true });
    expect(n).toBe(3);
    expect(sleeps).toHaveLength(2);
    expect(JSON.parse(read()).dependencies[PLUGIN]).toBe(V);
    expect(fs.readdirSync(tmp)).toEqual(['package.json']);
  });

  test('win32: EBUSY every time ends as could-not-be-written, within about a second, with no temp file left', () => {
    const { res, sleeps } = run('win32', () => { throw err('EBUSY'); });
    expect(res.ok).toBe(false);
    expect(res.cause.endsWith('could not be written (EBUSY)')).toBe(true);
    expect(sleeps.length).toBeGreaterThan(1);
    expect(sleeps.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(1000);
    expect(fs.readdirSync(tmp)).toEqual(['package.json']);
    expect(read()).toBe('{"name":"x"}\n');
  });

  test('linux: EPERM once is one attempt and no sleep', () => {
    let n = 0;
    const { res, sleeps } = run('linux', () => { n += 1; throw err('EPERM'); });
    expect(res.ok).toBe(false);
    expect(res.cause.endsWith('could not be written (EPERM)')).toBe(true);
    expect(n).toBe(1);
    expect(sleeps).toEqual([]);
    expect(fs.readdirSync(tmp)).toEqual(['package.json']);
  });

  test('win32: ENOENT is one attempt and no sleep', () => {
    let n = 0;
    const { res, sleeps } = run('win32', () => { n += 1; throw err('ENOENT'); });
    expect(res.ok).toBe(false);
    expect(n).toBe(1);
    expect(sleeps).toEqual([]);
    expect(fs.readdirSync(tmp)).toEqual(['package.json']);
  });
});

/**
 * r1 C4: the rewrite replaces package.json by renaming a new file over it, so the new file must carry the old one's
 * permission bits: a 0600 file must not come back 0644 under umask 022. The temporary file is created with the target's
 * mode, then chmod-ed to it before the rename on POSIX (the umask can clear bits the create asked for). On win32 the
 * mode is only the read-only bit and ACLs are not copied, so there is no chmod.
 */
describe('a rewritten package.json keeps its file mode (r1 C4)', () => {
  /** declarePlugin through an fs that reports the target's mode as `mode` and records the temp file's write, chmod and rename. */
  const rewrite = (platform, { existing = true, mode = 0o600 } = {}) => {
    if (existing) { fs.writeFileSync(file, '{"name":"x"}\n'); }
    const target = existing ? fs.realpathSync(file) : file;
    const order = [];
    const sim = {
      ...fs,
      statSync: (p, ...rest) => (p === target ? Object.assign(fs.statSync(p, ...rest), { mode: 0o100000 | mode }) : fs.statSync(p, ...rest)),
      writeFileSync: jest.fn((p, ...rest) => { order.push(['write', path.basename(p), rest[1]]); return fs.writeFileSync(p, ...rest); }),
      chmodSync: jest.fn((p, m) => { order.push(['chmod', path.basename(p), m]); }),
      renameSync: jest.fn((a, b) => { order.push(['rename', path.basename(a), path.basename(b)]); return fs.renameSync(a, b); }),
    };
    expect(declarePlugin(tmp, V, { fs: sim, platform })).toEqual({ ok: true });
    expect(JSON.parse(read()).dependencies[PLUGIN]).toBe(V);
    expect(fs.readdirSync(tmp)).toEqual(['package.json']);
    return order.map(([what, name, x]) => [what, name.startsWith('.amicus-package-') ? 'TMP' : name, x]);
  };

  test('linux: an existing 0600 package.json is rewritten through a temp file written with mode 0600 and chmod-ed to 0600 before the rename', () => {
    expect(rewrite('linux')).toEqual([
      ['write', 'TMP', { flag: 'wx', mode: 0o600 }],
      ['chmod', 'TMP', 0o600],
      ['rename', 'TMP', 'package.json'],
    ]);
  });

  test('win32: the temp file is written with the mode, and not chmod-ed (ACLs are not copied)', () => {
    expect(rewrite('win32')).toEqual([
      ['write', 'TMP', { flag: 'wx', mode: 0o600 }],
      ['rename', 'TMP', 'package.json'],
    ]);
  });

  test('a new package.json is written as before: no mode, no chmod', () => {
    expect(rewrite('linux', { existing: false })).toEqual([
      ['write', 'TMP', { flag: 'wx' }],
      ['rename', 'TMP', 'package.json'],
    ]);
  });

  // Review M3: some mounts (FUSE, CIFS, exFAT) write files but refuse chmod. Keeping the mode is best-effort: a refused
  // chmod must not turn into "could not be written", which reads as the engine being unable to install there either.
  test('linux: a chmod the file system refuses (EPERM) does not fail the rewrite: it still renames, and no temp file stays', () => {
    fs.writeFileSync(file, '{"name":"x"}\n');
    const debug = jest.spyOn(require('../../src/utils/logger').logger, 'debug').mockImplementation(() => {});
    try {
      const sim = {
        ...fs,
        chmodSync: jest.fn(() => { throw Object.assign(new Error('EPERM: operation not permitted, chmod'), { code: 'EPERM' }); }),
        renameSync: jest.fn((a, b) => fs.renameSync(a, b)),
      };
      expect(declarePlugin(tmp, V, { fs: sim, platform: 'linux' })).toEqual({ ok: true });
      expect(sim.chmodSync).toHaveBeenCalledTimes(1);
      expect(sim.renameSync).toHaveBeenCalledTimes(1);
      expect(JSON.parse(read()).dependencies[PLUGIN]).toBe(V);
      expect(fs.readdirSync(tmp)).toEqual(['package.json']);
      expect(debug).toHaveBeenCalledWith(expect.stringContaining('chmod'), expect.objectContaining({ code: 'EPERM' }));
    } finally { debug.mockRestore(); }
  });

  // The real file system, POSIX only: on win32 a mode is only the read-only bit, so 0600 cannot be told from 0666.
  (process.platform === 'win32' ? test.skip : test)('a real 0600 package.json still has mode 0600 after declarePlugin rewrites it', () => {
    fs.writeFileSync(file, '{"name":"x"}\n');
    fs.chmodSync(file, 0o600);
    expect(declarePlugin(tmp, V)).toEqual({ ok: true });
    expect(JSON.parse(read()).dependencies[PLUGIN]).toBe(V);
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });
});
