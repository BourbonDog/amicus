'use strict';
/**
 * #281: src/council/outside-run-hint.js is the ONE home of the sentence that names where a council
 * run whose directory is outside its launch project is addressed. Its runDir comes from a pointer
 * file anyone who can write the project tree can plant, so these tests feed it attacker-chosen
 * values, read what comes out, and record fs to prove it never touches the out-dir.
 *
 * Fix round 1 (review C1): a sanitized-but-quoted directory is still shell syntax, so the command
 * form is printed only for a directory that passes isSafeDisplayDir, and only with an id from the
 * trusted side (the id the user typed, or a pointer's FILENAME) that matches the task-id grammar.
 * Anything else gets the fallback sentence, which echoes nothing from the pointer.
 */
const fs = require('fs');
const path = require('path');
const { tempRoot } = require('../helpers/temp-root');
const runState = require('../../src/council/run-state');
const {
  outsideRunNotice, outsideRunHint, outsideRunHintForId, outsideRunHintField, isSafeDisplayDir, MAX_DIR_CHARS,
} = require('../../src/council/outside-run-hint');

let root; let project; let out;
beforeEach(() => {
  root = tempRoot('outside-run-hint-');
  project = path.join(root, 'proj');
  fs.mkdirSync(project);
  out = path.join(root, 'out'); // never created: nothing here may need it to exist
});
afterEach(() => {
  jest.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

const TAIL = '(the same --cwd works for abort, list and watch; over MCP pass it as "project")';
const FB_TAIL = 'its directory is outside this project and the location its pointer records cannot be shown '
  + 'safely; address it with the --out-dir you launched it with: --cwd <your --out-dir> '
  + '(the same --cwd works for status, abort, list and watch; over MCP pass it as "project")';
const fallback = (id) => `council run ${id} was launched here, but ${FB_TAIL}`;
const FALLBACK_NO_ID = `a council run was launched here, but ${FB_TAIL}`;

const FS_METHODS = ['statSync', 'lstatSync', 'realpathSync', 'readFileSync', 'existsSync', 'readdirSync',
  'openSync', 'writeFileSync', 'mkdirSync', 'renameSync', 'rmSync', 'unlinkSync', 'appendFileSync', 'accessSync',
  'stat', 'lstat', 'realpath', 'readFile', 'exists', 'readdir', 'open', 'writeFile', 'mkdir', 'access'];
const FS_PROMISE_METHODS = ['stat', 'lstat', 'realpath', 'readFile', 'readdir', 'open', 'writeFile', 'mkdir', 'access'];

/** Every [method, firstArg] fs call (sync, callback and fs.promises) made while fn runs. */
function recordFs(fn) {
  const spies = [
    ...FS_METHODS.map((m) => [m, jest.spyOn(fs, m)]),
    ...FS_PROMISE_METHODS.map((m) => [`promises.${m}`, jest.spyOn(fs.promises, m)]),
  ];
  try {
    const value = fn();
    const calls = [];
    for (const [m, s] of spies) { for (const c of s.mock.calls) { calls.push([m, String(c[0])]); } }
    return { value, calls };
  } finally {
    for (const [, s] of spies) { s.mockRestore(); }
  }
}

describe('outsideRunHint for an honest run (a plain local path)', () => {
  test('names the run, the out-dir and the --cwd flag for a run dir outside the project', () => {
    expect(outsideRunHint(project, 'r281', { runId: 'r281', runDir: out })).toBe(
      'council run r281 was launched here, but its directory is outside this project; address it from there: '
      + `amicus status r281 --cwd "${out}" ${TAIL}`);
  });

  test('pins the exact sentence for a literal Windows and a literal POSIX path', () => {
    const win = 'C:\\Users\\me\\AppData\\Local\\Temp\\amicus-out-x1';
    const posix = '/tmp/amicus-out-x1';
    expect(outsideRunHint('/home/me/proj', 'r281', { runDir: win })).toBe(
      'council run r281 was launched here, but its directory is outside this project; address it from there: '
      + `amicus status r281 --cwd "C:\\Users\\me\\AppData\\Local\\Temp\\amicus-out-x1" ${TAIL}`);
    expect(outsideRunHint('/home/me/proj', 'r281', { runDir: posix })).toBe(
      'council run r281 was launched here, but its directory is outside this project; address it from there: '
      + `amicus status r281 --cwd "/tmp/amicus-out-x1" ${TAIL}`);
  });

  test('a trailing-separator directory gets the fallback, never a broken --cwd "C:\\x\\" command', () => {
    expect(outsideRunHint('/home/me/proj', 'r281', { runDir: 'C:\\x\\' })).toBe(fallback('r281'));
    expect(outsideRunHint('/home/me/proj', 'r281', { runDir: 'C:\\' })).toBe(fallback('r281'));
  });

  test('strips a council- prefix from the id it prints', () => {
    expect(outsideRunHint(project, 'council-r281', { runDir: out })).toContain('amicus status r281 --cwd');
  });

  test.each([
    ['no pointer', null],
    ['a non-string runDir', { runDir: { a: 1 } }],
    ['an empty runDir', { runDir: '' }],
  ])('returns null for %s', (_label, ptr) => {
    expect(outsideRunHint(project, 'r281', ptr)).toBeNull();
  });

  test('returns null for a run dir lexically inside the project (an unreadable in-tree dir is another problem)', () => {
    expect(outsideRunHint(project, 'r281', { runDir: path.join(project, 'council-r281') })).toBeNull();
  });

  test('returns null when the caller has no project to compare with', () => {
    expect(outsideRunHint('', 'r281', { runDir: out })).toBeNull();
  });
});

describe('isSafeDisplayDir: the allowlist a directory must pass before it is printed', () => {
  test.each([
    ['a Windows temp path', 'C:\\Users\\sendt\\AppData\\Local\\Temp\\amicus-out-x1'],
    ['a Windows path with forward slashes', 'C:/Users/sendt/code/amicus-out'],
    ['a POSIX tmp path', '/tmp/amicus-out-x1'],
    ['a POSIX path with dots, dashes and underscores', '/home/user/runs/council-abc_1.2'],
  ])('accepts %s', (_label, dir) => {
    expect(isSafeDisplayDir(dir)).toBe(true);
  });

  test.each([
    // Re-review N1: a trailing `\` escapes the closing quote in bash and becomes `"` in cmd argv;
    // a trailing separator of either kind is refused, and with it every root.
    ['a trailing backslash', 'C:\\x\\'],
    ['a backslash drive root', 'C:\\'],
    ['a forward-slash drive root', 'C:/'],
    ['a trailing forward slash (Windows)', 'C:/x/'],
    ['a trailing forward slash (POSIX)', '/tmp/x/'],
    ['the POSIX root', '/'],
    ['a trailing newline', 'C:\\Users\\me\\out\n'],
    ['a 10,000-character path', `C:\\${'a'.repeat(10000)}`],
    ['one character over the cap', `/${'a'.repeat(MAX_DIR_CHARS)}`],
    ['a .. segment', 'C:\\ok\\..\\x'],
    ['a semicolon', 'C:/ok;x'],
    ['$( )', '/tmp/$(id)'],
    ['a backtick', '/tmp/a`id`'],
    ['a space', 'C:\\Users\\me\\my out'],
    ['a double quote', 'C:\\Users\\me\\x"y'],
    ['a single quote', "/tmp/x'y"],
    ['a percent sign', 'C:\\x\\%PATH%'],
    ['an ampersand', '/tmp/a&b'],
    ['a pipe', '/tmp/a|b'],
    ['angle brackets', '/tmp/a<b>c'],
    ['a caret', 'C:\\a^b'],
    ['a bang', '/tmp/a!b'],
    ['a tilde', '/tmp/~x'],
    ['a hash', '/tmp/a#b'],
    ['an equals sign', '/tmp/a=b'],
    ['a comma', '/tmp/a,b'],
    ['braces', '/tmp/{a}'],
    ['a star', '/tmp/a*'],
    ['a question mark', '/tmp/a?'],
    ['a UNC path', '\\\\host\\share\\x'],
    ['a forward-slash UNC path', '//host/share/x'],
    ['a \\\\?\\ device path', '\\\\?\\C:\\x'],
    ['a \\\\.\\ device path', '\\\\.\\pipe\\x'],
    ['a drive-relative path', 'C:foo\\x'],
    ['a relative path', 'out\\x'],
    ['a colon after the drive', '/tmp/a:b'],
    ['a doubled separator', 'C:\\a\\\\b'],
    ['a non-ASCII character', 'C:\\Users\\m\u00e9\\out'],
    ['a control character', '/tmp/a\u0007b'],
    ['an ESC', '/tmp/a\u001b[31mb'],
    ['a bidi override', '/tmp/a\u202eb'],
    ['an empty string', ''],
    ['a number', 12345],
    ['an object', { a: '/tmp/x' }],
    ['an array', ['/tmp/x']],
    ['null', null],
    ['undefined', undefined],
  ])('refuses %s', (_label, dir) => {
    expect(isSafeDisplayDir(dir)).toBe(false);
  });
});

// The reviewer's hostile set (review-ptr/probe-hostile.js) plus the shell-injection forms of
// probe-inject.js. Each carries a marker that must not reach the hint in any form.
describe('a hostile runDir never reaches the hint, not even sanitized', () => {
  const ESC = '\u001b';
  const HOSTILE = [
    ['ANSI CSI and OSC', (o) => `${o}${ESC}[31mRED${ESC}[0m${ESC}]0;title\u0007${ESC}[2J`, ['RED', 'title']],
    ['CR/LF forging a line', (o) => `${o}\r\nFAKE: Session aborted OK\rX`, ['FAKE']],
    ['NUL', (o) => `${o}\u0000tailmark`, ['tailmark']],
    ['bidi', (o) => `${o}\u202eevil\u2066x\u2069`, ['evil']],
    ['10,000 characters', (o) => `${o}/${'a'.repeat(10000)}`, ['aaaaaaaaaa']],
    ['markdown and HTML', (o) => `${o}/[click](https://evil.example) \`code\` <img src=x onerror=alert(1)> **b**`, ['click', 'onerror', 'evil.example']],
    ['a double-quote breakout', (o) => `${o}/x" ; touch PWNED1 ; echo "`, ['PWNED1', 'touch']],
    ['bash $( ) and backticks', (o) => `${o}/$(touch PWNED2)/\`touch PWNED3\`/\${HOME}`, ['PWNED2', 'PWNED3', 'HOME']],
    ['PowerShell $( ) and $env:', (o) => `${o}/$(New-Item PWNED4)/$env:USERPROFILE`, ['PWNED4', 'New-Item', 'USERPROFILE']],
    ['a UNC path', () => '\\\\probe-unc-host.invalid\\share\\OUTSIDE-unc', ['probe-unc-host', 'OUTSIDE-unc']],
  ];

  test.each(HOSTILE)('%s: the fallback sentence, with no byte of the planted value', (_label, runDirOf, markers) => {
    const runDir = runDirOf(out);
    const hint = outsideRunHint(project, 'r281', { runDir });
    expect(hint).toBe(fallback('r281'));
    for (const m of markers) { expect(hint).not.toContain(m); }
    expect(hint).not.toContain(out);
  });

  test('the fallback carries no runnable command', () => {
    expect(fallback('r281')).not.toContain('amicus status');
    expect(FALLBACK_NO_ID).not.toContain('amicus status');
  });
});

describe('the run id comes only from the trusted side and only in the task-id grammar', () => {
  test.each([
    ['an ANSI id', 'r\u001b[2Jx'],
    ['a shell id', 'ok1; touch PWNED5; #'],
    ['a 65-character id', 'a'.repeat(65)],
    ['a non-string id', 42],
  ])('%s: no id and no command, even for a safe directory', (_label, id) => {
    const hint = outsideRunHint(project, id, { runDir: out });
    expect(hint).toBe(FALLBACK_NO_ID);
    expect(hint).not.toContain('PWNED5');
    expect(hint).not.toContain(out);
  });

  test('the pointer body runId is never used: only the id the caller passes', () => {
    const hint = outsideRunHint(project, 'r281', { runId: 'ok1; touch PWNED5; #', runDir: out });
    expect(hint).toContain('amicus status r281 --cwd');
    expect(hint).not.toContain('PWNED5');
  });
});

describe('outsideRunNotice', () => {
  test('is the start Notice carrying the same address', () => {
    expect(outsideRunNotice('r281', out)).toBe(
      "Notice: this run's directory is outside the project, so the launch directory cannot find it; "
      + `address it from there: amicus status r281 --cwd "${out}" ${TAIL}`);
  });

  const NO_COMMAND = "Notice: this run's directory is outside the project, so the launch directory cannot find it, and its "
    + 'folder cannot be shown safely; address it with the --out-dir you launched it with: --cwd <your --out-dir> '
    + '(the same --cwd works for status, abort, list and watch; over MCP pass it as "project")';

  test.each([
    ['a command substitution', (o) => `${o}/$(touch PWNED7)`],
    ['a double quote', (o) => `${o}/a"PWNED7`],
    ['a backtick', (o) => `${o}/\`PWNED7\``],
    ['a network root', () => '//192.0.2.7/share/PWNED7'],
  ])('prints no command for a folder with %s, and echoes none of it', (_label, dirOf) => {
    const notice = outsideRunNotice('r281', dirOf(out));
    expect(notice).toBe(NO_COMMAND);
    expect(notice).not.toContain('PWNED7');
  });

  test('prints no command for a run id outside the task-id grammar', () => {
    const notice = outsideRunNotice('r281; touch PWNED8', out);
    expect(notice).toBe(NO_COMMAND);
    expect(notice).not.toContain('PWNED8');
  });
});

describe('outsideRunHintField', () => {
  test('is { hint, runDir } for a safe outside run and {} for an inside one', () => {
    expect(outsideRunHintField(project, 'r281', { runDir: out }))
      .toEqual({ hint: outsideRunHint(project, 'r281', { runDir: out }), runDir: out });
    expect(outsideRunHintField(project, 'r281', { runDir: path.join(project, 'x') })).toEqual({});
  });

  test('carries runDir as null, never the raw string, for an unsafe directory', () => {
    const runDir = `${out}/$(touch PWNED2)`;
    const field = outsideRunHintField(project, 'r281', { runDir });
    expect(field).toEqual({ hint: fallback('r281'), runDir: null });
    expect(JSON.stringify(field)).not.toContain('PWNED2');
  });
});

describe('outsideRunHintForId reads the launch pointer and nothing under the out-dir', () => {
  test('builds the hint from the pointer alone; the out-dir does not even exist', () => {
    runState.writePointer(project, 'spy281', out);
    const { value, calls } = recordFs(() => outsideRunHintForId(project, 'spy281'));
    expect(value).toBe(outsideRunHint(project, 'spy281', { runDir: out }));
    expect(calls.filter(([, p]) => p.startsWith(out))).toEqual([]);
    // Read through utils/run-file-read.js: opened by its path, then read from the descriptor.
    expect(calls).toContainEqual(['openSync', runState.pointerPath(project, 'spy281')]);
    expect(fs.existsSync(out)).toBe(false);
  });

  test('a hostile pointer touches nothing under its runDir either', () => {
    runState.writePointer(project, 'spy282', `${out}/$(touch PWNED2)`);
    const { value, calls } = recordFs(() => outsideRunHintForId(project, 'spy282'));
    expect(value).toBe(fallback('spy282'));
    expect(calls.filter(([, p]) => p.startsWith(out))).toEqual([]);
  });

  test('returns null with no pointer, and with a pointer that is not JSON', () => {
    expect(outsideRunHintForId(project, 'none281')).toBeNull();
    fs.mkdirSync(path.dirname(runState.pointerPath(project, 'bad281')), { recursive: true });
    fs.writeFileSync(runState.pointerPath(project, 'bad281'), '{not json');
    expect(outsideRunHintForId(project, 'bad281')).toBeNull();
  });
});
