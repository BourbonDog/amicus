'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const { keepUserNotes } = require('../src/utils/user-notes-move');
const { installCouncilSkill } = require('../src/utils/claude-register');

const RELEASED = fs.readFileSync(path.join(__dirname, 'fixtures', 'model-notes-4.25.0.md'));
const sha = (text) => require('crypto').createHash('sha256').update(text.replace(/\r/g, '')).digest('hex');
const BODY = '# Model notes\n\n- a fact\n';
const UNSIGNED = `<!-- amicus-shipped-notes sha256=: test page -->\n${BODY}`;
const MARKED = UNSIGNED.replace('sha256=', `sha256=${sha(UNSIGNED)}`);
const MINE = Buffer.from('# mine\r\ngemini is slow\r\n');

let root; let configDir; let installed; let saved;
const userFile = (name = 'model-notes.md') => path.join(configDir, name);
const userFiles = () => (fs.existsSync(configDir) ? fs.readdirSync(configDir).sort() : []);
const put = (file, bytes) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, bytes); };
const ENV = ['AMICUS_CONFIG_DIR', 'HOME', 'USERPROFILE'];

beforeEach(() => {
  saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'amicus-notes-'));
  configDir = path.join(root, 'config');
  process.env.AMICUS_CONFIG_DIR = configDir;
  installed = path.join(root, '.claude', 'skills', 'second-opinion', 'MODEL-NOTES.md');
  jest.spyOn(os, 'homedir').mockReturnValue(root);
});

afterEach(() => {
  jest.restoreAllMocks();
  for (const k of ENV) { if (saved[k] === undefined) { delete process.env[k]; } else { process.env[k] = saved[k]; } }
  fs.rmSync(root, { recursive: true, force: true });
});

