// tests/council/council-agents.test.js
'use strict';

const path = require('path');
const { buildCouncilAgents } = require('../../src/council/council-agents');
const seatTools = require('../../src/council/seat-tools');
const { sealedExternalDirectory } = require('../../src/council/tool-output-glob');

const env = { XDG_DATA_HOME: path.join(path.sep, 'x', 'data') };
const ext = sealedExternalDirectory(env);

// The shape buildCouncilAgents returned at 1d443d14, written out by hand.
function handExpected(tools) {
  return {
    'council-support': {
      description: 'Council support role (repair, judge, debate, chair): no tools — the material is in the briefing.',
      mode: 'primary',
      tools: { '*': false },
      permission: { edit: 'deny', bash: 'deny', webfetch: 'deny', external_directory: ext },
    },
    'council-seat': {
      description: `Council stage-1 seat: tools ${tools.length ? tools.join(', ') : 'none'}.`,
      mode: 'primary',
      tools: { '*': false, ...Object.fromEntries(tools.map((t) => [t, true])) },
      permission: {
        edit: 'deny',
        bash: tools.includes('bash') ? 'allow' : 'deny',
        webfetch: tools.includes('webfetch') ? 'allow' : 'deny',
        external_directory: ext,
        ...(tools.includes('read')
          ? { read: { '*': 'allow', '*.env': 'deny', '*.env.*': 'deny', '*.envrc': 'deny' } } : {}),
      },
    },
  };
}

describe('buildCouncilAgents without judgeTools', () => {
  test.each([[[]], [['webfetch']], [['glob', 'grep', 'read']]])('tools %j is unchanged from before the judge agent', (tools) => {
    const agents = buildCouncilAgents({ tools, env });
    expect(Object.keys(agents).sort()).toEqual(['council-seat', 'council-support']);
    expect(agents).toEqual(handExpected(tools));
  });
  test.each([[null], [[]], [undefined]])('judgeTools %j adds no judge agent', (judgeTools) => {
    expect(Object.keys(buildCouncilAgents({ tools: ['read'], judgeTools, env })).sort())
      .toEqual(['council-seat', 'council-support']);
  });
  test('seat-tools re-exports the same function', () => {
    expect(seatTools.buildCouncilAgents).toBe(buildCouncilAgents);
  });
});

describe('buildCouncilAgents with judgeTools', () => {
  const agents = buildCouncilAgents({ tools: ['glob', 'grep', 'read', 'webfetch'], judgeTools: ['glob', 'grep', 'read'], env });
  const judge = agents['council-judge'];
  test('registers the judge beside the other two', () => {
    expect(Object.keys(agents).sort()).toEqual(['council-judge', 'council-seat', 'council-support']);
  });
  test('the judge gets exactly the judge tools, not the seat tools', () => {
    expect(judge.tools).toEqual({ '*': false, glob: true, grep: true, read: true });
    expect(judge.permission.webfetch).toBe('deny');
    expect(judge.permission.bash).toBe('deny');
    expect(judge.permission.edit).toBe('deny');
  });
  test('the sealed external_directory and the nested read denials equal the seat\'s', () => {
    expect(judge.permission.external_directory).toEqual(agents['council-seat'].permission.external_directory);
    expect(judge.permission.external_directory).toEqual(ext);
    expect(judge.permission.read).toEqual(agents['council-seat'].permission.read);
    expect(judge.permission.read).toEqual({ '*': 'allow', '*.env': 'deny', '*.env.*': 'deny', '*.envrc': 'deny' });
  });
  test('mode is primary and the description names read, glob and grep', () => {
    expect(judge.mode).toBe('primary');
    expect(judge.description).toMatch(/read/);
    expect(judge.description).toMatch(/glob/);
    expect(judge.description).toMatch(/grep/);
  });
  test('a judge without read gets no read permission key', () => {
    const a = buildCouncilAgents({ tools: [], judgeTools: ['grep'], env })['council-judge'];
    expect(a.permission).not.toHaveProperty('read');
  });
});
