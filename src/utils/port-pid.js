/**
 * Cross-platform listener-PID lookup.
 *
 * Finds the PID of the process LISTENING on a local TCP port. Replaces the
 * Unix-only `lsof` call so the OpenCode Go server can be force-killed on
 * Windows too (F3 #15). Both tools run from their installed locations with
 * neutral-cwd.js :: neutralCwd as the working folder: netstat from System32,
 * lsof from PATH (no lsof on PATH reads as "none found").
 */

const { execFileSync } = require('child_process');
const { resolveOnPath, system32Exe } = require('./program-path');
const { neutralCwd } = require('./neutral-cwd');

// What a refused working folder costs this caller (neutral-cwd.js reports it once on stderr).
const NO_PID = { consequence: 'Without it amicus cannot tell which process holds a port, so it stops an engine only '
  + 'through the stop the SDK itself sends, not through its own stop-then-force sequence.' };

/**
 * @param {number} port - TCP port to inspect
 * @returns {number|null} PID of the LISTENING process, or null if none/none found
 */
function findListenerPid(port) {
  try {
    if (process.platform === 'win32') {
      const netstat = system32Exe('netstat');
      if (!netstat) { return null; }
      const out = execFileSync(netstat, ['-ano', '-p', 'TCP'], {
        encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], cwd: neutralCwd('netstat', NO_PID),
      });
      for (const line of out.split(/\r?\n/)) {
        // Columns: Proto  Local  Foreign  State  PID
        const m = line.trim().match(/^TCP\s+\S+:(\d+)\s+\S+\s+LISTENING\s+(\d+)$/i);
        if (m && Number(m[1]) === port) { return Number(m[2]); }
      }
      return null;
    }
    const lsof = resolveOnPath('lsof');
    if (!lsof) { return null; }
    const out = execFileSync(lsof, ['-ti', `:${port}`, '-sTCP:LISTEN'], {
      encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], cwd: neutralCwd('lsof', NO_PID),
    }).trim();
    // take only the first PID if multiple processes share the port
    const pid = parseInt(out.split(/\s+/)[0], 10);
    return Number.isInteger(pid) ? pid : null;
  } catch {
    return null;
  }
}

module.exports = { findListenerPid };
