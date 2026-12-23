/**
 * Inside a test run, removeFromAuthJson refuses any auth.json that does not resolve into the temp dir.
 *
 * No real file is ever in reach, even with the guard broken: everything below is one scratch folder, and the
 * "temp dir" the guard sees is a stub pointing at `<scratch>/tmp`, so the other scratch folders stand for
 * real locations.
 */
jest.mock('os', () => {
  const actual = jest.requireActual('os');
  // os.homedir() does NOT follow a HOME set inside jest (process.env is a copy there), so it is replaced.
  return { ...actual, homedir: () => process.env.HOME || actual.homedir(), userInfo: jest.fn(actual.userInfo), tmpdir: jest.fn(actual.tmpdir) };
});

const fs = require('fs');
const os = require('os');
const path = require('path');
const { removeFromAuthJson, authJsonCandidates } = require('../src/utils/auth-json');

const SEED = JSON.stringify({ openrouter: { key: 'sk-or-fixture' } }, null, 2);
const ENV_KEYS = ['HOME', 'USERPROFILE', 'APPDATA', 'XDG_DATA_HOME'];
const actualOs = jest.requireActual('os');

let dir, saved;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(actualOs.tmpdir(), 'amicus-authguard-'));
  fs.mkdirSync(path.join(dir, 'tmp'));
  saved = ENV_KEYS.map((k) => [k, process.env[k]]);
  process.env.HOME = path.join(dir, 'home');
  process.env.USERPROFILE = path.join(dir, 'home');
  process.env.APPDATA = path.join(dir, 'appdata');
  delete process.env.XDG_DATA_HOME;
  os.userInfo.mockReturnValue({ homedir: path.join(dir, 'home') }); // the account home is scratch too
  os.tmpdir.mockReturnValue(path.join(dir, 'tmp'));
  for (const c of authJsonCandidates()) { expect(c.startsWith(dir + path.sep)).toBe(true); }
});

afterEach(() => {
  jest.restoreAllMocks();
  os.tmpdir.mockImplementation(actualOs.tmpdir);
  os.userInfo.mockImplementation(actualOs.userInfo);
  for (const [k, v] of saved) {
    if (v === undefined) { delete process.env[k]; } else { process.env[k] = v; }
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

function write(file, content = SEED) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
}
const inHome = () => path.join(dir, 'home', '.local', 'share', 'opencode', 'auth.json');

function expectRefused(file) {
  expect(() => removeFromAuthJson('openrouter')).toThrow(/Refusing to write/);
  expect(fs.readFileSync(file, 'utf-8')).toBe(SEED);
}

test('a file under the home folder is refused', () => {
  expectRefused(write(inHome()));
});

test('an XDG data folder outside the home is refused', () => {
  process.env.XDG_DATA_HOME = path.join(dir, 'elsewhere');
  expectRefused(write(path.join(dir, 'elsewhere', 'opencode', 'auth.json')));
});

(process.platform === 'win32' ? test : test.skip)('a redirected APPDATA outside the temp dir is refused', () => {
  expectRefused(write(path.join(dir, 'appdata', 'opencode', 'auth.json')));
});

test('a file in the temp dir that links out of it is refused', () => {
  const target = write(path.join(dir, 'dotfiles', 'auth.json'));
  process.env.XDG_DATA_HOME = path.join(dir, 'tmp');
  const link = path.join(dir, 'tmp', 'opencode', 'auth.json');
  fs.mkdirSync(path.dirname(link), { recursive: true });
  try { fs.symlinkSync(target, link, 'file'); } catch (err) {
    if (err.code !== 'EPERM') { throw err; }
    // Windows without Developer Mode: a plain file that realpathSync reports as the link's target.
    fs.writeFileSync(link, SEED);
    const real = fs.realpathSync.bind(fs);
    jest.spyOn(fs, 'realpathSync').mockImplementation((p, ...rest) => (p === link ? target : real(p, ...rest)));
  }
  expectRefused(target);
});

test('an unreadable account home does not open the door', () => {
  os.userInfo.mockImplementation(() => { throw new Error('no passwd entry'); });
  expectRefused(write(inHome()));
});

test.each([['no file', null], ['no such entry', '{}']])('outside the temp dir, %s is refused too', (_label, content) => {
  if (content !== null) { write(inHome(), content); }
  expect(() => removeFromAuthJson('openrouter')).toThrow(/Refusing to write/);
});

test('a test\'s own file in the temp dir is written, and a missing entry or file is quiet', () => {
  process.env.XDG_DATA_HOME = path.join(dir, 'tmp');
  const file = write(path.join(dir, 'tmp', 'opencode', 'auth.json'));
  removeFromAuthJson('openrouter');
  expect(JSON.parse(fs.readFileSync(file, 'utf-8'))).toEqual({});
  expect(() => removeFromAuthJson('openrouter')).not.toThrow();
  process.env.HOME = path.join(dir, 'tmp', 'home');
  fs.rmSync(file);
  expect(() => removeFromAuthJson('openrouter')).not.toThrow();
});
