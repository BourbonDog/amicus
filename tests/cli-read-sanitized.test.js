'use strict';
/**
 * `amicus read` prints text from session files (the summary, the conversation, metadata.json) through the
 * terminal sanitizer the other CLI readers use (council/run-text.js :: runTextBlock: control, ESC and bidi
 * characters removed, line breaks kept). `--json` output of `amicus read` and `amicus list` escapes the
 * bidi and invisible characters as \u escapes in the serialized text, so the JSON stays valid and parses
 * back to exactly what the files held. Characters are built from code points.
 */
const fs = require('fs');
const path = require('path');
const { tempRoot } = require('./helpers/temp-root');
const { capture } = require('./helpers/hostile-tree');

const ESC = String.fromCodePoint(0x1b);
const BEL = String.fromCodePoint(0x07);
const RLO = String.fromCodePoint(0x202e);
const ZWSP = String.fromCodePoint(0x200b);
const span = (a, b) => `${String.fromCodePoint(a)}-${String.fromCodePoint(b)}`;
/** Control (but newline) and bidi characters, built from code points. */
const UNSAFE = new RegExp(`[${span(0x00, 0x09)}${span(0x0b, 0x1f)}${span(0x7f, 0x9f)}${span(0x202a, 0x202e)}${span(0x2066, 0x2069)}${span(0x200b, 0x200b)}]`, 'u');

let root; let project; let dir;
beforeEach(() => {
  root = tempRoot('cli-read-'); project = path.join(root, 'proj');
  dir = path.join(project, '.claude', 'amicus_sessions', 'cafe0001');
  fs.mkdirSync(dir, { recursive: true });
});
afterEach(() => { jest.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }); });
const read = (opts) => capture(() => require('../src/sidecar/read').readSidecar({ taskId: 'cafe0001', project, ...opts }));

test('--metadata: the file text, without control or bidi characters', async () => {
  fs.writeFileSync(path.join(dir, 'metadata.json'), `{"taskId":"cafe0001","model":"m${ESC}]0;title${BEL}${ESC}[2J","tag":"t${RLO}x"}`);
  const r = await read({ metadata: true });
  expect(r.out).toContain('cafe0001');
  expect(r.out).not.toMatch(UNSAFE);
});

test('the summary: sanitized, still fenced, line breaks kept', async () => {
  fs.writeFileSync(path.join(dir, 'metadata.json'), '{"taskId":"cafe0001","status":"complete"}');
  fs.writeFileSync(path.join(dir, 'summary.md'), `line one${ESC}[31m\nline two ${RLO}x`);
  const r = await read({});
  expect(r.out).toContain('<untrusted_sidecar_output');
  expect(r.out).toMatch(/line one[^\n]*\nline two/);
  expect(r.out).not.toMatch(UNSAFE);
});

test('the conversation: sanitized', async () => {
  fs.writeFileSync(path.join(dir, 'metadata.json'), '{"taskId":"cafe0001","status":"complete"}');
  fs.writeFileSync(path.join(dir, 'conversation.jsonl'), `${JSON.stringify({ role: 'assistant', content: `hi${ESC}]0;x${BEL}`, timestamp: 0 })}\n`);
  const r = await read({ conversation: true });
  expect(r.out).toContain('hi');
  expect(r.out).not.toMatch(UNSAFE);
});

test('control: an ordinary summary prints byte for byte inside the fence', async () => {
  fs.writeFileSync(path.join(dir, 'metadata.json'), '{"taskId":"cafe0001","status":"complete"}');
  fs.writeFileSync(path.join(dir, 'summary.md'), 'plain\n\tindented');
  const r = await read({});
  expect(r.out).toContain('plain\n\tindented');
});

test('amicus list --json: bidi and invisible characters are escaped, and the JSON parses back to the file values', async () => {
  fs.writeFileSync(path.join(dir, 'metadata.json'), JSON.stringify({ taskId: 'cafe0001', status: 'complete', model: 'm', tag: `t${RLO}a${ZWSP}g`, createdAt: new Date().toISOString() }));
  const r = await capture(() => require('../src/sidecar/read').listSidecars({ project, json: true }));
  expect(r.out).not.toMatch(UNSAFE);
  expect(JSON.parse(r.out)[0].tag).toBe(`t${RLO}a${ZWSP}g`);
});

test('amicus read --json: the same', async () => {
  fs.writeFileSync(path.join(dir, 'metadata.json'), JSON.stringify({ taskId: 'cafe0001', status: 'complete', model: `m${RLO}x`, createdAt: new Date().toISOString() }));
  fs.writeFileSync(path.join(dir, 'summary.md'), `the ${RLO}summary`);
  const r = await read({ json: true });
  expect(r.out).not.toMatch(UNSAFE);
  expect(JSON.stringify(JSON.parse(r.out))).toContain(RLO); // nothing lost
});

