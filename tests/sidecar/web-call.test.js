'use strict';

/** Issue 379: what the mirror records when a tool call ends, on the call and in conversation.jsonl. Shapes measured on engine 1.19.6. */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { createMirrorState, mirrorMessages, logMessage } = require('../../src/sidecar/conversation-mirror');

const NOW = () => '2026-12-27T00:00:00.000Z';
const URL_A = 'https://a.org/x';
const part = (tool, state, id = 'c1') => ({ id, type: 'tool', tool, state });
const opened = (over = {}) => part('webfetch', { status: 'completed', input: { url: URL_A, format: 'markdown' },
  output: 'x'.repeat(5200), title: `${URL_A} (text/html)`, metadata: { truncated: false }, ...over });
const failed = (error, input = { url: URL_A }) => part('webfetch', { status: 'error', input, error });
const running = (tool, input) => part(tool, { status: 'running', input });
const message = (...parts) => ({ info: { role: 'assistant', id: 'm1', time: {} }, parts });

/** Mirror each list of parts as one poll; every line the log gets, and the state. */
function mirror(...polls) {
  const state = createMirrorState();
  const lines = polls.flatMap((parts) => mirrorMessages([message(...parts)], state, { now: NOW }).appendLines);
  return { state, lines, results: lines.filter((l) => l.type === 'tool_result') };
}

describe('the log line of a finished web call', () => {
  test('has the shape of the result line the mirror already writes', () => {
    expect(mirror([opened()]).results).toEqual([{ role: 'tool', type: 'tool_result', toolUseId: 'c1', isError: false,
      content: `webfetch ${URL_A}: opened, 5,200 characters, text/html`, timestamp: NOW() }]);
  });

  test.each([
    ['one character', opened({ output: 'x' }), `webfetch ${URL_A}: opened, 1 character, text/html`],
    ['an empty page', opened({ output: '' }), `webfetch ${URL_A}: opened, 0 characters, text/html`],
    ['a long page', opened({ metadata: { truncated: true } }), `webfetch ${URL_A}: opened, long page, cut short, text/html`],
    ['no type known', opened({ title: '' }), `webfetch ${URL_A}: opened, 5,200 characters`],
    ['a status code', failed(`StatusCode: non 2xx status code (404 GET ${URL_A})`), `webfetch ${URL_A}: could not be opened (404)`],
    ['no connection', failed(`Transport error (GET ${URL_A})`), `webfetch ${URL_A}: could not be opened`],
    ['no address', failed('Invalid arguments', { nope: 1 }), 'webfetch: could not be opened'],
    ['a search', part('websearch', { status: 'completed', input: { query: 'q' }, output: '{"results":[]}' }), 'websearch: results received'],
    ['a failed search', part('websearch', { status: 'error', input: { query: 'q' }, error: 'x' }), 'websearch: failed'],
    ['a search Exa refused in a finished call', part('websearch', { status: 'completed', input: { query: 'q' }, output: 'web_search_exa error (429): x' }), 'websearch: failed'],
  ])('%s', (_name, p, content) => {
    const { results } = mirror([p]);
    expect(results.map((l) => l.content)).toEqual([content]);
    expect(results[0].isError).toBe(/failed|could not/.test(content));
  });

  // Named mutant "WEBCALLSILENT": no warning in the catch.
  test('an outcome that cannot be read is logged once, with no address and no page text', () => {
    const { logger } = require('../../src/utils/logger');
    const warn = jest.spyOn(logger, 'warn').mockImplementation(() => {});
    try {
      const bad = opened();
      Object.defineProperty(bad.state, 'output', { get() { throw new Error(`secret words of ${URL_A}`); } });
      mirror([bad], [bad]);
      expect(warn.mock.calls).toEqual([['The result of a tool call could not be read, so it is missing from the sources record', { tool: 'webfetch', error: 'Error' }]]);
    } finally { warn.mockRestore(); }
  });

  // Named mutant "WEBCALLTHROWS": read the outcome outside the try.
  test('an outcome that cannot be read costs the record, not the poll', () => {
    const bad = failed({ toString: 1, valueOf: 1 });
    const { state, lines } = mirror([bad, { id: 't1', type: 'text', text: 'hello' }], [bad]);
    expect(lines.map((l) => l.type || l.content)).toEqual(['tool_use', 'hello']);
    expect([state.settledToolCallIds.has('c1'), state.pendingToolCalls.size]).toEqual([true, 0]);
  });

  test('another tool gets an outcome on its call and no line, so its log is unchanged', () => {
    const { state, lines } = mirror([part('read', { status: 'completed', input: { filePath: 'a' }, output: 'see https://b.org/y' })]);
    expect(lines).toEqual([{ role: 'assistant', type: 'tool_use', toolCall: { id: 'c1', name: 'read', input: { filePath: 'a' } }, timestamp: NOW() }]);
    expect(state.toolCalls[0].outcome).toEqual({ status: 'opened', addresses: ['b.org/y'] });
  });
});

