/**
 * Sidecar Progress Reader
 *
 * Reads conversation.jsonl and progress.json from a session directory
 * and returns progress info: message count, last activity (relative string,
 * raw ms, and absolute ISO), latest action, a sanitized preview of the
 * newest assistant text, and lifecycle stage.
 */

const fs = require('fs');
const path = require('path');
const { latestAssistantPreview } = require('./progress-fields');
const { writeFileAtomic } = require('../utils/atomic-write');

/** Lifecycle stage labels */
const STAGE_LABELS = {
  initializing: 'Starting OpenCode server...',
  server_ready: 'Server ready, creating session...',
  session_created: 'Session created',
  prompt_sent: 'Briefing delivered, waiting for response...',
  receiving: 'Generating response...',
  complete: 'Complete',
  // v4.4.1 LC-3: the terminal record is no longer always 'complete' — headless.js
  // derives it from resolveTerminalState, so these three are now reachable. Without
  // a label, readProgress's `latest` (which falls back to stageLabel when the leg
  // has no assistant messages yet) would read the raw id: "aborted", not "Aborted".
  aborted: 'Aborted',
  error: 'Failed',
  'timed-out': 'Timed out'
};

/**
 * Extract the latest action description from parsed JSONL entries.
 *
 * @param {object[]} entries - Parsed JSONL entries
 * @returns {string} Short description of last assistant action
 */
function extractLatest(entries) {
  const assistantEntries = entries.filter(e => e.role === 'assistant');

  if (assistantEntries.length === 0) {
    return 'Starting up...';
  }

  const last = assistantEntries[assistantEntries.length - 1];

  // Tool use entry with name
  if (last.toolCall && last.toolCall.name) {
    return `Using ${last.toolCall.name}`;
  }

  // Text content: take first line, truncate to 80 chars
  if (last.content) {
    const firstLine = String(last.content).split('\n')[0];
    if (!firstLine) {
      return 'Working...';
    }
    if (firstLine.length > 80) {
      return firstLine.slice(0, 80) + '...';
    }
    return firstLine;
  }

  // Tool use entry without name (SDK may not populate part.name)
  if (last.type === 'tool_use' || last.toolCall) {
    return 'Executing tool call...';
  }

  // Assistant entry exists but has no recognizable content
  return 'Working...';
}

/**
 * Compute a relative time string from a file mtime.
 *
 * @param {Date|null|undefined} mtime - File modification time
 * @returns {string} Relative time (e.g., "12s ago", "3m ago", "2h ago", "never")
 */
function computeLastActivity(mtime) {
  if (!mtime) {
    return 'never';
  }

  const diffMs = Date.now() - mtime.getTime();
  const diffSec = Math.floor(diffMs / 1000);

  if (diffSec < 60) {
    return `${diffSec}s ago`;
  }

  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) {
    return `${diffMin}m ago`;
  }

  const diffHr = Math.floor(diffMin / 60);
  return `${diffHr}h ago`;
}

/** A leg with no new activity for longer than this (ms) is flagged stalled in rollups. */
const STALL_MS = 60000;

/**
 * Is a leg stalled? True only when we have a real idle measurement that exceeds
 * the threshold; an unknown / just-started leg (null) is never "stalled".
 * @param {number|null|undefined} lastActivityMs ms since last activity
 * @returns {boolean}
 */
function isStalled(lastActivityMs) {
  return typeof lastActivityMs === 'number' && lastActivityMs > STALL_MS;
}

/**
 * Write a progress update to progress.json.
 *
 * @param {string} sessionDir - Path to the session directory
 * @param {string} stage - Lifecycle stage name
 * @param {object} [extra={}] - Additional fields (e.g., messagesReceived)
 */
function writeProgress(sessionDir, stage, extra = {}) {
  const progressPath = path.join(sessionDir, 'progress.json');
  const data = {
    schemaVersion: 1,
    type: 'progress',
    stage,
    stageLabel: STAGE_LABELS[stage] || stage,
    updatedAt: new Date().toISOString(),
    ...extra
  };
  writeFileAtomic(progressPath, JSON.stringify(data), { mode: 0o600 });
}

/**
 * FR-1 (v4.5): stamp a TERMINAL stage into progress.json on a failure path,
 * preserving previously recorded usage. Extracted from headless.js's A3 outer
 * catch so the early-return paths and the exception path can never drift.
 *
 * writeProgress REBUILDS progress.json (no merge) — a bare terminal write would
 * delete whatever real spend the last flush recorded, trading a stale-stage bug
 * for a cost under-report on exactly the legs that failed. So the prior usage is
 * read back and re-attached; `extra` fields beyond usage are deliberately
 * dropped (readProgress derives message counts from conversation.jsonl).
 *
 * Runs on error paths: must never throw and never mask the original error.
 *
 * @param {string} sessionDir
 * @param {string} errorMessage - the failure being recorded (stage derives from it)
 * @returns {boolean} true if the terminal record was written
 */
