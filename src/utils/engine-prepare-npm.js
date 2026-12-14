/**
 * What one engine-preparation npm run is given and what its exit says (BACKLOG B-CL-32 (a)), split out of
 * engine-prepare-folder.js to keep that file under the 300-line gate. engine-prepare-folder.js :: runNpmInstall
 * uses all of it:
 * - npmEnv: npm's environment, without npm_config_allow_scripts and the save-type and workspace settings.
 * - exitCause: the cause for an npm that ended unsuccessfully (its exit code or signal), from its last stderr line.
 * - interrupted: whether npm was stopped (a Ctrl+C, or SIGINT, SIGTERM, SIGHUP or SIGBREAK), which is not a failure.
 * Nothing here starts, stops or signals a process, and nothing throws.
 */
'use strict';

const { collapseExcerpt } = require('./text-sanitize');

/** How much of npm's stderr is kept: a cause quotes only its last line. */
const STDERR_TAIL_CHARS = 16384;

/** npm's closing line, which names its log file, never the cause (npm 10+ adds the path; npm 7-9 put it on the next line). */
const LOG_TRAILER = /^npm (?:error|ERR!) A complete log of this run can be found in/i;

/**
 * The last non-empty line of `text` before npm's log trailer (LOG_TRAILER; the whole text when there is
 * none, or when the trailer is all there is), ANSI and control characters removed, collapsed, at most 200
 * characters.
 */
function lastLine(text) {
  const lines = text.split(/\r\n|\r|\n/).map((l) => collapseExcerpt(l)).filter(Boolean);
  const trailer = lines.findLastIndex((l) => LOG_TRAILER.test(l));
  return (trailer > 0 ? lines[trailer - 1] : lines[lines.length - 1]) || '';
}

/**
 * The npm_config_* keys npm is never given, in any case, `-` or `_` between their words (npm reads both):
 * allow_scripts, the save types (save_dev, save_optional, save_peer, save_bundle) and the workspace settings
 * (workspace, workspaces, include_workspace_root).
 */
const DROPPED_KEY = /^npm_config_(?:allow[-_]scripts|save[-_](?:dev|optional|peer|bundle)|workspaces?|include[-_]workspace[-_]root)$/i;

/**
 * npm's environment: a copy of `env` without the keys DROPPED_KEY names, every other key as given; `env` is never
 * changed. npm exec, npm run and npx (the MCP server runs under `npx -y amicus@latest`) put the user's .npmrc and
 * the caller's own npm settings into a child's environment as npm_config_* keys:
 * - npm_config_allow_scripts: npm 11.16 refuses it for a project-scoped install: exit 1, `error code
 *   EALLOWSCRIPTS`, "--allow-scripts is not allowed in project-scoped installs" (measured 2026-12-12: 0.85 s under
 *   `npm exec`, success in 5.4 s under plain node). `--ignore-scripts` makes the setting moot here.
 * - the save types (K3) are dropped because they can still trip npm's exclusive-config check; they are not what
 *   keeps the plugin in `dependencies`: engine-prepare-manifest.js :: declarePlugin writes it there before npm runs,
 *   and NPM_ARGS names no package and pins no save type.
 * - the workspace settings (K3): an inherited workspace name fails the install against NPM_ARGS's --no-workspaces ("Can
 *   not use --no-workspaces and --workspace at the same time", measured on npm 10.9.11 and 11.16.0); workspaces=true
 *   and include_workspace_root, measured harmless under --no-workspaces, are dropped with it.
 * npm still reads the user's .npmrc itself.
 * @param {object} env
 * @returns {object}
 */
function npmEnv(env) {
  const out = {};
  for (const [key, value] of Object.entries(env)) { if (!DROPPED_KEY.test(key)) { out[key] = value; } }
  return out;
}

/**
 * The cause for an npm that ended unsuccessfully, with its last stderr line after it when there is one: `npm exited
 * with code <code>`, or `npm ended on signal <signal>` for an npm a signal ended (no exit code).
 * @param {number|null|undefined} code
 * @param {string|null|undefined} sig
 * @param {string} tail npm's stderr (its last STDERR_TAIL_CHARS)
 * @returns {string}
 */
function exitCause(code, sig, tail) {
  const head = (code === null || code === undefined) && sig ? `npm ended on signal ${sig}` : `npm exited with code ${code}`;
  const line = lastLine(tail);
  return line ? `${head}: ${line}` : head;
}

/** The signals that stop npm rather than fail it: an interrupt (a Ctrl+C), or a request to end (r1 B1). */
const STOP_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK'];

/**
 * npm was stopped, not failed: ended by one of STOP_SIGNALS (SIGINT, SIGTERM, SIGHUP, SIGBREAK), by exit 130 (SIGINT
 * caught) or by 0xC000013A (a Windows console Ctrl+C, either sign). Any other signal (SIGKILL from the OOM killer,
 * SIGSEGV, SIGABRT) is a failure, and exitCause names it.
 * @param {number|null|undefined} code
 * @param {string|null|undefined} sig
 * @returns {boolean}
 */
const interrupted = (code, sig) => (code === null || code === undefined ? STOP_SIGNALS.includes(sig) : [130, 3221225786, -1073741510].includes(code));

module.exports = { STDERR_TAIL_CHARS, npmEnv, exitCause, interrupted };
