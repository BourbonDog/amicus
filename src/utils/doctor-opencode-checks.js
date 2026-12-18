/**
 * @module utils/doctor-opencode-checks
 * The two doctor rows about what Amicus's engine shares with an OpenCode on the same machine
 * (BourbonDog/amicus issue 364).
 *
 * `engine-db`: where the engine keeps Amicus's sessions, and whether that file, or the shared
 * opencode.db an interactive resume of an older session opens, is a database at all. It reads the
 * SQLite header only, so a file another OpenCode converted to its own format still reads as fine.
 *
 * `opencode-config`: an OpenCode 2 `permissions` setting or invalid JSON, either of which stops the 1.x engine. The files and
 * keys are the measured ones (scripts/probe-engine-config.js): the global config folder stops the
 * engine at start; ~/.opencode, OPENCODE_CONFIG_DIR, OPENCODE_CONFIG and a TRUSTED project's files let it
 * start and then fail at session creation. Agent markdown files do no harm, and a project's files are
 * ignored while the project is untrusted (utils/project-config-trust.js).
 */
'use strict';

const fsDefault = require('fs');
const os = require('os');
const path = require('path');
const { ENGINE_DB_NAME, ENGINE_DB_ENV } = require('./engine-db');
const { engineHomeDir } = require('../council/tool-output-glob');
const { resolveProjectConfigTrust } = require('./project-config-trust');

const SQLITE_HEADER = 'SQLite format 3\0';
const AGENT_KEYS = ['agent', 'agents', 'mode'];
/** A config file past this is reported as unchecked rather than read. */
const MAX_CONFIG_BYTES = 1024 * 1024;

/** Where the engine looks: the env it is spawned with, its home folder and the project folder. */
function where(d) {
  const cwd = d.getCwd && d.getCwd();
  if (d.opencodeWhere) { return { cwd, ...d.opencodeWhere }; } // a test's own cwd wins
  const env = d.env || process.env;
  return { env, home: engineHomeDir(env, process.platform) || os.homedir(), cwd: cwd || process.cwd() };
}

/** Why a file cannot be used as the engine's database, or null. Absent and empty files are fine. */
function databaseProblem(file) {
  let fd;
  try {
    // Checked before opening: opening a FIFO blocks until something writes to it.
    if (!fsDefault.statSync(file).isFile()) { return 'is not a regular file'; }
    fd = fsDefault.openSync(file, 'r');
    const head = Buffer.alloc(SQLITE_HEADER.length);
    const read = fsDefault.readSync(fd, head, 0, head.length, 0);
    return read > 0 && head.toString('latin1', 0, read) !== SQLITE_HEADER ? 'is not a SQLite database' : null;
  } catch (err) {
    return err.code === 'ENOENT' ? null : `could not be read (${err.code})`;
  } finally {
    if (fd !== undefined) { fsDefault.closeSync(fd); }
  }
}

function evaluateEngineDb(d = {}) {
  const { env, home } = where(d);
  const dataDir = path.join(env.XDG_DATA_HOME || path.join(home, '.local', 'share'), 'opencode');
  const own = path.join(dataDir, ENGINE_DB_NAME);
  const sharedName = env[ENGINE_DB_ENV] || 'opencode.db';
  const shared = path.resolve(dataDir, sharedName);
  const row = (status, message, hint = null) => ({ id: 'engine-db', name: 'Engine database', status, message, hint });
  const ownProblem = databaseProblem(own);
  const sharedProblem = sharedName === ':memory:' ? null : databaseProblem(shared);
  const sharedText = sharedProblem
    ? `${shared} ${sharedProblem}, which breaks an interactive resume of a session made before Amicus kept its own` : '';
  if (ownProblem) {
    return row('error', `${own} ${ownProblem}, so the engine cannot start${sharedText && `; ${sharedText}`}`,
      'move it aside; the engine makes a new file, and `amicus continue` still works from Amicus\'s own session files');
  }
  if (sharedText) {
    return row('warn', `sessions in ${own}; ${sharedText}`,
      'use `amicus continue <id> --prompt "…"` or `amicus resume <id> --no-ui` for those sessions');
  }
  return row('ok', `sessions in ${own}${fsDefault.existsSync(own) ? '' : ' (not created yet)'}`);
}

/**
 * JSON with comments and trailing commas, as the engine accepts it; strings are left as they are. An unterminated
 * string or comment is consumed to the end (JSON.parse then rejects it), which keeps both patterns linear.
 */
function parseJsonc(text) {
  const token = /("(?:\\.|[^"\\])*"?)|\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/g;
  const bare = text.replace(/^\uFEFF/, '').replace(token, (_m, str) => str || ' ');
  return JSON.parse(bare.replace(/("(?:\\.|[^"\\])*"?)|,(?=\s*[}\]])/g, (_m, str) => str || ''));
}

const has = (o, key) => Boolean(o) && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, key);

/**
 * 'sets' or 'none' for `permissions`; 'invalid' for JSON the engine refuses; 'unchecked' for a file that is there
 * but cannot be read, or that only the engine's `{env:}`/`{file:}` substitution could make parse.
 */