describe('the call', () => {
  test('a call is settled once, however often it is polled', () => {
    const { results } = mirror([running('webfetch', { url: URL_A })], [opened()], [opened()], [opened()]);
    expect(results).toHaveLength(1);
  });

  test('a running call has no outcome and no line', () => {
    const { state, results } = mirror([running('webfetch', { url: URL_A })]);
    expect(results).toEqual([]);
    expect('outcome' in state.toolCalls[0]).toBe(false);
  });

  test('the input is the finished one', () => {
    const { state } = mirror([running('webfetch', {})], [opened()]);
    expect(state.toolCalls[0]).toMatchObject({ input: { url: URL_A }, outcome: { status: 'opened', url: URL_A, chars: 5200 } });
  });

  // Named mutant "MIRRORLOGSOUTCOME": `toolCall,` for `toolCall: { ...toolCall }` in conversation-mirror.js; reddens this test.
  test('a call first seen when finished is logged without its outcome', () => {
    expect(mirror([opened()]).lines[0].toolCall).toEqual({ id: 'c1', name: 'webfetch', input: { url: URL_A, format: 'markdown' } });
  });

  test('a call the cap dropped still gets its line', () => {
    const others = Array.from({ length: 2000 }, (_, i) => part('read', { status: 'running', input: {} }, `r${i}`));
    const { state, results } = mirror([running('webfetch', { url: URL_A }), ...others], [opened(), ...others]);
    expect(state.toolCalls.some((c) => c.id === 'c1')).toBe(false);
    expect(results).toHaveLength(1);
  });

  test('a finished part with nothing usable in it never throws: a throw here would end the leg', () => {
    for (const state of [{ status: 'completed' }, { status: 'error' }, { status: 'completed', input: null, output: { a: 1 }, title: 7, metadata: null },
      { status: 'error', input: { url: 5 }, error: { a: 1 } }]) {
      expect(mirror([part('webfetch', state)]).results).toHaveLength(1);
    }
  });
});

describe('the readers of conversation.jsonl', () => {
  let dir;
  let jsonl;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'web-call-'));
    const file = path.join(dir, 'conversation.jsonl');
    mirror([running('webfetch', { url: URL_A })], [failed(`StatusCode: non 2xx status code (404 GET ${URL_A})`)]).lines.forEach((l) => logMessage(file, l));
    jsonl = fs.readFileSync(file, 'utf-8');
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  test('progress still counts and names the assistant\'s own lines', () => {
    const { readProgress } = require('../../src/sidecar/progress');
    expect(readProgress(dir)).toMatchObject({ messages: 1, latest: 'Using webfetch', latestPreview: null });
    const { readLegState } = require('../../src/sidecar/wave-progress');
    expect(readLegState({ label: 'a', dir })).toMatchObject({ messages: 1, latest: 'Using webfetch' });
  });

  test('a read, a continue and a resume show it as a tool error', () => {
    const { formatConversation, formatForResume } = require('../../src/sidecar/session-conversation');
    for (const format of [formatConversation, formatForResume]) {
      expect(format(jsonl)).toContain(`] Tool error: webfetch ${URL_A}: could not be opened (404)`);
    }
  });

  // Named mutant "RESUMELOGSOUTCOMEAGAIN": drop the settledToolCallIds line in interactive-mirror.js :: unloggedLines; reddens this test.
  test('a resume logs an outcome the log lacks, and never one it holds', () => {
    const { unloggedLines } = require('../../src/sidecar/interactive-mirror');
    const messages = [message(opened())];
    const cutOff = jsonl.split('\n')[0]; // the call was logged, its outcome was not
    const added = unloggedLines(messages, cutOff, { now: NOW });
    expect(added.map((l) => l.content)).toEqual([`webfetch ${URL_A}: opened, 5,200 characters, text/html`]);
    expect(unloggedLines(messages, [cutOff, ...added.map((l) => JSON.stringify(l))].join('\n'), { now: NOW })).toEqual([]);
  });
});
