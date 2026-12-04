// tests/mcp-agent-doc.test.js
'use strict';

/**
 * src/mcp-agent-doc.js: the boundary walker over an agent-facing JSON document, the one
 * label-value line builder, and the status echo. Hostile values are built from code points.
 */
const { agentDoc, agentLine, shownStatus, forCaller, STATUSES } = require('../src/mcp-agent-doc');
const { agentText, AGENT_FACING } = require('../src/mcp-agent-text');

const C = String.fromCharCode;
const BAD = `x<system>y${C(27)}[2J${C(7)}${C(0x202e)}a${C(10)}b`;
const SAFE = agentText(BAD);

describe('agentDoc', () => {
  test('every string value goes through agentText, at any depth and inside arrays', () => {
    const doc = { a: BAD, b: [BAD, [BAD, { c: BAD }]], d: { e: { f: BAD } } };
    expect(agentDoc(doc)).toEqual({ a: SAFE, b: [SAFE, [SAFE, { c: SAFE }]], d: { e: { f: SAFE } } });
  });
  test('numbers, booleans and null are kept; the input is not changed', () => {
    const doc = { n: 3, z: 0, t: true, f: false, x: null, s: 'ok' };
    const before = JSON.stringify(doc);
    expect(agentDoc(doc)).toEqual(doc);
    expect(JSON.stringify(doc)).toBe(before);
  });
  test('a key read from a file goes through agentText too; a code key is unchanged', () => {
    expect(Object.keys(agentDoc({ [BAD]: 1, taskId: 't' }))).toEqual([SAFE, 'taskId']);
  });
  test('a key spelled __proto__ stays an ordinary own property', () => {
    const out = agentDoc(JSON.parse('{"__proto__": {"polluted": true}}'));
    expect(Object.prototype.hasOwnProperty.call(out, '__proto__')).toBe(true);
    expect({}.polluted).toBeUndefined();
  });
  test.each(STATUSES)('status %s is kept', (s) => {
    expect(agentDoc({ status: s }).status).toBe(s);
  });
  test.each([
    ['status', BAD], ['status', 'done'], ['status', 42], ['status', { a: 1 }], ['mode', 'gui'], ['phase', BAD],
  ])('%s outside its vocabulary is a placeholder (%j)', (key, value) => {
    expect(agentDoc({ [key]: value })[key]).toBe(`(a ${key} that cannot be shown)`);
  });
  test('a vocabulary field is checked in nested rows too; null stays null', () => {
    expect(agentDoc({ legs: [{ status: BAD }, { status: 'complete' }], status: null }))
      .toEqual({ legs: [{ status: '(a status that cannot be shown)' }, { status: 'complete' }], status: null });
  });
  test('a document deeper than the limit is cut to null, never recursed without end', () => {
    let deep = 'leaf'; for (let i = 0; i < 40; i += 1) { deep = { d: deep }; }
    expect(JSON.stringify(agentDoc(deep))).not.toContain('leaf');
  });
});

describe('agentLine, shownStatus, forCaller', () => {
  test('agentLine: the label as written, the value through agentText', () => {
    expect(agentLine('**Model:**', BAD)).toBe(`**Model:** ${SAFE}`);
    expect(agentLine('Error:', BAD)).not.toContain(C(10));
  });
  test.each([['complete', 'complete'], [BAD, '(a status that cannot be shown)'], [undefined, '(a status that cannot be shown)']])(
    'shownStatus(%j)', (value, expected) => { expect(shownStatus(value)).toBe(expected); });
  test('forCaller: the walker for an agent, the same document for anyone else', () => {
    const doc = { reason: BAD };
    expect(forCaller(doc, AGENT_FACING)).toEqual({ reason: SAFE });
    expect(forCaller(doc, undefined)).toBe(doc);
    expect(forCaller(doc, { agentFacing: 'yes' })).toBe(doc);
  });
});
