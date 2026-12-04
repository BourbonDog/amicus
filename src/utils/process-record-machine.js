/**
 * Is a process record from this boot of this machine? (utils/process-record.js)
 *
 * Linux: the kernel's boot_id (process-record-io.js :: readBootId), compared exactly. It is drawn at each
 * boot and does not move with sleep, a wall-clock step or a VM pause; the host name is not consulted.
 *
 * Elsewhere (and on Linux when boot_id cannot be read): the boot time derived as now - os.uptime(), plus
 * the host name. Two boots' derived times differ by at least the first boot's uptime at the moment its
 * record was written (the record was written during that boot), so a tolerance of
 * min(60 s, recorded uptime - 1 s) never takes one boot for another and absorbs rounding (os.uptime() is
 * whole seconds on some platforms) and ordinary drift between the uptime counter and the wall clock.
 * The host name stands in for a machine identity there: a record synced in from another machine whose
 * derived boot time happens to fall within the tolerance must not read as this boot. A record that
 * fails either check is not from this boot as far as amicus can tell: never signalled, never deleted
 * before it is over-age (utils/process-record.js :: judgeProcess).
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

/** @returns {{bootId: string|null, boot: number, uptime: number, host: string}} this boot, as recorded */
function currentMachine(s) {
  return { bootId: s.bootId(), boot: Math.round(s.bootTime()), uptime: Math.round(s.uptime()), host: String(s.hostname()) };
}

/** @returns {number} how far a derived boot time may move and still be the recorded boot */
function toleranceFor(rec) { return Math.max(0, Math.min(MAX_BOOT_TOLERANCE_MS, rec.uptime - 1000)); }

/** @returns {boolean} the record was written during this boot of this machine */
function sameBoot(rec, cur) {
  if (typeof rec.bootId === 'string' || typeof cur.bootId === 'string') { return rec.bootId === cur.bootId; }
  return rec.host === cur.host && Math.abs(rec.boot - cur.boot) <= toleranceFor(rec);
}

module.exports = { MAX_BOOT_TOLERANCE_MS, DEFAULTS, currentMachine, toleranceFor, sameBoot };
