'use strict';

/**
 * @module mcp-wave-reason
 * Why a wave failed, for amicus_status: the wave's own reason, else one built from its legs' reasons.
 */

const { redactProviderError } = require('./utils/redact-provider-error');
const { collapseExcerpt, safeFragment } = require('./utils/text-sanitize');

// Non-complete terminal statuses: a run that ended in one of these failed (or
// was stopped) and may have no usable summary. amicus_read surfaces
// metadata.reason for these instead of a bare "No summary available" (#36).
// 'timed-out' is the canonical single-session value persisted by
// resolveTerminalState/finalizeHeadlessResult (session-finalize.js); 'timeout'
// is the wave/leg value from statusFromResult (kept here for defensive
// coverage); 'idle-timeout' is the shared-server idle-eviction value.
const FAILED_TERMINAL_STATUSES = ['error', 'crashed', 'timeout', 'timed-out', 'idle-timeout', 'aborted'];

const UNKNOWN = 'Unknown error';

/** `{ reason }` for a leg record that ended in a failure and says why, else `{}`. */
function legReasonField(record) {
  return record && FAILED_TERMINAL_STATUSES.includes(record.status) && typeof record.reason === 'string' && record.reason.trim()
    ? { reason: record.reason } : {};
}

/**
 * @param {{reason?: string}} metadata the wave's record
 * @param {{model: string|null, status: string, reason?: string}[]} legs
 * @returns {string}
 */
function waveReason(metadata, legs) {
  if (metadata.reason) { return metadata.reason; }
  const failed = legs.filter((l) => FAILED_TERMINAL_STATUSES.includes(l.status));
  const models = new Map(); // reason as shown -> the models that gave it, in order of first appearance
  for (const { model, reason } of failed) {
    // Redacted before the cap: a cap first could leave half a key the redactor no longer sees.
    const shown = collapseExcerpt(redactProviderError(reason)) || UNKNOWN;
    models.set(shown, [...(models.get(shown) || []), safeFragment(model) || 'unknown model']);
  }
  const reasons = [...models.keys()];
  if (reasons.every((r) => r === UNKNOWN)) { return UNKNOWN; }
  const count = failed.length === legs.length && legs.length > 1 ? `all ${legs.length}` : `${failed.length} of ${legs.length}`;
  const why = reasons.length === 1 ? reasons[0] : reasons.map((r) => `${models.get(r).join(', ')}: ${r}`).join('; ');
  return `${count} legs failed: ${why}`;
}

module.exports = { waveReason, legReasonField, FAILED_TERMINAL_STATUSES };