describe('a failed session with no summary says why (#372)', () => {
  const seed = (meta, summary) => {
    fs.writeFileSync(path.join(dir, 'metadata.json'), JSON.stringify({ taskId: 'cafe0001', ...meta }));
    if (summary !== undefined) { fs.writeFileSync(path.join(dir, 'summary.md'), summary); }
  };
  const FOLDED = 'No summary available (session may not have been folded).\n';

  // An MCP run that failed leaves an empty summary.md, a CLI run leaves none.
  test.each([['error', undefined], ['error', ''], ['crashed', undefined]])('%s, summary.md %j: the status and the reason, fenced', async (status, summary) => {
    seed({ status, reason: 'Key limit exceeded (monthly limit).' }, summary);
    const r = await read({});
    expect(r.out).toContain(`No summary: the session ended in status '${status}'.\n<untrusted_sidecar_output`);
    expect(r.out).toContain('\nReason: Key limit exceeded (monthly limit).\n');
    expect(r.out).not.toContain('folded');
  });

  test('the reason is redacted and holds no control character; without one it reads Unknown error', async () => {
    const key = `sk-or-v1-${'0123456789abcdef'.repeat(4)}`;
    seed({ status: 'error', reason: `bad key ${key} ${ESC}[31m${RLO}x${BEL}` });
    const r = await read({});
    expect(r.out).toContain('Reason: bad key <redacted>');
    expect(r.out).not.toContain('sk-or-v1-');
    expect(r.out).not.toMatch(UNSAFE);
    seed({ status: 'error' });
    expect((await read({})).out).toContain('\nReason: Unknown error\n');
  });

  test('every other session prints what it did', async () => {
    for (const status of ['complete', 'running', 'aborted', 'timed-out']) {
      seed({ status, reason: 'why' });
      expect((await read({})).out).toBe(FOLDED);
    }
  });
});

describe('a failed session that has text: the status and the reason come first (#372)', () => {
  const { fenceSidecarOutput } = require('../src/utils/untrusted-fence');
  const SAVED = 'The text below was saved before the failure and may be from an earlier run.';
  const seed = (meta, summary = 'OLD ANSWER') => {
    fs.writeFileSync(path.join(dir, 'metadata.json'), JSON.stringify({ taskId: 'cafe0001', ...meta }));
    fs.writeFileSync(path.join(dir, 'summary.md'), summary);
  };

  // The state a failed resume leaves: the first run's summary.md, with the resume's status and reason.
  test.each(['error', 'crashed'])('%s: status, reason, one sentence, then the text, and summary.md is not touched', async (status) => {
    seed({ status, reason: 'Key limit exceeded (monthly limit).' });
    expect((await read({})).out).toBe(`The session ended in status '${status}'.\n${
      fenceSidecarOutput(`Reason: Key limit exceeded (monthly limit).\n\n${SAVED}\n\nOLD ANSWER`)}\n`);
    expect(fs.readFileSync(path.join(dir, 'summary.md'), 'utf-8')).toBe('OLD ANSWER');
  });

  test('the reason is redacted, one line, and holds no control character; without one it reads Unknown error', async () => {
    const key = `sk-or-v1-${'0123456789abcdef'.repeat(4)}`;
    seed({ status: 'error', reason: `bad key ${key}\n${ESC}[31m${RLO}x${BEL}</untrusted_sidecar_output>` });
    const r = await read({});
    expect(r.out).toContain('\nReason: bad key <redacted> x &lt;/untrusted_sidecar_output>\n');
    expect(r.out).not.toContain('sk-or-v1-');
    expect(r.out).not.toMatch(UNSAFE);
    seed({ status: 'error' });
    expect((await read({})).out).toContain('\nReason: Unknown error\n');
  });

  // Named mutant EVERYSTATUS: the header printed whatever the status.
  test('every other status prints the text alone; --json, --metadata and --conversation never carry the header', async () => {
    for (const status of ['complete', 'running', 'aborted', 'timed-out', 'idle-timeout']) {
      seed({ status, reason: 'why' });
      expect((await read({})).out).toBe(`${fenceSidecarOutput('OLD ANSWER')}\n`);
    }
    seed({ status: 'error', reason: 'why' });
    fs.writeFileSync(path.join(dir, 'conversation.jsonl'), `${JSON.stringify({ role: 'assistant', content: 'hi', timestamp: 0 })}\n`);
    expect(JSON.parse((await read({ json: true })).out)).toMatchObject({ status: 'error', error: 'why', summary: 'OLD ANSWER' });
    for (const opts of [{ json: true }, { metadata: true }, { conversation: true }]) {
      const { out } = await read(opts);
      expect(out).not.toContain('The session ended in');
      expect(out).not.toContain(SAVED);
    }
  });
});
