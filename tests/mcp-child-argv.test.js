// tests/mcp-child-argv.test.js
'use strict';

/**
 * src/mcp-child-argv.js :: buildChildArgv, the one rule for the argv of a child the MCP server
 * starts. Strings only: nothing is spawned. The round trip runs the child's own parser
 * (src/cli.js :: parseArgs) over what the builder emits.
 */
const { buildChildArgv, ChildArgvRefused, COMMANDS, BOOL } = require('../src/mcp-child-argv');
const { parseArgs } = require('../src/cli');

const C = String.fromCharCode;
const ABS = process.platform === 'win32' ? 'C:\\proj dir\\x' : '/proj dir/x';

/** One accepted value per valued flag of every command. */
const SAMPLE = {
  'prompt-file': `${ABS}/briefing.md`, 'task-id': 'a1b2c3d4', client: 'cowork',
  model: 'openrouter/google/gemini-3-flash-preview', agent: 'Build', thinking: 'high', timeout: '30',
  'context-turns': '25', 'context-since': '2h', 'context-max-tokens': '40000', 'summary-length': 'Verbose',
  'cowork-process': 'modest-laughing-goodall', 'session-id': 'f58f2782-fc8c-41bc-afbc-e0c130b91aaf',
  position: 'left', 'max-cost': '2.5', template: 'a=b c"d \'e', tag: 'sprint-42', cwd: ABS, gateway: 'openrouter',
  models: 'gemini,openrouter/x/y:free', 'wave-id': 'w1w2w3w4', 'run-id': 'r1r2r3r4', 'out-dir': `${ABS}/council-r1`,
  chair: 'deepseek', critic: 'gpt', lenses: 'security review,cost', 'council-name': 'budget',
  'dropped-members': JSON.stringify([{ member: 'deepseek', reason: 'not "listed" here' }]),
  'claude-review': `${ABS}/review.md`, intent: 'task', tools: 'webfetch,websearch', coverage: `${ABS}/coverage.json`,
  'tree-ref': 'origin/main~2', 'tree-roots': JSON.stringify([ABS, `${ABS}/sub dir`]),
};
/** What src/cli.js :: parseValue makes of a sample. */
const parsedValue = (flag, v) => {
  if (['timeout', 'context-turns', 'context-max-tokens'].includes(flag)) { return parseInt(v, 10); }
  if (flag === 'max-cost') { return parseFloat(v); }
  if (flag === 'summary-length') { return v.toLowerCase(); }
  return v;
};
const commands = Object.keys(COMMANDS);
const head = (name) => [...name.split(' '), ...(COMMANDS[name].positionals ? ['t1'] : [])];
const refusal = (list) => { try { buildChildArgv(list); } catch (err) { return err; } return null; };

describe('buildChildArgv: the table', () => {
  test('every valued flag of every command has a sample here', () => {
    const missing = [];
    for (const name of commands) {
      for (const [flag, r] of Object.entries(COMMANDS[name].flags)) {
        if (r !== BOOL && !(flag in SAMPLE)) { missing.push(`${name} --${flag}`); }
      }
    }
    expect(missing).toEqual([]);
  });

  test.each(commands)('%s: each valued flag leaves as ONE --flag=value token, and the child reads back that flag and value', (name) => {
    for (const [flag, r] of Object.entries(COMMANDS[name].flags)) {
      if (r === BOOL) { continue; }
      const out = buildChildArgv([...head(name), `--${flag}`, SAMPLE[flag]]);
      expect(out).toEqual([...head(name), `--${flag}=${SAMPLE[flag]}`]);
      const parsed = parseArgs(out);
      expect(parsed._).toEqual(head(name));
      expect([...parsed.__explicit]).toEqual([flag]);
      expect(parsed[flag]).toEqual(parsedValue(flag, SAMPLE[flag]));
    }
  });

  test('a flag that takes no value is passed bare', () => {
    expect(buildChildArgv(['fanout', '--json', '--no-context'])).toEqual(['fanout', '--json', '--no-context']);
    expect(buildChildArgv(['resume', 't1', '--no-ui', '--agent', 'build'])).toEqual(['resume', 't1', '--no-ui', '--agent=build']);
  });

  test('an amount in the exponent form String(number) writes passes as one value, and the child reads that number', () => {
    for (const n of [1e-9, 1e-7, 1e21]) {
      const out = buildChildArgv(['start', '--max-cost', String(n)]);
      expect(out).toEqual(['start', `--max-cost=${String(n)}`]);
      expect(parseArgs(out)['max-cost']).toBe(n);
    }
    expect(refusal(['start', '--max-cost', '1e-9x'])).toBeInstanceOf(ChildArgvRefused);
    expect(refusal(['start', '--max-cost', 'e-9'])).toBeInstanceOf(ChildArgvRefused);
  });

  // #307 step 3b. Named mutant ROOTSANYJSON (mcp-child-argv.js: any JSON array for --tree-roots).
  test('council run: --tree is bare; --tree-ref takes a git ref; --tree-roots a JSON array of absolute paths', () => {
    const cr = ['council', 'run'];
    expect(buildChildArgv([...cr, '--tree', '--tree-roots', '[]'])).toEqual([...cr, '--tree', '--tree-roots=[]']);
    for (const bad of ['a b', 'ref:x', `a${C(10)}b`]) { expect(refusal([...cr, '--tree-ref', bad])).toBeInstanceOf(ChildArgvRefused); }
    for (const bad of ['{}', '["rel/dir"]', '[""]', '[1]', 'x']) { expect(refusal([...cr, '--tree-roots', bad])).toBeInstanceOf(ChildArgvRefused); }
    expect(String(refusal([...cr, '--tree-ref', 'zz qq']).message)).toContain('treeRef (--tree-ref)');
    expect(String(refusal([...cr, '--tree-ref', 'zz qq']).message)).not.toContain('zz');
  });

  test('setup takes nothing', () => {
    expect(buildChildArgv(['setup'])).toEqual(['setup']);
  });
});

