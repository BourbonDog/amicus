'use strict';
/**
 * #281: from the LAUNCH directory a council run whose directory is outside the project stays
 * refused (the fence is unchanged), but the CLI's not-found now names where the run lives:
 * `status`, `abort`, `watch` and `list`, human and --json. The pointer's runDir is a string anyone
 * who can write the project tree can plant, so these tests also plant hostile values and read what
 * reaches stdout/stderr, and record fs to show no reader stats, reads or writes the out-dir to
 * build the message. The MCP tools' text lives in src/mcp-server.js (another lane this wave): it is
 * pinned here as UNCHANGED, echoing nothing of the out-dir.
 *
 * Fix round 1 (review C1): a planted runDir or a planted runId in a pointer's CONTENTS must not
 * reach any output, not even sanitized: a quoted-but-sanitized path is still shell syntax in the
 * suggested command. The hostile tests assert the planted marker strings are ABSENT.
 *
 * 2026-12-03 (pointer fence lane, fix round 1, item 6): the fence now walks a run dir's components
 * with lstat before realpath, reading each link without following it and judging its target by text
 * (utils/fence-resolver.js :: resolvePhysical). So the "no reader touches the out-dir" test below exempts
 * exactly that: one lstatSync of the out-dir itself per reader, asserted by count and argument. It
 * already exempted realpathSync, which stats every component AND follows links. Everything else
 * (stat, read, open, list, exists, access, any write) on the out-dir stays forbidden.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { tempRoot } = require('./helpers/temp-root'); // canonical temp roots (8.3 names expanded)
const runState = require('../src/council/run-state');
const { outsideRunHint } = require('../src/council/outside-run-hint');

let root; let project; let outside;
beforeEach(() => {
  root = tempRoot('outside-readers-');
  project = path.join(root, 'proj');
  fs.mkdirSync(project);
  outside = path.join(root, 'out-run');
});
afterEach(() => {
  jest.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

/** The launch directory's view of an outside run: run.json in `outside`, pointer under `project` only. */
function seedOutside(runId) {
  runState.initRun(outside, {
    schemaVersion: 2, type: 'council-run', runId, status: 'running', stages: [],
    bench: ['gemini', 'gpt'], chair: 'deepseek', options: { outDir: outside }, usage: null,
    createdAt: new Date().toISOString(),
  });
  runState.writePointer(project, runId, outside);
}
const hintFor = (runId, runDir = outside) => outsideRunHint(project, runId, { runDir });
const FB_TAIL = 'its directory is outside this project and the location its pointer records cannot be shown '
  + 'safely; address it with the --out-dir you launched it with: --cwd <your --out-dir> '
  + '(the same --cwd works for status, abort, list and watch; over MCP pass it as "project")';
const fallback = (id) => `council run ${id} was launched here, but ${FB_TAIL}`;

/** Run fn with stdout/stderr/console captured and process.exit turned into a throw. */
async function capture(fn) {
  const out = []; const err = [];
  const spies = [
    jest.spyOn(process.stdout, 'write').mockImplementation((s) => { out.push(String(s)); return true; }),
    jest.spyOn(process.stderr, 'write').mockImplementation((s) => { err.push(String(s)); return true; }),
    jest.spyOn(console, 'log').mockImplementation((...a) => { out.push(`${a.join(' ')}\n`); }),
    jest.spyOn(console, 'error').mockImplementation((...a) => { err.push(`${a.join(' ')}\n`); }),
    jest.spyOn(process, 'exit').mockImplementation((c) => { throw Object.assign(new Error('exited'), { exitCode: c }); }),
  ];
  let code;
  try { code = await fn(); } catch (e) {
    if (e.message !== 'exited') { throw e; }
    code = e.exitCode;
  } finally { for (const s of spies) { s.mockRestore(); } }
  return { code, out: out.join(''), err: err.join('') };
}

const status = (id, extra = {}) => require('../src/cli-handlers-status').handleStatus({ _: ['status', id], cwd: project, ...extra });
const abort = (id, extra = {}) => require('../src/cli-handlers-abort').handleAbort({ _: ['abort', id], cwd: project, ...extra });
const watch = (id, extra = {}) => require('../src/cli-handlers-watch').handleWatch({ _: ['watch', id], project, ...extra });
const list = (extra = {}) => require('../src/sidecar/read').listSidecars({ project, ...extra });

describe('status from the launch directory', () => {
  test('human: the not-found line, then the outside-run hint in the arrow style', async () => {
    seedOutside('st281h');
    const { code, err } = await capture(() => status('st281h'));
    expect(code).toBe(1);
    expect(err).toContain('Session st281h not found in project');
    expect(err).toContain(`  → ${hintFor('st281h')}\n`);
  });

  test('--json: error.hint carries the outside-run hint; the message is unchanged', async () => {
    seedOutside('st281j');
    const { code, out } = await capture(() => status('st281j', { json: true }));
    expect(code).toBe(1);
    const doc = JSON.parse(out);
    expect(doc.error.code).toBe('BAD_SESSION');
    expect(doc.error.message).toContain('Session st281j not found in project');
    expect(doc.error.hint).toBe(hintFor('st281j'));
  });

  // GREEN at base (preservation). Named mutant NOPTRHINT reddens it.
  test('an id with no pointer gets no hint (human and --json)', async () => {
    const human = await capture(() => status('none281'));
    expect(human.err).not.toContain('→');
    const json = await capture(() => status('none281', { json: true }));
    expect(JSON.parse(json.out).error.hint).toBeNull();
  });
});

