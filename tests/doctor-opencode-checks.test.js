'use strict';

/** The `engine-db` and `opencode-config` doctor rows (issue 364). Real files in a throwaway home. */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { evaluateEngineDb, evaluateOpencodeConfig } = require('../src/utils/doctor-opencode-checks');
const { runDoctorChecks } = require('../src/cli-handlers-doctor');
const { makeBaseDeps } = require('./helpers/doctor-base-deps');

let home;
beforeEach(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), 'amicus-doctor-oc-')); });
afterEach(() => { fs.rmSync(home, { recursive: true, force: true }); });

const deps = (env = {}, more = {}) => ({ opencodeWhere: { env, home, configPath: path.join(home, 'amicus.json'), ...more } });
const put = (rel, text) => {
  const file = path.join(home, ...rel.split('/'));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
};
const SQLITE = Buffer.concat([Buffer.from('SQLite format 3\0'), Buffer.alloc(84)]);
const GARBAGE = 'not a sqlite database at all, just text';
const DATA = '.local/share/opencode';
const CONFIG = '.config/opencode';
const TOP = '{"permissions":[{"action":"edit","resource":"*","effect":"deny"}]}';

describe('engine-db row', () => {
  test('shows the path before the file exists', () => {
    const r = evaluateEngineDb(deps());
    expect(r).toMatchObject({ id: 'engine-db', name: 'Engine database', status: 'ok', hint: null });
    expect(r.message).toContain(path.join(home, '.local', 'share', 'opencode', 'amicus.db'));
    expect(r.message).toContain('not created yet');
  });

  test('follows XDG_DATA_HOME', () => {
    const r = evaluateEngineDb(deps({ XDG_DATA_HOME: path.join(home, 'xdg') }));
    expect(r.message).toContain(path.join(home, 'xdg', 'opencode', 'amicus.db'));
  });

  test.each([['a SQLite file', SQLITE], ['an empty file', Buffer.alloc(0)]])('%s is ok', (_n, bytes) => {
    put(`${DATA}/amicus.db`, bytes);
    put(`${DATA}/opencode.db`, bytes);
    const r = evaluateEngineDb(deps());
    expect(r.status).toBe('ok');
    expect(r.message).not.toContain('not created yet');
  });

  test("warns when Amicus's own file is not a database", () => {
    const file = put(`${DATA}/amicus.db`, GARBAGE);
    const r = evaluateEngineDb(deps());
    expect(r.status).toBe('warn');
    expect(r.message).toContain(`${file} is not a SQLite database`);
    expect(r.hint).toContain('move');
  });

  test('warns about an unusable shared file, and says what it affects', () => {
    const file = put(`${DATA}/opencode.db`, GARBAGE);
    const r = evaluateEngineDb(deps());
    expect(r.status).toBe('warn');
    expect(r.message).toContain(`${file} is not a SQLite database`);
    expect(r.message).toContain('interactive resume');
  });

  test('checks the shared file OPENCODE_DB names, joined to the data folder when bare', () => {
    const file = put(`${DATA}/mine.db`, GARBAGE);
    const r = evaluateEngineDb(deps({ OPENCODE_DB: 'mine.db' }));
    expect(r.message).toContain(`${file} is not a SQLite database`);
  });
});