describe('keepUserNotes', () => {
  test('a missing file is none', () => {
    expect(keepUserNotes(installed)).toEqual({ status: 'none' });
    expect(userFiles()).toEqual([]);
  });

  test.each([['plain', MARKED], ['with a byte-order mark', `\uFEFF${MARKED}`]])('a marked page (%s) is shipped', (_n, text) => {
    put(installed, text);
    expect(keepUserNotes(installed)).toEqual({ status: 'shipped' });
    expect(userFiles()).toEqual([]);
  });

  test('a marked page with Windows line endings is shipped', () => {
    put(installed, MARKED.replace(/\n/g, '\r\n'));
    expect(keepUserNotes(installed)).toEqual({ status: 'shipped' });
  });

  test.each([
    ['with a lesson added', `${MARKED}- my lesson\n`],
    ['with a note at the end of line 1', MARKED.replace(' -->\n', ' --> my note\n')],
    ['with a note inside the comment', MARKED.replace(': test page', ': test page, my note')],
    ['with no fingerprint', '<!-- amicus-shipped-notes: test page -->\n# Model notes\n'],
    ['with an unreadable fingerprint', MARKED.replace(/sha256=\w{8}/, 'sha256=????????')],
    ['with no line break at all', MARKED.split('\n')[0]],
  ])('a marked page %s is the user\'s', (_n, text) => {
    put(installed, text);
    expect(keepUserNotes(installed)).toEqual({ status: 'moved', to: userFile() });
    expect(fs.readFileSync(userFile(), 'utf8')).toBe(text);
  });

  test.each([['empty', ''], ['only whitespace', '\uFEFF \r\n\t\n']])('an old file that is %s has nothing to keep', (_n, text) => {
    put(installed, text);
    expect(keepUserNotes(installed)).toEqual({ status: 'none' });
    expect(userFiles()).toEqual([]);
  });

  test('a config folder given as a relative path gives failed and writes nothing', () => {
    const relative = `amicus-relative-${process.pid}-${Date.now()}`;
    process.env.AMICUS_CONFIG_DIR = relative;
    put(installed, MINE);
    try {
      const kept = keepUserNotes(installed);
      expect(kept.status).toBe('failed');
      expect(kept.error.message).toMatch(/absolute path.*AMICUS_CONFIG_DIR.*HOME/);
      expect(fs.existsSync(relative)).toBe(false);
    } finally {
      fs.rmSync(relative, { recursive: true, force: true });
    }
  });

  test('a relative home folder gives failed and writes nothing', () => {
    const relative = `amicus-relhome-${process.pid}-${Date.now()}`;
    delete process.env.AMICUS_CONFIG_DIR;
    process.env.HOME = relative;
    put(installed, MINE);
    try {
      const kept = keepUserNotes(installed);
      expect(kept.status).toBe('failed');
      expect(kept.error.message).toMatch(/absolute path.*AMICUS_CONFIG_DIR.*HOME/);
      expect(fs.existsSync(relative)).toBe(false);
    } finally {
      fs.rmSync(relative, { recursive: true, force: true });
    }
  });

  test('the config folder is made private to the user', () => {
    const mkdir = jest.spyOn(fs, 'mkdirSync');
    put(installed, MINE);
    mkdir.mockClear();
    keepUserNotes(installed);
    expect(mkdir).toHaveBeenCalledWith(configDir, { recursive: true, mode: 0o700 });
  });

  test('the copy is readable by the user only', () => {
    put(installed, MINE);
    const open = jest.spyOn(fs, 'openSync');
    keepUserNotes(installed);
    expect(open).toHaveBeenCalledWith(userFile(), 'wx', 0o600);
    if (process.platform !== 'win32') { expect(fs.statSync(userFile()).mode & 0o777).toBe(0o600); }
  });

  test('a cleanup that fails does not hide the real error', () => {
    put(installed, MINE);
    jest.spyOn(fs, 'fsyncSync').mockImplementation(() => { throw new Error('disk full'); });
    jest.spyOn(fs, 'unlinkSync').mockImplementation(() => { throw new Error('busy'); });
    expect(keepUserNotes(installed).error.message).toBe('disk full');
  });

  test.each([
    ['as released', RELEASED],
    ['with Windows line endings', Buffer.from(RELEASED.toString('utf8').replace(/\r?\n/g, '\r\n'))],
    ['with a byte-order mark', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), RELEASED])],
  ])('a released file %s is shipped', (_n, bytes) => {
    put(installed, bytes);
    expect(keepUserNotes(installed)).toEqual({ status: 'shipped' });
    expect(userFiles()).toEqual([]);
  });

  test('any other file is moved byte for byte, folder made', () => {
    const bytes = Buffer.concat([RELEASED, Buffer.from([0xff, 0xfe, 0x0d, 0x0a])]);
    put(installed, bytes);
    expect(keepUserNotes(installed)).toEqual({ status: 'moved', to: userFile() });
    expect(fs.readFileSync(userFile()).equals(bytes)).toBe(true);
  });

  test('both files survive when the user file already exists and differs', () => {
    put(userFile(), 'already here');
    put(installed, MINE);
    expect(keepUserNotes(installed)).toEqual({ status: 'moved', to: userFile('model-notes-2.md') });
    put(installed, 'a third one');
    expect(keepUserNotes(installed)).toEqual({ status: 'moved', to: userFile('model-notes-3.md') });
    expect(fs.readFileSync(userFile(), 'utf8')).toBe('already here');
    expect(fs.readFileSync(userFile('model-notes-2.md')).equals(MINE)).toBe(true);
    expect(fs.readFileSync(userFile('model-notes-3.md'), 'utf8')).toBe('a third one');
  });

  test('the same old file seen twice does not make a second copy', () => {
    put(installed, MINE);
    keepUserNotes(installed);
    expect(keepUserNotes(installed)).toEqual({ status: 'moved', to: userFile() });
    put(userFile(), 'the user wrote more');
    keepUserNotes(installed);
    expect(keepUserNotes(installed)).toEqual({ status: 'moved', to: userFile('model-notes-2.md') });
    expect(userFiles()).toEqual(['model-notes-2.md', 'model-notes.md']);
  });

  test('a config "folder" that is a regular file gives failed and leaves the old file alone', () => {
    put(configDir, 'not a folder');
    put(installed, MINE);
    expect(keepUserNotes(installed)).toMatchObject({ status: 'failed', error: expect.objectContaining({ message: expect.any(String) }) });
    expect(fs.readFileSync(installed).equals(MINE)).toBe(true);
  });

  test('no home folder to find the config folder in gives failed', () => {
    put(installed, MINE);
    for (const k of ENV) { delete process.env[k]; }
    expect(keepUserNotes(installed)).toMatchObject({ status: 'failed', error: expect.objectContaining({ message: expect.any(String) }) });
    expect(fs.readFileSync(installed).equals(MINE)).toBe(true);
  });

  test('an old file that cannot be read gives failed', () => {
    fs.mkdirSync(installed, { recursive: true });
    expect(keepUserNotes(installed)).toMatchObject({ status: 'failed', error: expect.objectContaining({ message: expect.any(String) }) });
  });

  test('a write that fails part way leaves nothing behind', () => {
    put(installed, MINE);
    jest.spyOn(fs, 'fsyncSync').mockImplementation(() => { throw new Error('disk full'); });
    expect(keepUserNotes(installed)).toMatchObject({ status: 'failed', error: expect.objectContaining({ message: 'disk full' }) });
    expect(userFiles()).toEqual([]);
  });

  test('a user file that is the old file itself is not counted as a copy', () => {
    put(installed, MINE);
    fs.mkdirSync(configDir, { recursive: true });
    fs.linkSync(installed, userFile());
    expect(keepUserNotes(installed)).toEqual({ status: 'moved', to: userFile('model-notes-2.md') });
  });
});

