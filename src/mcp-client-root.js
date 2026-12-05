'use strict';

/**
 * @module mcp-client-root
 * The root the MCP client declares (roots/list), fetched once per server and cached; split out of
 * mcp-server.js, which re-exports getClientRoot, takeClientRootNotice and withClientRootNotice.
 * - One request per server: parallel first calls share the request in flight.
 * - The request has its own deadline, CLIENT_ROOTS_TIMEOUT_MS, instead of the SDK's 60-second default.
 * - A failure or a timeout caches null for the life of the server and is logged once. With no client root
 *   the project door (mcp-path-door.js :: judgeMcpProject) has one source fewer: stricter, never looser.
 * - cachedClientRoot answers synchronously from the cache, for the session index's door (mcp-index-door.js).
 */
const path = require('path');
const { fileURLToPath } = require('url');
const { logger } = require('./utils/logger');
const { canonicalProjectPath } = require('./utils/project-path');

/**
 * The deadline for one roots/list request, in milliseconds. roots/list is answered by the MCP client from
 * state it already holds (no user prompt, no network), so a client that is up answers in well under a
 * second; 5 s leaves room for a client busy at start-up while a tool call that names an id (which waits
 * for this answer, mcp-server.js :: startMcpServer) never stalls for the SDK's 60 s default.
 */
const CLIENT_ROOTS_TIMEOUT_MS = 5000;

// Keyed by the McpServer wrapper so distinct servers (e.g. across tests) don't share state.
const _rootsCache = new WeakMap();
const _inFlight = new WeakMap();

/**
 * Fetch the client's first file:// root via a roots/list round-trip, cached.
 * Returns a canonical path string, or null when roots are unavailable
 * (no client, no roots capability, empty list, non-file roots, an error, or the deadline).
 * @param {object} mcpServer - the McpServer wrapper exposing `.server`.
 * @returns {Promise<string|null>}
 */
async function getClientRoot(mcpServer) {
  const core = mcpServer && mcpServer.server;
  if (!core || typeof core.listRoots !== 'function') { return null; }
  if (_rootsCache.has(mcpServer)) { return _rootsCache.get(mcpServer); }
  if (_inFlight.has(mcpServer)) { return _inFlight.get(mcpServer); }
  const pending = fetchClientRoot(mcpServer, core).then((resolved) => {
    _rootsCache.set(mcpServer, resolved);
    _inFlight.delete(mcpServer);
    return resolved;
  });
  _inFlight.set(mcpServer, pending);
  return pending;
}

/** The one roots/list request and the walk of its first file:// root. Never rejects. */
async function fetchClientRoot(mcpServer, core) {
  try {
    const caps = typeof core.getClientCapabilities === 'function'
      ? core.getClientCapabilities() : undefined;
    if (!caps || !caps.roots) { return null; }
    const { roots } = await core.listRoots(undefined, { timeout: CLIENT_ROOTS_TIMEOUT_MS });
    const fileRoot = Array.isArray(roots)
      ? roots.find((r) => r && typeof r.uri === 'string' && r.uri.startsWith('file:'))
      : null;
    if (!fileRoot) { return null; }
    const p = fileURLToPath(fileRoot.uri);
    // The resolver's walk is the first filesystem contact (a link followed only when its target passes the text
    // gate, judged against the root's own share), never existsSync; the physical path is used.
    const lw = require('./utils/fence-resolver');
    // A folder on the way that cannot be listed is judged by lstat alone (the root is the host's choice).
    const r = lw.resolvePhysical(path.parse(path.resolve(p)).root, p, { ...lw.resolverOptions(), gateDir: p, lstatWhenUnlistable: true });
    if (r.ok && r.exists) { return canonicalProjectPath(r.physical); }
    // The host's root is a TRUSTED folder: one spelled otherwise than its folder stores it (an 8.3 short name)
    // is used at its stored spelling (respelledClientRoot).
    const real = respelledClientRoot(p, r, lw);
    if (real) { return canonicalProjectPath(real); }
    clientRootRefused(mcpServer, p, r.ok ? 'ENOENT' : (r.code || r.reason)); // said once, never silent
    return null;
  } catch (err) {
    logger.warn('roots/list failed, falling back to cwd', { error: err.message }); // once: the null is cached
    return null;
  }
}