function stateOf(file) {
  let text;
  try {
    const stat = fsDefault.statSync(file);
    if (!stat.isFile() || stat.size > MAX_CONFIG_BYTES) { return 'unchecked'; }
    if (stat.size === 0) { return 'none'; } // measured: the engine accepts an empty file, not a blank one
    text = fsDefault.readFileSync(file, 'utf8');
  } catch (err) {
    return err.code === 'ENOENT' || err.code === 'ENOTDIR' ? 'none' : 'unchecked';
  }
  let config;
  try { config = parseJsonc(text); } catch { return /\{(env|file):/.test(text) ? 'unchecked' : 'invalid'; }
  if (has(config, 'permissions')) { return 'sets'; }
  const onAgent = AGENT_KEYS.some((key) => has(config, key) && Object.values(config[key] || {}).some((a) => has(a, 'permissions')));
  return onAgent ? 'sets' : 'none';
}

const both = (dir) => ['opencode.json', 'opencode.jsonc'].map((name) => path.join(dir, name));

/** The config files the engine always reads and rejects the setting from. */
function userFiles({ env, home }) {
  const global = path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'opencode');
  const list = [path.join(global, 'config.json'), ...both(global), ...both(path.join(home, '.opencode'))];
  if (env.OPENCODE_CONFIG_DIR) { list.push(...both(env.OPENCODE_CONFIG_DIR)); }
  if (env.OPENCODE_CONFIG) { list.push(env.OPENCODE_CONFIG); }
  return list.map((f) => path.resolve(f));
}

/** A trusted project's files: from the project folder up to the repository root, or the drive root. */
function projectFiles(cwd) {
  const list = [];
  for (let dir = cwd && path.resolve(cwd); dir;) {
    list.push(...both(dir), ...both(path.join(dir, '.opencode')));
    const parent = path.dirname(dir);
    dir = parent === dir || fsDefault.existsSync(path.join(dir, '.git')) ? null : parent;
  }
  return list;
}

function evaluateOpencodeConfig(d = {}) {
  const at = where(d);
  const trusted = resolveProjectConfigTrust({ env: at.env, configPath: at.configPath }).trusted;
  const always = [...new Set(userFiles(at))];
  const project = projectFiles(at.cwd).filter((f) => !always.includes(f));
  const read = [...always, ...(trusted ? project : [])].map((file) => ({ file, state: stateOf(file) }));
  const names = (state) => read.filter((r) => r.state === state).map((r) => r.file);
  const found = names('sets');
  const invalid = names('invalid');
  const unchecked = names('unchecked');
  const row = (status, message, hint = null) => ({ id: 'opencode-config', name: 'OpenCode config', status, message, hint });
  const couldNot = unchecked.length > 0 ? `could not check ${unchecked.join(', ')}` : '';
  const stops = [
    found.length > 0 ? `OpenCode 2 \`permissions\` in ${found.join(', ')}: Amicus's engine (OpenCode 1.x) refuses it, so runs fail` : '',
    invalid.length > 0 ? `${invalid.join(', ')} is not valid JSON, so runs fail` : '',
  ].filter(Boolean);
  if (stops.length > 0) {
    return row('error', [...stops, couldNot].filter(Boolean).join('; '),
      found.length > 0 ? 'rewrite those rules as 1.x `permission` rules, or remove them' : 'fix the JSON, or move the file aside');
  }
  if (couldNot) { return row('warn', couldNot, 'make sure the file is a readable JSON file under 1 MiB'); }
  // An untrusted project's files are named, never opened: they are the repository's content, not the user's.
  const unread = trusted ? [] : project.filter((f) => fsDefault.existsSync(f));
  const note = unread.length > 0
    ? `; not read, because the project is not trusted: ${unread.join(', ')} (set AMICUS_TRUST_PROJECT_CONFIG=1 to have doctor check them)` : '';
  return row('ok', `no OpenCode 2 \`permissions\` setting found${note}`);
}

/** The deps `amicus doctor` adds: --fix, and --cwd (as every row's project folder) when it names another folder. */
function doctorDeps(args) {
  const dir = args.cwd ? path.resolve(args.cwd) : process.cwd();
  const sweep = require('./session-metadata-tmp-sweep');
  const moved = {
    getCwd: () => dir,
    listSessionMetadataTmpFiles: () => sweep.listSessionMetadataTmpFiles(dir),
    unlinkSessionMetadataTmp: (name) => sweep.unlinkSessionMetadataTmp(name, dir),
  };
  const deps = { ...(args.fix ? { fix: true } : {}), ...(dir !== process.cwd() ? moved : {}) };
  return Object.keys(deps).length > 0 ? deps : undefined;
}

/** Both rows, each guarded on its own, for cli-handlers-doctor.js (which is at its line limit). */
function rows(d, guard) {
  return [
    guard('engine-db', 'Engine database', () => evaluateEngineDb(d)),
    guard('opencode-config', 'OpenCode config', () => evaluateOpencodeConfig(d)),
  ];
}

module.exports = { evaluateEngineDb, evaluateOpencodeConfig, rows, doctorDeps };