describe('abort from the launch directory', () => {
  test('human: not found, then the hint; run.json is byte-identical', async () => {
    seedOutside('ab281h');
    const before = fs.readFileSync(path.join(outside, 'run.json'), 'utf-8');
    const { code, err } = await capture(() => abort('ab281h'));
    expect(code).toBe(1);
    expect(err).toContain('Session ab281h not found\n');
    expect(err).toContain(`  → ${hintFor('ab281h')}\n`);
    expect(fs.readFileSync(path.join(outside, 'run.json'), 'utf-8')).toBe(before);
  });

  test('--json: error.hint carries the hint; run.json is byte-identical', async () => {
    seedOutside('ab281j');
    const before = fs.readFileSync(path.join(outside, 'run.json'), 'utf-8');
    const { code, out } = await capture(() => abort('ab281j', { json: true }));
    expect(code).toBe(1);
    expect(JSON.parse(out).error.hint).toBe(hintFor('ab281j'));
    expect(fs.readFileSync(path.join(outside, 'run.json'), 'utf-8')).toBe(before);
  });
});

describe('watch from the launch directory', () => {
  test('--json: the BAD_SESSION hint is the outside-run hint', async () => {
    seedOutside('wa281j');
    const { code, out } = await capture(() => watch('wa281j', { json: true }));
    expect(code).toBe(1);
    const doc = JSON.parse(out);
    expect(doc.error.code).toBe('BAD_SESSION');
    expect(doc.error.hint).toBe(hintFor('wa281j'));
  });

  // GREEN at base (preservation): every other unknown id keeps the generic hint.
  test('an unknown id with no pointer keeps the generic --project hint', async () => {
    const { out } = await capture(() => watch('none281', { json: true }));
    expect(JSON.parse(out).error.hint).toBe('Pass --project if the run was launched elsewhere.');
  });
});

describe('list from the launch directory', () => {
  test('human: the listing names where the outside run lives', async () => {
    seedOutside('li281h');
    const { out } = await capture(() => list());
    expect(out).toContain(`council runs: ${hintFor('li281h')}`);
  });

  test('--json: the note goes to stderr and stdout stays the JSON rows', async () => {
    seedOutside('li281j');
    const { out, err } = await capture(() => list({ json: true }));
    expect(err).toContain(`council runs: ${hintFor('li281j')}`);
    expect(out).not.toContain('li281j');
  });

  test('several outside runs: the first is named and the rest counted', async () => {
    seedOutside('li281a');
    runState.writePointer(project, 'li281b', path.join(root, 'out-run-b'));
    const { out } = await capture(() => list());
    expect(out).toContain('(+1 more outside this project)');
  });

  // Review C1: the id in the suggested command came from the pointer's CONTENTS. Named mutant
  // IDFROMCONTENT reddens it.
  test('the id comes from the pointer FILENAME, never from its contents', async () => {
    fs.mkdirSync(path.dirname(runState.pointerPath(project, 'm01')), { recursive: true });
    fs.writeFileSync(runState.pointerPath(project, 'm01'), JSON.stringify({ runId: 'zz; touch PWNED5; #', runDir: outside }));
    const human = await capture(() => list());
    const json = await capture(() => list({ json: true }));
    for (const text of [human.out + human.err, json.out + json.err]) {
      expect(text).toContain(`council runs: ${hintFor('m01')}`);
      expect(text).not.toContain('PWNED5');
      expect(text).not.toContain('zz;');
    }
  });

  test('a pointer whose filename id is outside the grammar is not listed and names nothing', async () => {
    const dir = path.dirname(runState.pointerPath(project, 'x'));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'council-a;bPWNED6.json'), JSON.stringify({ runId: 'a;bPWNED6', runDir: outside }));
    const { out, err } = await capture(() => list());
    expect(out + err).not.toContain('PWNED6');
    expect(out + err).not.toContain('council runs: council run');
  });
});

// Review C1: the reviewer's hostile set (review-ptr/probe-hostile.js, probe-inject.js). Each value
// carries markers that must be ABSENT from every reader's final output.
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