describe('buildChildArgv: refusals', () => {
  test('a valued flag owns the next element whatever it holds; a value that starts with - is refused', () => {
    const err = refusal(['start', '--tag', '--json']);
    expect(err).toBeInstanceOf(ChildArgvRefused);
    expect(err.code).toBe('CHILD_ARGV_REFUSED');
    expect(err.message).toBe("refused before start: the value for tag (--tag) must not start with '-'");
    expect(refusal(['start', '--template', '--cwd', ABS]).message).toContain('the value for --template');
  });

  test('template and council-name refuse a leading - by their own rule, not only by the general check', () => {
    const rules = [COMMANDS.start.flags.template, COMMANDS.fanout.flags.template, COMMANDS['council run'].flags['council-name']];
    for (const r of rules) {
      expect([r.test('-x'), r.test('--json'), r.test('review'), r.test('templates/plain.md'), r.test('x'.repeat(501))])
        .toEqual([false, false, true, true, false]);
    }
  });

  // V1..V8 are values that must never be read as options. The message names the argument, never the value.
  const LABEL = {
    template: '--template', cwd: '--cwd', tag: 'tag (--tag)', 'cowork-process': 'coworkProcess (--cowork-process)',
    'context-since': 'contextSince (--context-since)', model: 'model (--model)',
  };
  const VALUES = ['--on-complete=x', '--mcp=a=b', '--mcp-config=x', '-x', '--', '--trust-project-config',
    `a${C(10)}b`, `a${C(9)}b`, `a${C(127)}`, `a${C(0)}`, ''];
  test.each(['template', 'cwd', 'tag', 'cowork-process', 'context-since', 'model'])('start --%s: every listed value is refused', (flag) => {
    for (const v of VALUES) {
      const err = refusal(['start', `--${flag}`, v]);
      expect(err).toBeInstanceOf(ChildArgvRefused);
      expect(err.message.startsWith(`refused before start: the value for ${LABEL[flag]} `)).toBe(true);
      if (v.length > 2) { expect(err.message.includes(v)).toBe(false); }
    }
  });

  test.each([
    [['start', '--context-since', '2 hours'], 'must be a duration'],
    [['start', '--timeout', 'NaN'], 'must be a positive number'],
    [['start', '--context-turns', '2.5'], 'must be a whole number'],
    [['fanout', '--models', 'a b,c/d'], 'model aliases'],
    [['council', 'run', '--lenses', 'cost,-x'], 'lens names'],
    [['council', 'run', '--dropped-members', '{}'], 'JSON array'],
    [['start', '--cwd', 'relative/dir'], 'absolute path'],
    [['start', '--client', 'claude-code'], 'must be one of'],
    [['continue', 't1', '--gateway', 'none'], 'must be one of'],
    [['start', '--cowork-process', '../x'], 'Cowork process name'],
    [['start', '--tag', 'a=b'], 'task id'],
    [['council', 'run', '--tools', 'Read'], 'tool ids'],
    [['start', '--tag'], 'is missing'],
  ])('%j is refused (%s)', (list, why) => {
    const err = refusal(list);
    expect(err).toBeInstanceOf(ChildArgvRefused);
    expect(err.message).toContain(why);
  });

  test.each([
    [['start', '--on-complete', 'x']], [['fanout', '--mcp', 'a=b']], [['fanout', '--mcp-config', ABS]],
    [['resume', 't1', '--trust-project-config']], [['start', '--json']], [['setup', '--json']],
    [['start', 'stray']], [['continue', 't1', '--prompt', 'p']], [['start', '--model', 'a/b', 'stray']],
  ])('a flag or token outside the command table is refused (row %#)', (list) => {
    const err = refusal(list);
    expect(err).toBeInstanceOf(ChildArgvRefused);
    expect(err.message).toMatch(/does not pass that option to /);
  });

  test.each([[['resume', '--json']], [['resume', '-o']], [['resume', '--']], [['resume', '-x']], [['continue']], [['resume', 'a/b']]])(
    'a positional must be a task id that does not start with - (row %#)', (list) => {
      const err = refusal(list);
      expect(err).toBeInstanceOf(ChildArgvRefused);
      expect(err.message).toMatch(/^refused before start: the value for taskId /);
    });

  test.each([[[]], [['council']], [['council', 'tally']], [['models']], [[42]], [undefined]])(
    'a command the MCP server does not start is refused: %j', (list) => {
      expect(refusal(list)).toBeInstanceOf(ChildArgvRefused);
    });
});

