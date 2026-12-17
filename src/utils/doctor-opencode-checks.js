/**
 * @module utils/doctor-opencode-checks
 * The two doctor rows about what Amicus's engine shares with an OpenCode on the same machine
 * (BourbonDog/amicus issue 364).
 *
 * `engine-db`: where the engine keeps Amicus's sessions, and whether that file, or the shared
 * opencode.db an interactive resume of an older session opens, is a database at all. It reads the
 * SQLite header only, so a file another OpenCode converted to its own format still reads as fine.
 *
 * `opencode-config`: an OpenCode 2 `permissions` setting, which stops the 1.x engine. The files and
 * keys are the measured ones (scripts/probe-engine-config.js): the global config folder stops the
 * engine at start; ~/.opencode, OPENCODE_CONFIG_DIR and OPENCODE_CONFIG let it start and then fail
 * at session creation; agent markdown files and project configs do no harm.
 */
'use strict';

const fsDefault = require('fs');
const os = require('os');
const path = require('path');
const { ENGINE_DB_NAME, ENGINE_DB_ENV } = require('./engine-db');
const { engineHomeDir } = require('../council/tool-output-glob');

const SQLITE_HEADER = 'SQLite format 3\0';
const AGENT_KEYS = ['agent', 'agents', 'mode'];

/** Where the engine looks: the env it is spawned with and its home folder. */
function where(d) {
  if (d.opencodeWhere) { return d.opencodeWhere; }
  const env = d.env || process.env;
  return { env, home: engineHomeDir(env, process.platform) || os.homedir() };
}

/** True only for a file that exists, is not empty, and does not start as a SQLite database does. */
function notADatabase(file) {
  let fd;
  try {
    fd = fsDefault.openSync(file, 'r');
    const head = Buffer.alloc(SQLITE_HEADER.length);
    const read = fsDefault.readSync(fd, head, 0, head.length, 0);
    return read > 0 && head.toString('latin1', 0, read) !== SQLITE_HEADER;
  } catch (err) {
    if (err.code === 'ENOENT') { return false; }
    throw err;
  } finally {
    if (fd !== undefined) { fsDefault.closeSync(fd); }
  }
}

function evaluateEngineDb(d) {
  const { env, home } = where(d);
  const dataDir = path.join(env.XDG_DATA_HOME || path.join(home, '.local', 'share'), 'opencode');
  const own = path.join(dataDir, ENGINE_DB_NAME);
  const sharedName = env[ENGINE_DB_ENV] || 'opencode.db';
  const shared = path.resolve(dataDir, sharedName);
  const row = (status, message, hint = null) => ({ id: 'engine-db', name: 'Engine database', status, message, hint });
  if (notADatabase(own)) {
    return row('warn', `${own} is not a SQLite database, so the engine cannot start`,
      'move the file aside; the engine makes a new one, and `amicus continue` still works from Amicus\'s own session files');
  }
  if (sharedName !== ':memory:' && notADatabase(shared)) {
    return row('warn', `sessions in ${own}; ${shared} is not a SQLite database, which breaks an interactive resume of a session made before Amicus kept its own`,
      'use `amicus continue <id> --prompt "…"` or `amicus resume <id> --no-ui` for those sessions');
  }
  return row('ok', `sessions in ${own}${fsDefault.existsSync(own) ? '' : ' (not created yet)'}`);
}

/** JSON with comments and trailing commas, as the engine accepts it; strings are left as they are. */
function parseJsonc(text) {
  const token = /("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g;
  const bare = text.replace(/^\uFEFF/, '').replace(token, (_m, str) => str || ' ');
  return JSON.parse(bare.replace(/("(?:\\.|[^"\\])*")|,(?=\s*[}\]])/g, (_m, str) => str || ''));
}

const has = (o, key) => Boolean(o) && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, key);

/** A file that is absent or does not parse gives false: the engine reports those itself. */
function hasPermissions(file) {
  let config;
  try { config = parseJsonc(fsDefault.readFileSync(file, 'utf8')); } catch { return false; }
  if (has(config, 'permissions')) { return true; }
  return AGENT_KEYS.some((key) => has(config, key) && Object.values(config[key] || {}).some((a) => has(a, 'permissions')));
}

/** The config files whose `permissions` setting the engine rejects. */
function configFiles({ env, home }) {
  const both = (dir) => ['opencode.json', 'opencode.jsonc'].map((name) => path.join(dir, name));
  const global = path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'opencode');
  const list = [path.join(global, 'config.json'), ...both(global), ...both(path.join(home, '.opencode'))];
  if (env.OPENCODE_CONFIG_DIR) { list.push(...both(env.OPENCODE_CONFIG_DIR)); }
  if (env.OPENCODE_CONFIG) { list.push(env.OPENCODE_CONFIG); }
  return [...new Set(list.map((f) => path.resolve(f)))];
}

function evaluateOpencodeConfig(d) {
  const found = configFiles(where(d)).filter(hasPermissions);
  const row = (status, message, hint = null) => ({ id: 'opencode-config', name: 'OpenCode config', status, message, hint });
  if (found.length === 0) { return row('ok', 'no OpenCode 2 `permissions` setting found'); }
  return row('warn', `OpenCode 2 \`permissions\` in ${found.join(', ')}: Amicus's engine (OpenCode 1.x) refuses it, so runs fail`,
    'rewrite those rules as 1.x `permission` rules, or remove them');
}

/** Both rows, each guarded on its own, for cli-handlers-doctor.js (which is at its line limit). */
function rows(d, guard) {
  return [
    guard('engine-db', 'Engine database', () => evaluateEngineDb(d)),
    guard('opencode-config', 'OpenCode config', () => evaluateOpencodeConfig(d)),
  ];
}

module.exports = { evaluateEngineDb, evaluateOpencodeConfig, rows };