describe('a hostile runDir reaches no reader output, not even sanitized (review C1)', () => {
  test.each(HOSTILE)('%s: status, abort and watch, human and --json', async (_label, runDirOf, markers) => {
    runState.writePointer(project, 'ho281', runDirOf(outside));
    const runs = [
      await capture(() => status('ho281')), await capture(() => status('ho281', { json: true })),
      await capture(() => abort('ho281')), await capture(() => abort('ho281', { json: true })),
      await capture(() => watch('ho281')), await capture(() => watch('ho281', { json: true })),
    ];
    runs.forEach((r, i) => {
      expect(r.code).toBe(1);
      const raw = r.out + r.err;
      // Odd entries are --json: read the decoded document too (the raw text is JSON-escaped).
      const doc = i % 2 ? JSON.parse(r.out).error : null;
      const decoded = doc ? `${doc.message}\n${doc.hint}\n${r.err}` : raw;
      expect(decoded).toContain(fallback('ho281'));
      for (const m of markers) { expect(raw).not.toContain(m); expect(decoded).not.toContain(m); }
      expect(decoded).not.toContain(outside);
    });
    for (const r of [runs[1], runs[3], runs[5]]) { expect(JSON.parse(r.out).error.hint).toBe(fallback('ho281')); }
  });

  test.each(HOSTILE)('%s: list, human and --json', async (_label, runDirOf, markers) => {
    runState.writePointer(project, 'li281', runDirOf(outside));
    for (const r of [await capture(() => list()), await capture(() => list({ json: true }))]) {
      const text = r.out + r.err;
      expect(text).toContain(`council runs: ${fallback('li281')}`);
      for (const m of markers) { expect(text).not.toContain(m); }
      expect(text).not.toContain(outside);
    }
  });

  test.each(HOSTILE)('%s: the awareness helpers return nothing of it', (_label, runDirOf, markers) => {
    runState.writePointer(project, 'aw281', runDirOf(outside));
    const aw = require('../src/mcp-council-awareness');
    expect(aw.buildCouncilStatusPayload(project, 'aw281')).toBeNull();
    expect(aw.abortCouncilRun(project, 'aw281')).toBeNull();
    const rows = JSON.stringify(aw.listCouncilRuns(project));
    for (const m of markers) { expect(rows).not.toContain(m); }
  });

  // The MCP not-found now ends with the CLI's hint (mcp-not-found.js), so the out-dir appears only
  // inside that vouched hint and nowhere else. Named mutant LAUNCHFENCEOPEN reddens it (the payload
  // carries runDir).
  test('MCP amicus_status and amicus_abort results show the out-dir only inside the hint', async () => {
    seedOutside('mc281');
    const { handlers } = require('../src/mcp-server');
    const hint = require('../src/council/outside-run-hint').outsideRunHintForId(project, 'mc281');
    expect(hint).toContain(outside);
    for (const res of [await handlers.amicus_status({ taskId: 'mc281' }, project),
      await handlers.amicus_abort({ taskId: 'mc281' }, project)]) {
      const text = res.content.map((c) => c.text).join('\n');
      expect(res.isError).toBe(true);
      expect(text.endsWith(`\n${hint}`)).toBe(true);
      expect(text.slice(0, -hint.length).includes(outside)).toBe(false);
    }
  });
});

// GREEN at base and after: building the message must not touch the out-dir. realpathSync is not
// recorded: the fence (utils/path-fence.js :: containsOnDisk) resolves the runDir to REFUSE it,
// unchanged by this lane. Named mutant HINTSTATS (Task 1) reddens it. Fix round 1 (review M5):
// the callback and fs.promises doors are recorded too.
describe('no reader stats, reads or writes the out-dir to build its message', () => {
  const METHODS = ['statSync', 'lstatSync', 'readFileSync', 'existsSync', 'readdirSync', 'openSync',
    'writeFileSync', 'mkdirSync', 'renameSync', 'rmSync', 'unlinkSync', 'appendFileSync', 'accessSync',
    'stat', 'lstat', 'readFile', 'exists', 'readdir', 'open', 'writeFile', 'mkdir', 'access'];
  const PROMISE_METHODS = ['stat', 'lstat', 'readFile', 'readdir', 'open', 'writeFile', 'mkdir', 'access'];
  test('status, abort, watch and list from the launch directory', async () => {
    seedOutside('fs281');
    const spies = [
      ...METHODS.map((m) => [m, jest.spyOn(fs, m)]),
      ...PROMISE_METHODS.map((m) => [`promises.${m}`, jest.spyOn(fs.promises, m)]),
    ];
    try {
      await capture(() => status('fs281'));
      await capture(() => abort('fs281'));
      await capture(() => watch('fs281', { json: true }));
      await capture(() => list());
      const touched = []; const walkLooks = [];
      for (const [m, s] of spies) {
        for (const c of s.mock.calls) {
          if (!String(c[0]).startsWith(outside)) { continue; }
          (m === 'lstatSync' && String(c[0]) === outside ? walkLooks : touched).push([m, String(c[0])]);
        }
      }
      expect(touched).toEqual([]);
      // The fence's link walk looks at the run dir itself once per reader (status, abort, watch, list).
      expect(walkLooks).toEqual(Array(4).fill(['lstatSync', outside]));
    } finally { for (const [, s] of spies) { s.mockRestore(); } }
  });
});