describe('opencode-config row', () => {
  const row = (env) => evaluateOpencodeConfig(deps(env));

  test('no config at all is ok', () => {
    expect(row()).toEqual({ id: 'opencode-config', name: 'OpenCode config', status: 'ok',
      message: 'no OpenCode 2 `permissions` setting found', hint: null });
  });

  test.each([
    [`${CONFIG}/opencode.json`, TOP],
    [`${CONFIG}/opencode.jsonc`, '// note\n{ "a": "//not a comment, }", /* c */ "permissions": [], }'],
    [`${CONFIG}/config.json`, '{"permissions":null}'],
    [`${CONFIG}/opencode.json`, '{"agent":{"x":{"permissions":[]}}}'],
    [`${CONFIG}/opencode.json`, '{"agents":{"x":{"permissions":[]}}}'],
    [`${CONFIG}/opencode.json`, '{"mode":{"x":{"permissions":[]}}}'],
    ['.opencode/opencode.json', TOP],
    ['.opencode/opencode.jsonc', TOP],
  ])('warns for %s holding %s', (rel, text) => {
    const file = put(rel, text);
    const r = row();
    expect(r.status).toBe('warn');
    expect(r.message).toContain(file);
    expect(r.hint).toContain('`permission`');
  });

  test('reads OPENCODE_CONFIG_DIR and OPENCODE_CONFIG', () => {
    const inDir = put('cfgdir/opencode.json', TOP);
    const single = put('elsewhere/custom.json', TOP);
    const r = row({ OPENCODE_CONFIG_DIR: path.join(home, 'cfgdir'), OPENCODE_CONFIG: single });
    expect(r.message).toContain(inDir);
    expect(r.message).toContain(single);
  });

  test('follows XDG_CONFIG_HOME', () => {
    const file = put('xdgc/opencode/opencode.json', TOP);
    expect(row({ XDG_CONFIG_HOME: path.join(home, 'xdgc') }).message).toContain(file);
  });

  test.each([
    [`${CONFIG}/opencode.json`, '{"permission":{"edit":"deny"}}'],
    [`${CONFIG}/opencode.json`, '{"agent":{"x":{"permission":{}}}}'],
    ['.opencode/config.json', TOP], // the engine does not read this one (measured)
    [`${CONFIG}/opencode.json`, '[1,2]'],
  ])('stays ok for %s holding %s', (rel, text) => {
    put(rel, text);
    expect(row().status).toBe('ok');
  });

  test.each([['does not parse', '{ this is not json'], ['is a directory', null]])('says it could not check a file that %s', (_n, text) => {
    const file = path.join(home, '.config', 'opencode', 'opencode.json');
    if (text === null) { fs.mkdirSync(file, { recursive: true }); } else { put(`${CONFIG}/opencode.json`, text); }
    const r = row();
    expect(r.status).toBe('warn');
    expect(r.message).toBe(`could not check ${file}`);
  });

  test('never quotes the file contents', () => {
    put(`${CONFIG}/opencode.json`, '{"permissions":[],"provider":{"p":{"options":{"apiKey":"sk-secret"}}}}');
    expect(JSON.stringify(row())).not.toContain('sk-secret');
  });
});

describe('opencode-config row, project files', () => {
  const trusted = { AMICUS_TRUST_PROJECT_CONFIG: '1' };
  const project = () => path.join(home, 'work', 'project');
  const row = (env, cwd = project()) => evaluateOpencodeConfig(deps(env, { cwd }));
  beforeEach(() => { fs.mkdirSync(project(), { recursive: true }); });

  test.each(['work/project/opencode.json', 'work/project/opencode.jsonc', 'work/project/.opencode/opencode.json', 'work/opencode.json'])(
    'warns for %s when the project is trusted', (rel) => {
      const file = put(rel, TOP);
      const r = row(trusted);
      expect(r.status).toBe('warn');
      expect(r.message).toContain(file);
    });

  test('notes, without warning, a project file the engine is told to ignore', () => {
    const file = put('work/project/opencode.json', TOP);
    const r = row({});
    expect(r.status).toBe('ok');
    expect(r.message).toContain(`${file} is ignored unless the project is trusted`);
  });

  test('does not look above the repository root', () => {
    fs.mkdirSync(path.join(project(), '.git'));
    put('work/opencode.json', TOP);
    expect(row(trusted).status).toBe('ok');
  });

  test('reads the trust setting from the amicus config', () => {
    fs.writeFileSync(path.join(home, 'amicus.json'), '{"trustProjectConfig":true}');
    put('work/project/opencode.json', TOP);
    expect(row({}).status).toBe('warn');
  });
});

describe('unreadable database and missing deps', () => {
  test.each(['amicus.db', 'opencode.db'])('a directory where %s should be is a warning, not an error', (name) => {
    fs.mkdirSync(path.join(home, '.local', 'share', 'opencode', name), { recursive: true });
    const r = evaluateEngineDb(deps());
    expect(r.status).toBe('warn');
    expect(r.message).toContain('could not be read');
  });

  test('both rows take no argument', () => {
    expect(() => [evaluateEngineDb(), evaluateOpencodeConfig()]).not.toThrow();
  });
});

test('runDoctorChecks carries both rows', async () => {
  const checks = await runDoctorChecks({ ...makeBaseDeps(), ...deps() });
  expect(checks.map((c) => c.id)).toEqual(expect.arrayContaining(['engine-db', 'opencode-config']));
});
