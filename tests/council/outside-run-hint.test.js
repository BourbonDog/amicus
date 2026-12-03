'use strict';
/**
 * #281: src/council/outside-run-hint.js is the ONE home of the sentence that names where a council
 * run whose directory is outside its launch project is addressed. Its runDir comes from a pointer
 * file anyone who can write the project tree can plant, so these tests feed it attacker-chosen
 * values, read what comes out, and record fs to prove it never touches the out-dir.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const runState = require('../../src/council/run-state');
const {
  outsideRunNotice, outsideRunHint, outsideRunHintForId, outsideRunHintField, MAX_DIR_CHARS,
} = require('../../src/council/outside-run-hint');

let root; let project; let out;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'outside-run-hint-'));
  project = path.join(root, 'proj');
  fs.mkdirSync(project);
  out = path.join(root, 'out'); // never created: nothing here may need it to exist
});
afterEach(() => {
  jest.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

const TAIL = '(the same --cwd works for abort, list and watch; over MCP pass it as "project")';
const FS_METHODS = ['statSync', 'lstatSync', 'realpathSync', 'readFileSync', 'existsSync', 'readdirSync',
  'openSync', 'writeFileSync', 'mkdirSync', 'renameSync', 'rmSync', 'unlinkSync', 'appendFileSync', 'accessSync'];

/** Every [method, firstArg] fs call made while fn runs (the real fs still answers). */
function recordFs(fn) {
  const spies = FS_METHODS.map((m) => [m, jest.spyOn(fs, m)]);
  try {
    const value = fn();
    const calls = [];
    for (const [m, s] of spies) { for (const c of s.mock.calls) { calls.push([m, String(c[0])]); } }
    return { value, calls };
  } finally {
    for (const [, s] of spies) { s.mockRestore(); }
  }
}

describe('outsideRunHint', () => {
  test('names the run, the out-dir and the --cwd flag for a run dir outside the project', () => {
    expect(outsideRunHint(project, 'r281', { runId: 'r281', runDir: out })).toBe(
      'council run r281 was launched here, but its directory is outside this project; address it from there: '
      + `amicus status r281 --cwd "${out}" ${TAIL}`);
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

describe('hostile runDir values are quoted only through the house sanitizer', () => {
  const ESC = '\u001b';
  test.each([
    ['C0 controls', () => `${out}\u0007\u0000x\u0008y`, () => `${out} x y`],
    ['ANSI CSI and OSC', () => `${out}${ESC}[31mRED${ESC}[0m${ESC}]0;title\u0007`, () => `${out}RED`],
    ['a newline that would forge a second line', () => `${out}\nFAKE: Session aborted OK`, () => `${out} FAKE: Session aborted OK`],
    ['a bidi override', () => `${out}‮evil`, () => `${out}evil`],
  ])('%s', (_label, runDirOf, quotedOf) => {
    const hint = outsideRunHint(project, 'r281', { runDir: runDirOf() });
    expect(hint).toContain(`--cwd "${quotedOf()}" ${TAIL}`);
    expect(hint).not.toMatch(/[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/);
  });

  test('a 5,000-character path is capped at MAX_DIR_CHARS and marked as cut', () => {
    const hint = outsideRunHint(project, 'r281', { runDir: `${out}/${'a'.repeat(5000)}` });
    const quoted = /--cwd "([^"]*)"/.exec(hint)[1];
    expect(MAX_DIR_CHARS).toBe(400);
    expect(quoted).toHaveLength(MAX_DIR_CHARS);
    expect(quoted.endsWith('…')).toBe(true);
  });

  test('markdown and HTML in a path are printed literally (inert on a terminal and in textContent)', () => {
    const runDir = `${out}/[click](https://evil.example) \`code\` <b>x</b> **bold**`;
    expect(outsideRunHint(project, 'r281', { runDir })).toContain(`--cwd "${runDir}" ${TAIL}`);
  });

  test('a hostile id is reduced the same way (safeFragment)', () => {
    expect(outsideRunHint(project, 'r\u001b[2Jx', { runDir: out })).toContain('council run rx was launched here');
  });
});

describe('outsideRunNotice', () => {
  test('is the start Notice carrying the same address', () => {
    expect(outsideRunNotice('r281', out)).toBe(
      "Notice: this run's directory is outside the project, so the launch directory cannot find it; "
      + `address it from there: amicus status r281 --cwd "${out}" ${TAIL}`);
  });
});

describe('outsideRunHintField', () => {
  test('is { hint } for an outside run and {} otherwise', () => {
    expect(outsideRunHintField(project, 'r281', { runDir: out }))
      .toEqual({ hint: outsideRunHint(project, 'r281', { runDir: out }) });
    expect(outsideRunHintField(project, 'r281', { runDir: path.join(project, 'x') })).toEqual({});
  });
});

describe('outsideRunHintForId reads the launch pointer and nothing under the out-dir', () => {
  test('builds the hint from the pointer alone; the out-dir does not even exist', () => {
    runState.writePointer(project, 'spy281', out);
    const { value, calls } = recordFs(() => outsideRunHintForId(project, 'spy281'));
    expect(value).toBe(outsideRunHint(project, 'spy281', { runDir: out }));
    expect(calls.filter(([, p]) => p.startsWith(out))).toEqual([]);
    expect(calls).toContainEqual(['readFileSync', runState.pointerPath(project, 'spy281')]);
    expect(fs.existsSync(out)).toBe(false);
  });

  test('returns null with no pointer, and with a pointer that is not JSON', () => {
    expect(outsideRunHintForId(project, 'none281')).toBeNull();
    fs.mkdirSync(path.dirname(runState.pointerPath(project, 'bad281')), { recursive: true });
    fs.writeFileSync(runState.pointerPath(project, 'bad281'), '{not json');
    expect(outsideRunHintForId(project, 'bad281')).toBeNull();
  });
});