/**
 * A host root the walk refused for the SPELLING of one component (an 8.3 short name; not a stream or a reserved
 * name), or null. The walk met no link before that component (else `r.at` names the link, refused here), and the
 * component is not a link itself: the path up to it is spelled by the trusted-root realpath (utils/trusted-real.js),
 * which therefore follows no link, and the REST is walked by the resolver from there, so a link after it is followed
 * only when its target passes the text gate; a further component spelled otherwise is respelled the same way, one
 * at a time. A network or device result is refused.
 */
function respelledClientRoot(p, r, lw) {
  const { isRemoteRootText } = require('./utils/root-gate');
  let target = p; let w = r;
  for (let i = 0; i < 64; i++) { // one round per component spelled otherwise; a path has far fewer
    if (!w || w.ok || w.reason !== 'name' || typeof w.at !== 'string') { return null; }
    if (require('./utils/fence-messages').nameKind(path.basename(w.at), process.platform) !== 'spelling') { return null; }
    const rest = path.relative(w.at, target);
    if (rest === '..' || rest.startsWith(`..${path.sep}`) || path.isAbsolute(rest)) { return null; }
    let real;
    try {
      if (require('fs').lstatSync(w.at).isSymbolicLink()) { return null; } // the first link the walk met
      real = require('./utils/trusted-real').trustedRealpath(w.at);
    } catch { return null; }
    if (isRemoteRootText(String(real))) { return null; }
    target = path.join(real, rest);
    w = lw.resolvePhysical(real, target, { ...lw.resolverOptions(), gateDir: p, lstatWhenUnlistable: true });
    if (w.ok) { return w.exists ? w.physical : null; }
  }
  return null;
}

/** The client root already in the cache, or null (not fetched yet, none, or failed). Synchronous. */
function cachedClientRoot(mcpServer) {
  return _rootsCache.has(mcpServer) ? _rootsCache.get(mcpServer) : null;
}

// A client root that could not be used: logged once, and a notice on the next tool result (withClientRootNotice).
const _rootNotices = new WeakMap();
function clientRootRefused(mcpServer, p, why) {
  const { runText } = require('./council/run-text');
  const notice = `Notice: the root the MCP client declared (${runText(String(p))}) could not be checked (${runText(String(why))}), `
    + "so amicus does not use it: files there are not read, and the project comes from AMICUS_PROJECT_DIR or the server's folder.";
  logger.warn('MCP client root not used: it could not be checked', { root: String(p), why: String(why) });
  _rootNotices.set(mcpServer, notice);
}
/** The pending client-root notice for `mcpServer`, once (then null). */
function takeClientRootNotice(mcpServer) {
  const n = _rootNotices.get(mcpServer) || null;
  if (n) { _rootNotices.set(mcpServer, null); }
  return n;
}
/** `result` with the pending client-root notice appended as one more text block (once). */
function withClientRootNotice(result, mcpServer) {
  const n = takeClientRootNotice(mcpServer);
  return n && result && Array.isArray(result.content) ? { ...result, content: [...result.content, { type: 'text', text: n }] } : result;
}

/** The roots the MCP client declared, as a list (getClientRoot: its first file:// root), for mcp-path-door.js :: mcpReadRoots. */
async function clientRootsOf(mcpServer) {
  const r = mcpServer ? await getClientRoot(mcpServer) : null;
  return r ? [r] : [];
}

module.exports = {
  getClientRoot, cachedClientRoot, takeClientRootNotice, withClientRootNotice, clientRootsOf, CLIENT_ROOTS_TIMEOUT_MS,
};