describe('installCouncilSkill and the old notes', () => {
  let source; let logs; let errors;
  beforeEach(() => {
    source = path.join(root, 'source');
    for (const f of ['SKILL.md', 'COUNCIL-DESIGN.md', 'SEAT-BRIEFS.md', 'MANUAL-ORCHESTRATION.md']) { put(path.join(source, f), f); }
    put(path.join(source, 'MODEL-NOTES.md'), MARKED);
    logs = jest.spyOn(console, 'log').mockImplementation(() => {});
    errors = jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  const page = () => fs.readFileSync(installed, 'utf8');

  test('an edited old file ends up in the config folder and the shipped page is installed', () => {
    put(installed, MINE);
    installCouncilSkill(source);
    expect(page()).toBe(MARKED);
    expect(fs.readFileSync(userFile()).equals(MINE)).toBe(true);
    expect(logs).toHaveBeenCalledWith(`[amicus] Your model notes are now in ${userFile()}. Upgrades never change that file.`);
    expect(errors).not.toHaveBeenCalled();
  });

  test('a released old file is replaced and no user file appears', () => {
    put(installed, RELEASED);
    installCouncilSkill(source);
    expect(page()).toBe(MARKED);
    expect(userFiles()).toEqual([]);
    expect(logs).not.toHaveBeenCalledWith(expect.stringContaining('Your model notes'));
  });

  test('a lesson added to the installed page is in the config folder after the next install', () => {
    installCouncilSkill(source);
    fs.appendFileSync(installed, '- my lesson\n');
    installCouncilSkill(source);
    expect(page()).toBe(MARKED);
    expect(fs.readFileSync(userFile(), 'utf8')).toBe(`${MARKED}- my lesson\n`);
  });

  test('a missing source page leaves the old page where it is', () => {
    fs.rmSync(path.join(source, 'MODEL-NOTES.md'));
    put(installed, RELEASED);
    installCouncilSkill(source);
    expect(fs.readFileSync(installed).equals(RELEASED)).toBe(true);
    expect(errors).toHaveBeenCalledWith(expect.stringContaining('MODEL-NOTES.md'));
  });

  test('a write that fails leaves the old page where it is, and no temp file', () => {
    put(installed, RELEASED);
    jest.spyOn(fs, 'renameSync').mockImplementation(() => { throw new Error('no space'); });
    installCouncilSkill(source);
    expect(fs.readFileSync(installed).equals(RELEASED)).toBe(true);
    expect(fs.readdirSync(path.dirname(installed)).filter((f) => f.endsWith('.tmp'))).toEqual([]);
    expect(errors).toHaveBeenCalledWith(expect.stringContaining('no space'));
  });

  test('a second install changes neither file', () => {
    put(installed, MINE);
    installCouncilSkill(source);
    logs.mockClear();
    installCouncilSkill(source);
    expect(page()).toBe(MARKED);
    expect(userFiles()).toEqual(['model-notes.md']);
    expect(fs.readFileSync(userFile()).equals(MINE)).toBe(true);
    expect(logs).not.toHaveBeenCalledWith(expect.stringContaining('Your model notes'));
  });

  test('on failed the old file stays, the warning names it and the file counts as failed', () => {
    put(configDir, 'not a folder');
    put(installed, MINE);
    installCouncilSkill(source);
    expect(fs.readFileSync(installed).equals(MINE)).toBe(true);
    expect(errors).toHaveBeenCalledWith(expect.stringContaining(`${installed} was left as it was`));
    expect(logs).toHaveBeenCalledWith(expect.stringContaining('partially installed (1/5 files failed'));
  });

  test.each([['the user\'s notes', MINE], ['a released page', RELEASED]])('a link to %s is replaced, never written through', (_n, bytes) => {
    const target = path.join(root, 'elsewhere', 'notes.md');
    put(target, bytes);
    fs.mkdirSync(path.dirname(installed), { recursive: true });
    try { fs.symlinkSync(target, installed, 'file'); } catch (err) {
      if (err.code !== 'EPERM') { throw err; }
      process.stderr.write('SKIPPED: creating a symlink needs a privilege here (EPERM)\n');
      return;
    }
    installCouncilSkill(source);
    expect(fs.lstatSync(installed).isSymbolicLink()).toBe(false);
    expect(page()).toBe(MARKED);
    expect(fs.readFileSync(target).equals(bytes)).toBe(true);
  });

  test('a second name for the same file (hard link) is not written through', () => {
    const target = path.join(root, 'elsewhere.md');
    put(target, MINE);
    fs.mkdirSync(path.dirname(installed), { recursive: true });
    fs.linkSync(target, installed);
    installCouncilSkill(source);
    expect(page()).toBe(MARKED);
    expect(fs.readFileSync(target).equals(MINE)).toBe(true);
  });
});
