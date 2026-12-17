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

  test("is an error when Amicus's own file is not a database", () => {
    const file = put(`${DATA}/amicus.db`, GARBAGE);
    const r = evaluateEngineDb(deps());
    expect(r.status).toBe('error');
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
  ])('is an error for %s holding %s', (rel, text) => {
    const file = put(rel, text);
    const r = row();
    expect(r.status).toBe('error');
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

  test.each([['broken JSON', '{ this is not json'], ['only blank space', ' \n\t'], ['only a comment', '// nothing yet\n']])(
    'is an error for a file holding %s, which the engine refuses (measured)', (_n, text) => {
      const file = put(`${CONFIG}/opencode.json`, text);
      const r = row();
      expect(r.status).toBe('error');
      expect(r.message).toContain(`${file} is not valid JSON`);
    });

  test('stays ok for an empty file (measured)', () => {
    put(`${CONFIG}/opencode.json`, '');
    expect(row().status).toBe('ok');
  });

  test.each([['is a directory', null], ['uses a substitution only the engine can resolve', '{"snapshot": {env:X}false}']])(
    'says it could not check a file that %s', (_n, text) => {
      const file = path.join(home, '.config', 'opencode', 'opencode.json');
      if (text === null) { fs.mkdirSync(file, { recursive: true }); } else { put(`${CONFIG}/opencode.json`, text); }
      const r = row();
      expect(r.status).toBe('warn');
      expect(r.message).toBe(`could not check ${file}`);
    });

  test('does not open a config file over 1 MiB', () => {
    const file = put(`${CONFIG}/opencode.json`, `{"a":"${'x'.repeat(1024 * 1024)}"}`);
    expect(row().message).toBe(`could not check ${file}`);
  });

  test.each([['comments', '/*'], ['strings', '"\\']])('stays fast on many unterminated %s', (_n, piece) => {
    put(`${CONFIG}/opencode.json`, piece.repeat(200000));
    const started = Date.now();
    expect(row().status).toBe('error');
    expect(Date.now() - started).toBeLessThan(3000);
  }, 120000);

  test('names both a file that sets permissions and one that does not parse', () => {
    const sets = put(`${CONFIG}/opencode.json`, TOP);
    const broken = put('.opencode/opencode.json', '{ nope');
    const r = row();
    expect(r.message).toContain(sets);
    expect(r.message).toContain(`${broken} is not valid JSON`);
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
    'is an error for %s when the project is trusted', (rel) => {
      const file = put(rel, TOP);
      const r = row(trusted);
      expect(r.status).toBe('error');
      expect(r.message).toContain(file);
    });

  test('names an untrusted project file without opening it', () => {
    const file = put('work/project/opencode.json', TOP);
    const read = jest.spyOn(fs, 'readFileSync');
    const r = row({});
    const opened = read.mock.calls.map((c) => c[0]);
    read.mockRestore();
    expect(r.status).toBe('ok');
    expect(r.message).toContain(`not read, because the project is not trusted: ${file} (set AMICUS_TRUST_PROJECT_CONFIG=1 to have doctor check them)`);
    expect(opened).not.toContain(file);
  });

  test('checks the folder the doctor deps name', () => {
    const file = put('other/opencode.json', TOP);
    const r = evaluateOpencodeConfig({ opencodeWhere: { env: trusted, home, configPath: path.join(home, 'amicus.json') },
      getCwd: () => path.join(home, 'other') });
    expect(r.message).toContain(file);
  });

  test('does not look above the repository root', () => {
    fs.mkdirSync(path.join(project(), '.git'));
    put('work/opencode.json', TOP);
    expect(row(trusted).status).toBe('ok');
  });

  test('reads the trust setting from the amicus config', () => {
    fs.writeFileSync(path.join(home, 'amicus.json'), '{"trustProjectConfig":true}');
    put('work/project/opencode.json', TOP);
    expect(row({}).status).toBe('error');
  });
});

describe('unreadable database and missing deps', () => {
  test.each([['amicus.db', 'error'], ['opencode.db', 'warn']])('a directory where %s should be is reported as %s', (name, status) => {
    fs.mkdirSync(path.join(home, '.local', 'share', 'opencode', name), { recursive: true });
    const r = evaluateEngineDb(deps());
    expect(r.status).toBe(status);
    expect(r.message).toContain('is not a regular file');
  });

  test.each(['amicus.db', 'opencode.db'])('never opens %s when it is not a regular file (a FIFO would block)', (name) => {
    const file = put(`${DATA}/${name}`, '');
    const real = fs.statSync;
    jest.spyOn(fs, 'statSync').mockImplementation((p, o) => (p === file ? { isFile: () => false } : real(p, o)));
    const open = jest.spyOn(fs, 'openSync');
    try {
      expect(evaluateEngineDb(deps()).message).toContain(`${file} is not a regular file`);
      expect(open.mock.calls.map((c) => c[0])).not.toContain(file);
    } finally { jest.restoreAllMocks(); }
  });

  test('names both databases when both are unusable', () => {
    const own = put(`${DATA}/amicus.db`, GARBAGE);
    const shared = put(`${DATA}/opencode.db`, GARBAGE);
    const r = evaluateEngineDb(deps());
    expect(r.status).toBe('error');
    expect(r.message).toContain(own);
    expect(r.message).toContain(shared);
  });

  test('both rows take no argument, and then read this process\'s own folders', () => {
    jest.replaceProperty(process, 'env', { HOME: home, USERPROFILE: home });
    jest.spyOn(process, 'cwd').mockReturnValue(home);
    const file = put(`${CONFIG}/opencode.json`, TOP);
    try {
      expect(evaluateEngineDb().message).toContain(home);
      expect(evaluateOpencodeConfig().message).toContain(file);
    } finally { jest.restoreAllMocks(); }
  });
});

test('handleDoctor hands the checks the folder --cwd names, and nothing when it is the current one', async () => {
  const { handleDoctor } = require('../src/cli-handlers-doctor');
  const seen = [];
  const run = async (d) => { seen.push(d); return []; };
  const out = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
  await handleDoctor({ cwd: home }, run);
  await handleDoctor({ cwd: process.cwd() }, run);
  await handleDoctor({ cwd: home, fix: true }, run);
  out.mockRestore();
  expect(seen.map((d) => d && [d.fix, d.getCwd && d.getCwd()])).toEqual([[undefined, home], undefined, [true, home]]);
});

test('--cwd moves every doctor row that reads the project folder, and help lists it', async () => {
  const { doctorDeps } = require('../src/utils/doctor-opencode-checks');
  const checks = await runDoctorChecks({ ...makeBaseDeps(), ...deps(), ...doctorDeps({ cwd: home }) });
  expect(checks.find((c) => c.id === 'project-root').message).toContain(home);
  expect(require('../src/cli').getUsage('doctor')).toContain('--cwd');
});

test('--cwd --fix sweeps orphaned metadata tmp files in that folder, not the current one', async () => {
  const { doctorDeps } = require('../src/utils/doctor-opencode-checks');
  const tmp = put('.claude/amicus_sessions/task1/.metadata.json.1.aaaaaaaaaaaa.tmp', '{}');
  fs.utimesSync(tmp, new Date(0), new Date(0));
  const checks = await runDoctorChecks({ ...makeBaseDeps(), ...deps(), ...doctorDeps({ cwd: home, fix: true }) });
  expect(checks.find((c) => c.id === 'session-metadata-tmp').message).toBe('swept 1 orphaned tmp file(s)');
  expect(fs.existsSync(tmp)).toBe(false);
});

test.each([['a folder that is not there', 'nope', 'does not exist'], ['a file', 'plain.txt', 'not a directory']])(
  '--cwd naming %s is refused before any check runs', async (_n, name, why) => {
    const { handleDoctor } = require('../src/cli-handlers-doctor');
    put('plain.txt', 'x');
    const run = jest.fn(async () => []);
    const err = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      expect(await handleDoctor({ cwd: path.join(home, name), fix: true }, run)).toBe(1);
      expect(err.mock.calls.join('')).toContain(why);
    } finally { err.mockRestore(); }
    expect(run).not.toHaveBeenCalled();
  });

