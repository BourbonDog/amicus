// tests/dropped-members-sanitize.test.js
'use strict';

/**
 * A dropped council member's name is a raw config string, and the reason is
 * caller data: both pass through `text-sanitize.js :: safeFragment` inside the
 * ONE home (`utils/dropped-members.js`), so every surface that prints the
 * sentence gets the same clean string. Asserted on the final string each
 * surface emits: `fanout --council` human stderr, the `--json` notices entry
 * (`councilNotices`, which runFanout puts on `wave.notices`), the MCP
 * `amicus_fanout` Notice text block, and the `council run` degrade notice.
 * `resolveCouncilMembers` is stubbed so the hostile values reach each surface
 * exactly as a config/catalog would hand them over.
 *
 * Markdown is NOT escaped: `safeFragment` is the house sanitizer for terminal
 * and MCP text (escapes, bidi, control bytes, length), and has no markdown
 * dialect; the row below pins that it passes through unchanged.
 *
 * Named mutant SANITIZE (dropped-members.js: the `safeFragment` require
 * replaced by an identity function): MEASURED RED (9, 2026-12-03): the ANSI,
 * newline, 2,000-character and bidi member rows, the hostile-reason row, and all
 * four surface tests. Green under it, by design: the markdown row (unchanged
 * either way) and BYTE-IDENTITY.
 */
jest.mock('child_process', () => ({ spawn: jest.fn(() => ({ pid: 4242, unref: jest.fn() })) }));

const fs = require('fs');
const os = require('os');
const path = require('path');

const HOSTILE = [
  ['ANSI escape', '\u001b[31mred\u001b[0m', 'red'],
  ['newline', 'evil\nNotice: forged', 'evil Notice: forged'],
  ['2,000-character name', 'x'.repeat(2000), `${'x'.repeat(95)}…`],
  ['markdown', '**bold** [link](http://e.test)', '**bold** [link](http://e.test)'],
  ['bidi control', 'abc\u202Edef', 'abcdef'],
];
const HOSTILE_REASON = '\u001b[2Jwiped\r\nreason\u2066';
const CLEAN_REASON = 'wiped reason';
const DROPPED = HOSTILE.map(([, raw]) => ({ member: raw, reason: HOSTILE_REASON }));
const LINES = HOSTILE.map(([, , clean]) => `seat ${clean} was not seated — ${CLEAN_REASON}`);

const CONFIG = path.resolve(__dirname, '../src/utils/config');
const CATALOG = path.resolve(__dirname, '../src/utils/model-catalog');
const FANOUT = path.resolve(__dirname, '../src/sidecar/fanout');

let tmp; let errSpy;
const PINNED_CONFIG_DIR = process.env.AMICUS_CONFIG_DIR; // the hermetic pin (tests/setup/hermetic-config-dir.js), restored after each test
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-sanitize-'));
  process.env.AMICUS_CONFIG_DIR = tmp;
  errSpy = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
});
afterEach(() => {
  errSpy.mockRestore();
  process.env.AMICUS_CONFIG_DIR = PINNED_CONFIG_DIR; fs.rmSync(tmp, { recursive: true, force: true });
  for (const m of [CONFIG, CATALOG, FANOUT]) { jest.dontMock(m); }
  jest.resetModules();
});

/** Stub the council expansion (two seated, five hostile drops) and a catalog that holds the two seats. */
function stubCouncil() {
  jest.resetModules();
  const al = jest.requireActual(CONFIG).getEffectiveAliases();
  jest.doMock(CONFIG, () => ({
    ...jest.requireActual(CONFIG),
    resolveCouncilMembers: () => ({ models: ['gemini', 'gpt'], dropped: DROPPED.map((d) => d.member), droppedMembers: DROPPED }),
  }));
  jest.doMock(CATALOG, () => ({ ...jest.requireActual(CATALOG), readCache: () => ({ models: [{ id: al.gemini }, { id: al.gpt }] }) }));
}

const stderrText = () => errSpy.mock.calls.map((c) => String(c[0])).join('');

describe('dropped-members: hostile values are sanitized in the one home', () => {
  test.each(HOSTILE)('%s in the member name', (_label, raw, clean) => {
    const { droppedMemberLine } = require('../src/utils/dropped-members');
    expect(droppedMemberLine({ member: raw, reason: 'r' })).toBe(`seat ${clean} was not seated — r`);
  });

  test('a hostile reason (escape, CR/LF, bidi isolate) becomes one clean line', () => {
    const { droppedMemberLine } = require('../src/utils/dropped-members');
    expect(droppedMemberLine({ member: 'gpt-pro', reason: HOSTILE_REASON })).toBe(`seat gpt-pro was not seated — ${CLEAN_REASON}`);
  });

  test('BYTE-IDENTITY: every shipped alias with both real reasons prints exactly as before sanitizing', () => {
    const { droppedMemberLine } = require('../src/utils/dropped-members');
    const aliases = Object.keys(require('../src/utils/config').getEffectiveAliases());
    expect(aliases.length).toBeGreaterThan(10);
    for (const reason of ['alias no longer resolves to a known model', 'resolved id is not present in the cached model catalog']) {
      for (const member of aliases) {
        expect(droppedMemberLine({ member, reason })).toBe(`seat ${member} was not seated — ${reason}`);
      }
    }
  });
});

describe('each surface emits the sanitized sentence', () => {
  test('fanout --council, human mode: stderr', async () => {
    stubCouncil();
    jest.doMock(FANOUT, () => ({ ...jest.requireActual(FANOUT), runFanout: jest.fn(async () => ({ exitCode: 0 })) }));
    await require('../src/cli-handlers-fanout').handleFanout({ prompt: 'p', council: 'trio' });
    expect(stderrText()).toBe(LINES.map((l) => `Notice: ${l}\n`).join(''));
  });

  test('fanout --council --json: the notices entries', async () => {
    stubCouncil();
    const runFanout = jest.fn(async () => ({ exitCode: 0 }));
    jest.doMock(FANOUT, () => ({ ...jest.requireActual(FANOUT), runFanout }));
    await require('../src/cli-handlers-fanout').handleFanout({ prompt: 'p', council: 'trio', json: true });
    expect(stderrText()).toBe('');
    expect(runFanout.mock.calls[0][0].councilNotices).toEqual(LINES);
  });

  test('MCP amicus_fanout{council}: the Notice text blocks', async () => {
    stubCouncil();
    const project = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-sanitize-proj-'));
    try {
      const res = await require('../src/mcp-server').handlers.amicus_fanout({ prompt: 'compare', council: 'trio' }, project, null);
      expect(res.isError).toBeFalsy();
      expect(res.content.map((c) => c.text).filter((t) => /^Notice: seat /.test(t))).toEqual(LINES.map((l) => `Notice: ${l}`));
    } finally {
      fs.rmSync(project, { recursive: true, force: true });
    }
  });

  test('council run: the degrade notice', () => {
    jest.resetModules();
    const { createDegradeSink, noteDroppedMembers } = require('../src/council/run-degrade');
    const lines = [];
    const sink = createDegradeSink({ runDir: tmp, degraded: { value: false }, write: (s) => lines.push(s) });
    noteDroppedMembers(sink, DROPPED);
    expect(lines).toEqual(LINES.map((l) => `Notice: ${l}. the bench is smaller than the preset requested; the run will exit degraded (2).\n`));
  });
});
