// tests/utils/engine-folder-refusal.test.js
'use strict';

/**
 * src/utils/engine-path-first.js :: engineFolderRefusal / refuseEngineFolder. On Windows amicus
 * does not start the engine from a working folder holding a non-folder entry named like the
 * engine command (no extension, or a PATHEXT extension; any letter case), nor from a folder it
 * cannot list. The table runs on models of the folder listing (any platform); the "Windows only:"
 * row drives the real startServer from a real temp folder, with seams so no SDK, no engine and no
 * self-heal can run.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { engineFolderRefusal, refuseEngineFolder, withEngineFirstOnPath } = require('../../src/utils/engine-path-first');
const { plantDecoys } = require('../helpers/decoy-project');

const winTest = process.platform === 'win32' ? test : test.skip;
const FOUND = (name) => `amicus did not start the engine: a file in this folder has the same name as the engine program (${name}), `
  + 'and amicus will not start the engine from a folder that holds one. Run amicus from another folder or rename the file.';
const UNLISTED = 'amicus did not start the engine: the files in this folder could not be listed to check for one named '
  + 'like the engine program. Run amicus from another folder.';

/** A model folder: [name, kind] with kind 'file' | 'dir' | 'link-file' | 'link-dir' | 'link-dangling'. */
function model(entries) {
  const kinds = new Map(entries.map(([n, k]) => [n, k]));
  return {
    calls: 0,
    readdirSync(dir, opts) {
      this.calls++;
      expect(opts).toEqual({ withFileTypes: true });
      return entries.map(([name, kind]) => ({
        name,
        isDirectory: () => kind === 'dir',
        isSymbolicLink: () => kind.startsWith('link-'),
      }));
    },
    statSync(p) {
      const kind = kinds.get(path.basename(p));
      if (kind === 'link-dangling') { throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); }
      return { isDirectory: () => kind === 'link-dir' };
    },
  };
}
const refusal = (entries, { platform = 'win32', pathExt = '.COM;.EXE;.BAT;.CMD' } = {}) => engineFolderRefusal({
  platform, cwd: path.join(path.sep, 'proj'), env: pathExt === undefined ? {} : { PATHEXT: pathExt }, fs: model(entries),
});

describe('engineFolderRefusal on Windows (model folders)', () => {
  test.each([
    ['opencode.cmd', [['opencode.cmd', 'file']]],
    ['opencode.bat', [['opencode.bat', 'file']]],
    ['opencode.exe', [['opencode.exe', 'file']]],
    ['opencode.com', [['opencode.com', 'file']]],
    ['opencode', [['opencode', 'file']]],
    ['OpenCode.CMD', [['OpenCode.CMD', 'file']]],
    ['opencode.cmd', [['README.md', 'file'], ['opencode.cmd', 'link-file']]],
    ['opencode.cmd', [['opencode.cmd', 'link-dangling']]],
    ['opencode.cmd.txt', [['opencode.cmd.txt', 'file']]],
    ['opencode.js', [['opencode.js', 'file']]],
    ['opencode.md', [['opencode.md', 'file']]],
    ['opencode.cmd.', [['opencode.cmd.', 'file']]],
    ['opencode.cmd', [['opencode.cmd ', 'file']]], // a trailing space; the sentence shows the name collapsed
    ['opencode.', [['opencode.', 'file']]],
  ])('refuses when the folder holds %j (the engine name alone, or followed by a dot)', (name, entries) => {
    expect(refusal(entries)).toBe(FOUND(name));
  });

  test.each([
    ['opencode.json and opencode.jsonc (ordinary project files)', [['opencode.json', 'file'], ['opencode.jsonc', 'file']]],
    ['a folder named opencode', [['opencode', 'dir']]],
    ['a folder named opencode.cmd', [['opencode.cmd', 'dir']]],
    ['a link to a folder named opencode.cmd', [['opencode.cmd', 'link-dir']]],
    ['.opencode, my-opencode.cmd, opencode-x.cmd, opencodes.cmd', [['.opencode', 'dir'], ['my-opencode.cmd', 'file'], ['opencode-x.cmd', 'file'], ['opencodes.cmd', 'file']]],
    ['OpenCode.JSON and opencode.jsonc. (the exceptions, any case, a trailing dot)', [['OpenCode.JSON', 'file'], ['opencode.jsonc.', 'file']]],
    ['nothing', []],
  ])('starts when the folder holds %s', (_label, entries) => {
    expect(refusal(entries)).toBeNull();
  });

  test('an exception refuses when PATHEXT lists its extension (.JSON, .jsonc)', () => {
    expect(refusal([['opencode.json', 'file']], { pathExt: '.COM;.EXE;.JSON' })).toBe(FOUND('opencode.json'));
    expect(refusal([['opencode.jsonc', 'file']], { pathExt: '.cmd; .jsonc ' })).toBe(FOUND('opencode.jsonc'));
    expect(refusal([['opencode.json', 'file']], { pathExt: '.JSONC' })).toBeNull();
  });

  test('a PATHEXT element without a dot also names a refused file (CMD: opencodeCMD), and only then', () => {
    expect(refusal([['opencodeCMD', 'file']], { pathExt: '.EXE;CMD' })).toBe(FOUND('opencodeCMD'));
    expect(refusal([['opencodeCMD', 'file']])).toBeNull();
  });

  test('no PATHEXT: the same rule (the name alone or followed by a dot)', () => {
    expect(refusal([['opencode.bat', 'file']], { pathExt: undefined })).toBe(FOUND('opencode.bat'));
    expect(refusal([['opencode.js', 'file']], { pathExt: undefined })).toBe(FOUND('opencode.js'));
    expect(refusal([['opencode.json', 'file']], { pathExt: undefined })).toBeNull();
  });

  test('a folder that cannot be listed refuses (fails closed)', () => {
    const fsx = { readdirSync: () => { throw Object.assign(new Error('EACCES'), { code: 'EACCES' }); } };
    expect(engineFolderRefusal({ platform: 'win32', cwd: path.sep, env: {}, fs: fsx })).toBe(UNLISTED);
  });

  test('the sentence names the entry only, never the folder', () => {
    const line = engineFolderRefusal({ platform: 'win32', cwd: path.join(path.sep, 'secret-folder'), env: {}, fs: model([['opencode.cmd', 'file']]) });
    expect(line).not.toMatch(/secret-folder/);
  });

  test('refuseEngineFolder throws the sentence with code ENGINE_FOLDER_REFUSED; a clean folder returns', () => {
    const deps = { platform: 'win32', cwd: path.sep, env: {}, fs: model([['opencode.cmd', 'file']]) };
    expect(() => refuseEngineFolder(deps)).toThrow(expect.objectContaining({ message: FOUND('opencode.cmd'), code: 'ENGINE_FOLDER_REFUSED' }));
    expect(refuseEngineFolder({ ...deps, fs: model([]) })).toBeUndefined();
  });
});

