/**
 * Inside a test run, removeFromAuthJson refuses to write an auth.json under the account's own home
 * (the .env rule of issue 212, for OpenCode's key file).
 *
 * The real file is never in reach here: os.homedir() AND the account home (os.userInfo()) are both a
 * scratch folder, so every path below, guarded or not, is inside it.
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
const scratchRoot = jest.requireActual('os').tmpdir();

let dir, saved;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(scratchRoot, 'amicus-authguard-'));
  saved = ENV_KEYS.map((k) => [k, process.env[k]]);
  process.env.HOME = dir;
  process.env.USERPROFILE = dir;
  process.env.APPDATA = path.join(dir, 'AppData', 'Roaming');
  delete process.env.XDG_DATA_HOME;
  os.userInfo.mockReturnValue({ homedir: dir }); // the "account home" is the scratch folder
  os.tmpdir.mockReturnValue(scratchRoot);
  for (const c of authJsonCandidates()) { expect(c.startsWith(dir + path.sep)).toBe(true); }
});

afterEach(() => {
  for (const [k, v] of saved) {
    if (v === undefined) { delete process.env[k]; } else { process.env[k] = v; }
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

function seed(...segments) {
  const file = path.join(dir, ...segments, 'opencode', 'auth.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, SEED);
  return file;
}

function expectRefused(file) {
  expect(() => removeFromAuthJson('openrouter')).toThrow(/Refusing to write/);
  expect(fs.readFileSync(file, 'utf-8')).toBe(SEED);
}

test('~/.local/share/opencode under the account home is refused', () => {
  expectRefused(seed('.local', 'share'));
});

(process.platform === 'win32' ? test : test.skip)('%APPDATA%/opencode under the account home is refused', () => {
  expectRefused(seed('AppData', 'Roaming'));
});

test('an XDG data folder under the account home, outside the temp dir, is refused', () => {
  os.tmpdir.mockReturnValue(path.join(dir, 'tmp'));
  process.env.XDG_DATA_HOME = path.join(dir, 'xdg');
  expectRefused(seed('xdg'));
});

test('a test\'s own XDG folder in the temp dir is still written', () => {
  process.env.XDG_DATA_HOME = path.join(dir, 'xdg');
  const file = seed('xdg');
  removeFromAuthJson('openrouter');
  expect(JSON.parse(fs.readFileSync(file, 'utf-8'))).toEqual({});
});

test('nothing to remove is still a quiet success under the account home', () => {
  seed('.local', 'share');
  expect(() => removeFromAuthJson('google')).not.toThrow();
});
