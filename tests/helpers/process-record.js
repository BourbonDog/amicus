'use strict';

/**
 * Plant a user-level process record (src/utils/process-record.js) for a fixture run, as amicus writes one
 * when it starts that run's process. The record folder lives under the hermetic user-level folder the
 * unit suite pins (tests/setup/hermetic-config-dir.js). No start identity is recorded, so a lookup checks
 * only that the (mocked) process exists. The pid must be a fixture number and process.kill a mock when
 * the run is aborted.
 * @param {string} project
 * @param {'session'|'wave'|'wave-engine'|'council'} kind
 * @param {string} id
 * @param {number} pid
 * @returns {boolean} written
 */
function plantRecord(project, kind, id, pid) {
  // `kill` answers "alive" for the prune a record write may run, so planting never probes a real process.
  return require('../../src/utils/process-record').recordProcess({ kind, id, project, pid }, { readStart: () => null, kill: () => true });
}

module.exports = { plantRecord };
