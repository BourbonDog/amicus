/**
 * Is a process record from this boot of this machine? (utils/process-record.js)
 *
 * The machine: its token (utils/machine-token.js), a random id kept in a local per-user folder that sync
 * does not carry. Both the record and this machine must have one, and they must be equal, on every
 * platform. The host name is recorded for diagnostics only and decides nothing (it changes on ordinary
 * laptops).
 *
 * The boot, on Linux: the kernel's boot_id (process-record-io.js :: readBootId), compared exactly. It is
 * drawn at each boot and does not move with sleep, a wall-clock step or a VM pause.
 *
 * The boot elsewhere (and on Linux when boot_id cannot be read): the boot time derived as
 * now - os.uptime(). Two boots' derived times differ by at least the first boot's uptime at the moment its
 * record was written plus the time a restart takes (several seconds at the very least), so a tolerance of
 * min(60 s, max(1 s, recorded uptime - 1 s)) never takes one boot for another and absorbs rounding
 * (os.uptime() is whole seconds on some platforms, hence the 1 s floor for a record written in the first
 * second) and ordinary drift between the uptime counter and the wall clock.
 * A record that fails either check is not from this boot of this machine as far as amicus can tell:
 * never signalled, never deleted before it is over-age (utils/process-record.js :: judgeProcess).
 */
'use strict';

const os = require('os');

const MAX_BOOT_TOLERANCE_MS = 60_000;

/** The defaults for the machine seams (tests inject their own). */
const DEFAULTS = Object.freeze({
  bootTime: () => Date.now() - os.uptime() * 1000,
  uptime: () => os.uptime() * 1000,
  hostname: () => os.hostname(),
});

/**
 * @returns {{token: string|null, bootId: string|null, boot: number, uptime: number, host: string}} this machine and
 *   boot, as recorded; `host` is kept for diagnostics only and decides nothing
 */
function currentMachine(s) {
  return { token: s.token(), bootId: s.bootId(), boot: Math.round(s.bootTime()), uptime: Math.round(s.uptime()), host: String(s.hostname()) };
}

/** @returns {number} how far a derived boot time may move and still be the recorded boot */
function toleranceFor(rec) { return Math.min(MAX_BOOT_TOLERANCE_MS, Math.max(1000, rec.uptime - 1000)); }

/**
 * @returns {boolean} the record was written on this machine (the same machine token, which both sides must
 *   have) during this boot of it
 */
function sameBoot(rec, cur) {
  if (typeof rec.token !== 'string' || typeof cur.token !== 'string' || rec.token !== cur.token) { return false; }
  if (typeof rec.bootId === 'string' || typeof cur.bootId === 'string') { return rec.bootId === cur.bootId; }
  return Math.abs(rec.boot - cur.boot) <= toleranceFor(rec);
}

module.exports = { MAX_BOOT_TOLERANCE_MS, DEFAULTS, currentMachine, toleranceFor, sameBoot };