function writeTerminalProgressSafe(sessionDir, errorMessage) {
  try {
    let priorUsage = null;
    // A refused or changing progress.json fails the write (utils/run-file-read.js :: readRecordForWrite); any other
    // read error writes the terminal stage without usage, as before.
    let priorText = null;
    try { priorText = require('../utils/run-file-read').readRecordForWrite(path.join(sessionDir, 'progress.json')); } catch (err) {
      if (err && (err.code === 'EREFUSED' || err.inconsistent)) { return false; }
    }
    try {
      const prior = priorText === null ? null : JSON.parse(priorText);
      if (prior && prior.usage) { priorUsage = prior.usage; }
    } catch { /* no parseable prior record: write the terminal stage without usage */ }
    const { resolveTerminalState } = require('./session-finalize');
    const stage = resolveTerminalState({ error: errorMessage }).status;
    writeProgress(sessionDir, stage, priorUsage ? { usage: priorUsage } : {});
    return true;
  } catch {
    return false;
  }
}

/**
 * Read progress from a session's conversation.jsonl and progress.json files.
 *
 * @param {string} sessionDir - Path to the session directory
 * @returns {{ messages: number, lastActivity: string, latest: string,
 *   lastActivityMs: number|null, lastActivityAt: string|null,
 *   latestPreview: string|null, stage?: string }}
 */
function readProgress(sessionDir) {
  const convPath = path.join(sessionDir, 'conversation.jsonl');
  const progressPath = path.join(sessionDir, 'progress.json');

  let convStat = null;
  const entries = [];

  // Read conversation.jsonl if it exists
  let content = null; // null: missing, refused, or changing this tick (a poll: the next one reads it)
  try { content = require('../utils/run-file-read').readSessionFileIfPresent(convPath); } catch (err) { if (!err || !err.inconsistent) { throw err; } }
  if (content !== null) {
    convStat = fs.lstatSync(convPath); // the file just read, never a link's target

    for (const line of content.split('\n')) {
      if (!line.trim()) {
        continue;
      }
      try {
        entries.push(JSON.parse(line));
      } catch {
        // Skip malformed lines
      }
    }
  }

  // Count assistant messages from conversation.jsonl
  let messages = entries.filter(e => e.role === 'assistant').length;

  // Extract latest action from conversation.jsonl
  let latest = extractLatest(entries);

  // Determine lastActivity from conversation.jsonl mtime
  let lastActivity = convStat
    ? computeLastActivity(convStat.mtime)
    : 'never';

  // Read + parse progress.json ONCE; stage/latest/lastActivity below and the
  // newestActivity computation all derive from this single parse.
  let progress = null;
  if (fs.existsSync(progressPath)) {
    try {
      progress = JSON.parse(require('../utils/run-file-read').readSessionFile(progressPath));
    } catch {
      // Ignore malformed progress file
    }
  }

  // Lifecycle stage info from progress.json
  let stage;

  if (progress) {
    stage = progress.stage;

    // Use progress stage label when no assistant entries exist yet
    if (messages === 0 && progress.stageLabel) {
      latest = progress.stageLabel;
    }

    // Use progress.json latestTool for better latest when extractLatest
    // returns a generic fallback (tool_use entries without name)
    if (messages > 0 && progress.latestTool && (latest === 'Working...' || latest === 'Executing tool call...')) {
      latest = `Calling tool: ${progress.latestTool}`;
    }

    // Use messagesReceived from progress when conversation has no assistant entries
    if (messages === 0 && progress.messagesReceived !== undefined) {
      messages = progress.messagesReceived;
    }

    // Use progress updatedAt for lastActivity if more recent
    if (progress.updatedAt) {
      const progressTime = new Date(progress.updatedAt);
      if (!convStat || progressTime > convStat.mtime) {
        lastActivity = computeLastActivity(progressTime);
      }
    }
  }

  // Newest activity timestamp across BOTH sources (conv mtime, progress.updatedAt):
  // feeds lastActivityMs (stall detection) AND lastActivityAt (absolute ISO for
  // agents) from one value so they can never disagree.
  let newestActivity = convStat ? convStat.mtime : null;
  if (progress && progress.updatedAt) {
    const t = new Date(progress.updatedAt);
    if (!newestActivity || t > newestActivity) { newestActivity = t; }
  }
  const lastActivityMs = newestActivity ? Date.now() - newestActivity.getTime() : null;

  const result = {
    messages, lastActivity, latest, lastActivityMs,
    lastActivityAt: newestActivity ? newestActivity.toISOString() : null,
    latestPreview: latestAssistantPreview(entries),
  };
  if (stage !== undefined) {
    result.stage = stage;
  }
  if (progress && progress.usage) {
    result.usage = progress.usage;
  }
  return result;
}

module.exports = {
  readProgress,
  writeProgress,
  writeTerminalProgressSafe,
  extractLatest,
  computeLastActivity,
  STAGE_LABELS,
  STALL_MS,
  isStalled
};
