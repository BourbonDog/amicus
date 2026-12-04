'use strict';

/**
 * @module mcp-index-door
 * Over MCP, the project the user-level session index (utils/session-index.js) names for an id is used only
 * when it passes the door an agent-supplied `project` passes: mcp-path-door.js :: judgeMcpProject, the same
 * function, the same sources (mcpProjectRoots), the PHYSICAL path its walk reached. The index is the user's
 * own file, but the path a row names is judged like any path: the text rule first, then the resolver's walk,
 * no filesystem call on it before that. A project the door refuses is treated as no row at all, so a tool
 * answers exactly as for an id that does not exist.
 * - The MCP server process installs the door once at start (mcp-server.js :: startMcpServer); from then on
 *   every index lookup in that process (utils/session-path.js) goes through it, with or without the marker.
 * - A CLI child the server starts inherits AMICUS_UNDER_MCP_SERVER=1 and has no door: it does not use the
 *   index at all (the server passes it the project it judged, as --cwd).
 * - The command line (no marker, no door) is unchanged: any indexed session is reachable by id.
 */

/** Set to '1' by cli-handlers.js :: handleMcp; inherited by every CLI child the MCP server starts. */
const MCP_MARKER = 'AMICUS_UNDER_MCP_SERVER';

/** The installed door: `clientRoot()` returns the root the MCP client declared, when the server already knows it. */
let door = null;

/**
 * Install the door (the MCP server, once at start).
 * @param {() => (string|null)} clientRoot synchronous: the client's declared root, or null
 */
function installIndexDoor(clientRoot) { door = { clientRoot: typeof clientRoot === 'function' ? clientRoot : () => null }; }

/** Remove it (tests only). */
function clearIndexDoor() { door = null; }

/**
 * The project to use for a session the index places in `indexedProject`, or null (use no row).
 * @param {string} indexedProject the project the index names for an id
 * @returns {string|null} the command line: `indexedProject` unchanged; the MCP server: the canonical physical path
 *   the door reached, or null when it refuses; a CLI child of the MCP server: null
 */
function admitIndexedProject(indexedProject) {
  if (typeof indexedProject !== 'string' || !indexedProject) { return null; }
  if (door) {
    const d = require('./mcp-path-door').judgeMcpProject(indexedProject, door.clientRoot);
    return d.ok ? require('./utils/project-path').canonicalProjectPath(d.physical) : null;
  }
  return process.env[MCP_MARKER] === '1' ? null : indexedProject;
}

module.exports = { installIndexDoor, clearIndexDoor, admitIndexedProject, MCP_MARKER };
