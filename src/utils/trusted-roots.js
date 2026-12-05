/**
 * The folders amicus takes from a TRUSTED source, never from a file or an agent's word: the operating
 * system's temp folder (os.tmpdir()) and home folder (os.homedir()), the process's own folder
 * (process.cwd(): the user's own directory on the command line, the folder the MCP server runs in),
 * AMICUS_PROJECT_DIR, every AMICUS_PROJECT_ROOTS entry, and AMICUS_CONFIG_DIR (the user-level config
 * folder, which holds the process records).
 *
 * Such a folder is often SPELLED differently from the way the file system stores it: a Windows TEMP in
 * its 8.3 short form (`C:\Users\RUNNER~1\AppData\Local\Temp`), a macOS temp folder through a link
 * (`/var/folders/...` is `/private/var/folders/...`). The resolver (utils/fence-resolver.js) judges every
 * component of a path by its parent's listing, so it would refuse the folder's own short spelling. When a
 * path's leading components ARE one of these folders, as text, the resolver therefore starts its walk from
 * that folder's real path (utils/trusted-real.js, the trusted-root realpath) and judges only the
 * components below it: a short name or another spelling BELOW the folder is still refused.
 * A walk with a link limit, or with the `inside` rule (the run dir must lie in the project), takes no such
 * start: there every link on the way, a trusted folder's own included, is judged by the text gate as before.
 *
 * "Is a trusted folder", decided by text only: `path.relative(<folder resolved>, <path>)` names no `..`
 * and is not absolute, i.e. the path's leading components equal the folder's components (letter case
 * ignored on Windows, as path.win32.relative does; exact elsewhere). A folder whose text names a network
 * or device root is left out (its real path would contact that machine); the walk keeps it as before.
 * Leaf module: `path`, `os`, ./root-gate; ./trusted-real lazily (withTrustedPrefixReal).
 */
'use strict';

const os = require('os');
const path = require('path');
const { isRemoteRootText } = require('./root-gate');

/**
 * The trusted folders, as their sources spell them (absolute, de-duplicated). Read at call time.
 * @returns {string[]}
 */
function trustedRootTexts() {
  const env = process.env;
  const listed = String(env.AMICUS_PROJECT_ROOTS || '').split(path.delimiter).map((r) => r.trim());
  const out = [];
  for (const get of [() => os.tmpdir(), () => os.homedir(), () => process.cwd(), () => env.AMICUS_PROJECT_DIR,
    () => env.AMICUS_CONFIG_DIR, ...listed.map((r) => () => r)]) {
    let v; try { v = get(); } catch { v = null; }
    if (typeof v === 'string' && v && path.isAbsolute(v) && !out.includes(v)) { out.push(v); }
  }
  return out;
}

/**
 * The deepest trusted folder whose components lead `abs`, by text (see the module doc), or null.
 * @param {typeof path.posix} P the platform's path functions
 * @param {string} abs an absolute path
 * @param {string} platform
 * @param {string[]} [roots] the trusted folders (trustedRootTexts() unless a test injects them)
 * @returns {{root: string, rel: string}|null} `root` as its source spells it; `rel` the rest of `abs` below it
 */
function trustedPrefix(P, abs, platform, roots = trustedRootTexts()) {
  let best = null;
  for (const g of roots) {
    if (isRemoteRootText(g, platform)) { continue; }
    let base; let rel;
    try { base = P.resolve(g); rel = P.relative(base, abs); } catch { continue; }
    if (rel === '..' || rel.startsWith(`..${P.sep}`) || P.isAbsolute(rel)) { continue; }
    if (!best || base.length > best.base.length) { best = { root: g, base, rel }; }
  }
  return best && { root: best.root, rel: best.rel };
}

/**
 * `p` with its trusted-folder prefix (trustedPrefix) spelled from that folder's real path (utils/trusted-real.js),
 * the rest unchanged and never looked at; `p` itself when no trusted folder leads it, when its real path cannot
 * be read, or when `platform` is not this host's (a real path is this host's answer).
 * @param {string} p an absolute path
 * @param {string} [platform]
 * @returns {string}
 */
function withTrustedPrefixReal(p, platform = process.platform) {
  if (platform !== process.platform) { return p; }
  const P = platform === 'win32' ? path.win32 : path.posix;
  const t = trustedPrefix(P, p, platform);
  if (!t) { return p; }
  try { return P.join(require('./trusted-real').trustedRealpath(t.root), t.rel); } catch { return p; }
}

module.exports = { trustedRootTexts, trustedPrefix, withTrustedPrefixReal };