describe('engineFolderRefusal elsewhere', () => {
  test.each(['linux', 'darwin'])('%s: nothing is listed and nothing refuses', (platform) => {
    const fsx = model([['opencode.cmd', 'file'], ['opencode', 'file']]);
    expect(engineFolderRefusal({ platform, cwd: path.sep, env: {}, fs: fsx })).toBeNull();
    expect(fsx.calls).toBe(0);
  });
});

describe('startServer refuses before anything else runs', () => {
  winTest('Windows only: from a folder holding an opencode script with an interpreter line, startServer rejects and calls nothing', async () => {
    const d = plantDecoys([['opencode', '.cmd']], { interpreterLine: true });
    const { startServer } = require('../../src/opencode-client');
    const called = [];
    const saved = process.cwd();
    let err;
    let ran;
    try {
      process.chdir(d.dir);
      await startServer({
        _hasOpencodeBinary: () => { called.push('hasOpencodeBinary'); return false; },
        _ensureEngine: async () => { called.push('ensureEngine'); return { ok: false }; },
        _createOpencodeServer: async () => { called.push('createOpencodeServer'); throw new Error('not started'); },
        _createClient: async () => ({}),
      }).catch((e) => { err = e; });
    } finally {
      process.chdir(saved);
      ran = d.ran();
      d.cleanup();
    }
    expect(err && err.message).toBe(FOUND('opencode.cmd'));
    expect(called).toEqual([]);
    expect(ran).toEqual([]);
  });

  winTest('Windows only: a file that appears after the first check (during self-heal) is refused by the check just before the SDK call', async () => {
    const d = plantDecoys([['opencode', '.cmd']]);
    const held = path.join(path.dirname(d.dir), 'held-opencode.cmd');
    fs.renameSync(path.join(d.dir, 'opencode.cmd'), held);
    const { startServer } = require('../../src/opencode-client');
    const called = [];
    const saved = process.cwd();
    let err;
    let ran;
    try {
      process.chdir(d.dir);
      await startServer({
        _hasOpencodeBinary: () => false,
        _ensureEngine: async () => { called.push('ensureEngine'); fs.renameSync(held, path.join(d.dir, 'opencode.cmd')); return { ok: true }; },
        _createOpencodeServer: async () => { called.push('createOpencodeServer'); throw new Error('not started'); },
        _createClient: async () => ({}),
      }).catch((e) => { err = e; });
    } finally {
      process.chdir(saved);
      ran = d.ran();
      d.cleanup();
    }
    expect(called).toEqual(['ensureEngine']);
    expect(err && err.message).toBe(FOUND('opencode.cmd'));
    expect(ran).toEqual([]);
  });

  test('withEngineFirstOnPath checks the folder again just before the call; a refusal there skips the call and restores PATH', () => {
    const env = { PATH: 'A' };
    const order = [];
    const refuse = () => { order.push(`refuse:${env.PATH.split(path.delimiter)[0]}`); throw Object.assign(new Error('no'), { code: 'ENGINE_FOLDER_REFUSED' }); };
    expect(() => withEngineFirstOnPath(() => { order.push('fn'); }, { env, refuse, findProgram: () => path.join(path.sep, 'eng', 'opencode') })).toThrow('no');
    expect(order).toEqual([`refuse:${path.join(path.sep, 'eng')}`]);
    expect(env).toEqual({ PATH: 'A' });
    const order2 = [];
    withEngineFirstOnPath(() => { order2.push('fn'); }, { env, refuse: () => order2.push('refuse'), findProgram: () => null });
    expect(order2).toEqual(['refuse', 'fn']);
  });

  test('the real temp folder this file uses is clean, so the Windows row above is about the planted file', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-folder-clean-'));
    try {
      expect(engineFolderRefusal({ platform: 'win32', cwd: dir, env: { PATHEXT: '.CMD' } })).toBeNull();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