test('--json reports a refused --cwd as an error document', async () => {
  const { handleDoctor } = require('../src/cli-handlers-doctor');
  const out = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
  let printed;
  try {
    expect(await handleDoctor({ cwd: path.join(home, 'nope'), json: true }, async () => [])).toBe(1);
    printed = out.mock.calls.join('');
  } finally { out.mockRestore(); }
  expect(JSON.parse(printed).error).toMatchObject({ code: 'BAD_ARGS', message: expect.stringContaining('does not exist') });
});

test('the shared doctor fixture touches no file outside its throwaway home', () => {
  const base = makeBaseDeps();
  const seen = [];
  const spies = ['existsSync', 'statSync', 'readFileSync', 'openSync'].map((name) => {
    const real = fs[name];
    return jest.spyOn(fs, name).mockImplementation((...a) => { seen.push(String(a[0])); return real(...a); });
  });
  try {
    evaluateOpencodeConfig(base);
    evaluateEngineDb(base);
  } finally { spies.forEach((s) => s.mockRestore()); }
  expect(seen.filter((p) => !p.includes('no-such-home'))).toEqual([]);
});

test('runDoctorChecks carries both rows', async () => {
  const checks = await runDoctorChecks({ ...makeBaseDeps(), ...deps() });
  expect(checks.map((c) => c.id)).toEqual(expect.arrayContaining(['engine-db', 'opencode-config']));
});