describe('why the rule is shaped this way (measured on src/cli.js :: parseArgs)', () => {
  test('a separate token that starts with -- is not taken as a value: it becomes an option of its own', () => {
    const p = parseArgs(['start', '--tag', '--json']);
    expect(p.tag).toBe(true);
    expect(p.json).toBe(true);
  });

  test('-- does not end the options, so it cannot shield a positional', () => {
    const p = parseArgs(['resume', '--', '-x']);
    expect(p._).toEqual(['resume']);
    expect(p['']).toBe('-x');
  });
});

describe('fix wave: amounts, repeated flags, wider controls, list items', () => {
  const { judgeChildArgv } = require('../src/mcp-child-argv');

  test('an amount passes only as the exact text String(number) writes for a positive finite number', () => {
    for (const n of [2.5, 30, 1e-9, 0.1 + 0.2, 1234567890, 1e21]) {
      const out = buildChildArgv(['start', '--max-cost', String(n)]);
      expect(out).toEqual(['start', `--max-cost=${String(n)}`]);
      expect(parseArgs(out)['max-cost']).toBe(n);
    }
    for (const bad of ['1e999', 'Infinity', 'NaN', '0x10', '+1', '0', '00', '1.50', '01', ' 1', '1 ', '1E5', '.5', '1.', '0.0']) {
      const err = refusal(['start', '--max-cost', bad]);
      expect(err).toBeInstanceOf(ChildArgvRefused);
      expect(err.message).toContain('must be a positive number written in its shortest form');
    }
  });

  test('a flag given twice in one list is refused, never last-one-wins', () => {
    const err = refusal(['start', '--tag', 'a', '--tag', 'b']);
    expect(err).toBeInstanceOf(ChildArgvRefused);
    expect(err.message).toBe('refused before start: tag (--tag) is given more than once');
    expect(refusal(['fanout', '--json', '--json'])).toBeInstanceOf(ChildArgvRefused);
  });

  test('C1 controls and the two Unicode line separators are refused like C0 controls', () => {
    for (const cp of [0x80, 0x85, 0x9f, 0x2028, 0x2029]) {
      const err = refusal(['start', '--template', `a${C(cp)}b`]);
      expect(err).toBeInstanceOf(ChildArgvRefused);
      expect(err.message).toContain('must not contain control characters');
    }
    expect(buildChildArgv(['start', '--template', `a${C(0xa0)}b`])).toHaveLength(2);
  });

  test('a list is judged item by item before it is joined: an item holding a comma is refused', () => {
    const list = (lenses) => ['council', 'run', '--lenses', lenses.join(',')];
    expect(judgeChildArgv(list(['cost', 'security review']), { lenses: ['cost', 'security review'] }))
      .toEqual(['council', 'run', '--lenses=cost,security review']);
    for (const items of [['a,b', 'c'], ['-x', 'c'], ['', 'c'], [1, 'c'], [`a${C(10)}`, 'c']]) {
      const err = (() => { try { judgeChildArgv(list(items.map(String)), { lenses: items }); } catch (e) { return e; } return null; })();
      expect(err).toBeInstanceOf(ChildArgvRefused);
      expect(err.message).toMatch(/^refused before start: an item of lenses \(--lenses\) /);
    }
    const m = (() => { try { judgeChildArgv(['fanout', '--models', 'a/b,c/d'], { models: ['a/b,c/d'] }); } catch (e) { return e; } return null; })();
    expect(m).toBeInstanceOf(ChildArgvRefused);
    expect(m.message).toContain('must not contain a comma');
  });
});
