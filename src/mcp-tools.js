/**
 * MCP Tool Definitions for Amicus
 *
 * Defines all tools exposed by the Amicus MCP server.
 * Uses Zod schemas for input validation (converted to JSON Schema by MCP SDK).
 *
 * @module mcp-tools
 */

const { z } = require('zod');
const { formatAliasNames } = require('./utils/config');
const { READ_CAP_BYTES } = require('./utils/read-slice');
const { GATEWAY_MODES } = require('./utils/model-descriptor');
const { GROUP_DIMS, ROWS_CAP } = require('./spend-query');

/** Zod pattern for safe task IDs (alphanumeric, hyphens, underscores only) */
const safeTaskId = z.string().regex(
  /^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,63}$/,
  'Task ID must be 1-64 alphanumeric, hyphen, or underscore characters, not starting with a hyphen'
);

/** Zod pattern for a Claude Code session id ('current', a UUID, optionally `.jsonl`) — never a path */
const safeSessionId = z.string().regex(
  /^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,127}(\.jsonl)?$/,
  'Session ID must be 1-128 alphanumeric, hyphen, or underscore characters, not starting with a hyphen'
);

/**
 * The formats these values must have to reach an amicus child (src/mcp-child-argv.js applies the
 * same rules to the command line), so a caller hears a refusal from the schema itself.
 */
const safeTag = z.string().regex(/^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,63}$/, '1-64 chars, letters/digits/_/- only, not starting with -');
const safeCowork = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/, 'Cowork process name: letters, digits, ., _ and -, starting with a letter or digit');
const safeDuration = z.string().regex(/^\d{1,6}[mhd]$/, 'a duration such as 30m, 2h or 1d');
const safeLens = z.string().regex(/^[^,-][^,]{0,199}$/, 'a lens name: 1-200 characters, no comma, not starting with -');

/** Zod pattern for safe model identifiers (must not start with -) */
const safeModel = z.string().regex(
  /^[a-zA-Z0-9_/.@:][a-zA-Z0-9_/.@:-]{0,199}$/,
  'Model must be 1-200 chars, start with alphanumeric, and contain only provider/model characters'
);

/** Ruling D5: the `notices` field of a run-starting tool's result is not exhaustive (mcp-notices.js). */
const NOTICES_NOTE = ' A `notices` array in the result, when present, holds only the project-level engine configuration notice for now; other notices arrive as separate text lines.';

/**
 * Build all MCP tools with dynamic descriptions that include live alias names.
 * @returns {Array<{name: string, description: string, inputSchema: object}>}
 */
function getTools() {
  const aliasNames = formatAliasNames();
  return [
  {
    name: 'amicus_start',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    description:
      'Spawn an Amicus session with a different LLM. Returns a task ID immediately. ' +
      'Mode selection: use INTERACTIVE (default, noUi: false) for research, ' +
      'exploration, analysis, and any task where the user benefits from watching ' +
      'progress live. It eliminates the polling problem entirely. ' +
      'Use HEADLESS (noUi: true) only for background automation the user does NOT ' +
      'need to monitor. When in doubt, use interactive. ' +
      'EXCEPTION: When spawning multiple sessions simultaneously, ' +
      'ALWAYS use HEADLESS (noUi: true) for all of them unless the user ' +
      'explicitly requests interactive. Opening multiple Electron windows ' +
      'at once is disruptive. ' +
      'For headless mode, prefer calling amicus_wait with the task ID — one ' +
      'blocking call replaces the sleep+status loop; re-call it while it returns ' +
      'timedOut: true. Fallback (no amicus_wait tool available): ALWAYS run ' +
      '`sleep 25` in your shell before each amicus_status call to enforce the ' +
      'polling interval. ' +
      'For interactive mode, do not poll. Wait for the user to tell you ' +
      'they\'ve clicked Fold, then use amicus_read. ' +
      'Call amicus_guide first if you need help choosing a model or writing a good briefing.' +
      ' Pass includeContext: false when the briefing is fully self-contained.' + NOTICES_NOTE,
    inputSchema: {
      model: safeModel.optional().describe(
        `Short alias (${aliasNames}) or full model ID ` +
        '(bare provider/model is canonical and routes direct-first, e.g. anthropic/claude-opus-4-8; ' +
        'openrouter/provider/model forces OpenRouter). ' +
        'If omitted, uses the configured default. Call amicus_guide to see all aliases.'
      ),
      gateway: z.enum(GATEWAY_MODES).optional().describe(
        'Routing preference: auto (direct-first, default), direct (require a ' +
        'direct provider key), or openrouter (force OpenRouter).'
      ),
      prompt: z.string().describe(
        'Detailed task briefing. Include: objective, background, ' +
        'files of interest, success criteria.'
      ),
      agent: z.enum(['Chat', 'Plan', 'Build']).optional()
        .describe(
          'Agent mode. Chat (interactive default; headless runs auto-convert ' +
          'to Build): reads auto, writes ask permission. Plan: analysis without ' +
          'edits (reads, searches and shell allowed). Build: full auto (all operations approved).'
        ),
      noUi: z.boolean().optional().describe(
        'Run headless without GUI. Default false (opens Electron window).'
      ),
      thinking: z.enum([
        'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'
      ]).optional().describe(
        'Reasoning effort level. Omitted: nothing is sent and the provider\'s own default effort governs. A level the model does not declare is refused before anything is spent (the engine lists what each model declares). A model the engine\'s catalogue does not know in time is sent the level unverified (variantUnverified: true on the record).'
      ),
      timeout: z.number().int('must be a whole number of minutes').positive('must be a positive number of minutes').optional().describe(
        'Headless timeout in minutes. Default: 15. Only applies when noUi is true.'
      ),
      contextTurns: z.number().int('must be a whole number').positive('must be a positive number').max(999999999).optional().describe(
        'Max conversation turns to include from your Claude session. Default: 50.'
      ),
      contextSince: safeDuration.optional().describe(
        'Time filter for context — include only turns from the last N minutes/hours/days. ' +
        'Format: 30m, 2h, 1d. Overrides contextTurns when set.'
      ),
      contextMaxTokens: z.number().int('must be a whole number').positive('must be a positive number').max(999999999).optional().describe(
        'Cap on context size in tokens. Default: 80000.'
      ),
      summaryLength: z.enum(['brief', 'normal', 'verbose']).optional().describe(
        'Fold summary verbosity. brief: key findings only. normal (default): full ' +
        'structured output. verbose: maximum detail.'
      ),
      includeContext: z.boolean().optional().describe(
        'Whether to include parent conversation history as context. '
        + 'Default: true. Set to false when the briefing is self-contained '
        + 'and does not depend on prior conversation. See amicus_guide for guidance.'
      ),
      coworkProcess: safeCowork.optional().describe(
        'Cowork VM process name (e.g., "modest-laughing-goodall"). ' +
        'Extract from CWD: /sessions/<name>/. Required for parent context loading.'
      ),
      parentSession: safeSessionId.optional().describe(
        'Claude Code session UUID for exact context matching. ' +
        'Prevents ambiguity when multiple sessions are active in the same project.'
      ),
      windowPosition: z.enum(['right', 'left', 'center']).optional()
        .default('right').describe(
          'Where to place the Amicus window on screen. ' +
          'right (default): flush against the right edge. ' +
          'left: flush against the left edge. center: centered.'
        ),
      pack: z.string().optional().describe('Policy pack name or path — bench/chair/options/template defaults for this run; explicit params override pack values (recorded either way).'),
      tag: safeTag.optional().describe('Label this session for list/search/spend grouping'),
      project: z.string().optional().describe(
        'Optional project directory path. Auto-detected from working directory if omitted.'
      ),
    },
  },
  {
    name: 'amicus_status',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    description:
      'Check the status of a running Amicus session. Returns status ' +
      '(running/complete), elapsed time, and progress info. Primarily ' +
      'for headless mode \u2014 in interactive mode, wait for the user to ' +
      'tell you the session is done instead of polling.',
    inputSchema: {
      taskId: safeTaskId.describe(
        'The task ID returned by amicus_start.'
      ),
      project: z.string().optional().describe(
        'Optional project directory path. Auto-detected from working directory if omitted.'
      ),
    },
  },
  {
    name: 'amicus_wait',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    description:
      'Wait (block inside one tool call) until an Amicus session or fan-out wave ' +
      'reaches a terminal state, or until timeoutMs elapses. Returns the same JSON ' +
      'shape as amicus_status plus {timedOut, waitedMs} (and {hint} on timeout), with ' +
      'next_poll stripped/replaced. PREFER this over sleep+amicus_status polling for ' +
      'headless runs: one call replaces many polls. If it returns timedOut: true the ' +
      'run is still going — simply call amicus_wait again. Works for any session or ' +
      'wave, including ones started by other processes.',
    inputSchema: {
      taskId: safeTaskId.optional().describe('The session task ID (or wave ID) to wait on.'),
      waveId: safeTaskId.optional().describe('Alias for taskId when waiting on a fan-out wave.'),
      timeoutMs: z.number().int().min(1000).max(110000).optional().describe(
        'Max wait in milliseconds. Default 50000; capped at 110000 so the call ' +
        'returns before typical MCP client kill windows. On expiry the tool ' +
        'returns {timedOut: true} instead of erroring.'
      ),
      project: z.string().optional().describe(
        'Optional project directory path. Auto-detected from working directory if omitted.'
      ),
    },
  },
  {
    name: 'amicus_read',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    description:
      'Read the results of a completed Amicus session. Returns the summary ' +
      'by default, or full conversation history, or session metadata. ' +
      'Every mode is capped at ~50KB by default; when content exceeds the ' +
      'cap and no offset/limit/tail is given, the response is the TAIL of ' +
      'the content with a "[truncated: ...]" notice as the first line — use ' +
      'offset/limit or tail to page through the rest.',
    inputSchema: {
      taskId: safeTaskId.describe('The task ID to read.'),
      mode: z.enum(['summary', 'conversation', 'metadata']).optional()
        .default('summary').describe(
          'What to read. summary (default): the fold summary. ' +
          'conversation: full message history. metadata: session info ' +
          '(always small; offset/limit/tail are ignored in this mode).'
        ),
      offset: z.number().int().min(0).optional().describe(
        'Byte offset to start reading from (0-based). When given, no cap or ' +
        'truncation notice applies — the result is simply bounded by `limit` ' +
        `(default ${READ_CAP_BYTES} bytes). Takes precedence over \`tail\` if ` +
        'both are given. Ignored in mode "metadata".'
      ),
      limit: z.number().int().min(1).max(READ_CAP_BYTES).optional().describe(
        `Max bytes to return, 1-${READ_CAP_BYTES}. Defaults to the ${READ_CAP_BYTES}-byte ` +
        'cap. Ignored in mode "metadata".'
      ),
      tail: z.boolean().optional().describe(
        'Return the last `limit` bytes instead of the start. Ignored if ' +
        '`offset` is also given, and ignored in mode "metadata". This is ' +
        'also the implicit default when content exceeds the cap and neither ' +
        '`offset` nor `tail` is set.'
      ),
      project: z.string().optional().describe(
        'Optional project directory path. Auto-detected from working directory if omitted.'
      ),
    },
  },
  {
    name: 'amicus_list',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    description:
      'List all Amicus sessions for the current project. Shows task ID, ' +
      'model, status, tag, createdAt, and briefing excerpt. Use `search` to ' +
      'filter by id/tag/briefing substring.',
    inputSchema: {
      status: z.string().optional().describe(
        "Filter by status ('all', 'running', 'complete', 'error', 'aborted', …). Default: show all."
      ),
      search: z.string().optional().describe(
        'Case-insensitive substring filter over id, tag, and briefing material (F8 D15).'
      ),
      project: z.string().optional().describe(
        'Optional project directory path. Auto-detected from working directory if omitted.'
      ),
    },
  },
  {
    name: 'amicus_resume',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    description:
      'Reopen a previous Amicus session with full conversation history ' +
      'preserved. A window resume continues in the same OpenCode session; with noUi: true a new one is started. ' +
      'With noUi: true the model is sent only about the newest 80,000 tokens of the earlier conversation. ' +
      'Returns a task ID immediately — use amicus_wait to block until done ' +
      '(or poll amicus_status).' + NOTICES_NOTE,
    inputSchema: {
      taskId: safeTaskId.describe(
        'The task ID of the session to resume.'
      ),
      noUi: z.boolean().optional().default(false).describe(
        'Resume in headless mode. Default false (opens Electron window).'
      ),
      timeout: z.number().int('must be a whole number of minutes').positive('must be a positive number of minutes').optional().describe(
        'Headless timeout in minutes. Default: 15. Only applies when noUi is true.'
      ),
      project: z.string().optional().describe(
        'Optional project directory path. Auto-detected from working directory if omitted.'
      ),
    },
  },
  {
    name: 'amicus_continue',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    description:
      'Start a new Amicus session that inherits a previous session\'s ' +
      'conversation as context. The previous session\'s messages become ' +
      'read-only background for the new task. Returns a task ID ' +
      'immediately — use amicus_wait to block until done (or poll amicus_status).' + NOTICES_NOTE,
    inputSchema: {
      taskId: safeTaskId.describe(
        'The task ID of the previous session to continue from.'
      ),
      prompt: z.string().describe(
        'New task description for the continuation.'
      ),
      model: safeModel.optional().describe(
        `Override model — short alias (${aliasNames}) or full model ID. Bare provider/model routes ` +
        'direct-first (canonical); openrouter/provider/model forces OpenRouter. Defaults to the ' +
        "original session's model."
      ),
      gateway: z.enum(GATEWAY_MODES).optional().describe(
        'Routing preference: auto (direct-first, default), direct (require a ' +
        'direct provider key), or openrouter (force OpenRouter).'
      ),
      noUi: z.boolean().optional().default(false).describe(
        'Run headless. Default false (opens Electron window).'
      ),
      timeout: z.number().int('must be a whole number of minutes').positive('must be a positive number of minutes').optional().describe(
        'Headless timeout in minutes. Default: 15. Only applies when noUi is true.'
      ),
      contextTurns: z.number().int('must be a whole number').positive('must be a positive number').max(999999999).optional().describe(
        'Max turns from the previous session\'s conversation to include as context. Default: 80000 tokens.'
      ),
      contextMaxTokens: z.number().int('must be a whole number').positive('must be a positive number').max(999999999).optional().describe(
        'Cap on previous session context size in tokens. Default: 80000.'
      ),
      project: z.string().optional().describe(
        'Optional project directory path. Auto-detected from working directory if omitted.'
      ),
    },
  },
  {
    name: 'amicus_setup',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    description:
      'Open the Amicus setup wizard to configure API keys and default ' +
      'model. Launches an interactive Electron window for configuration.',
    inputSchema: {},
  },
  {
    name: 'amicus_abort',
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    description:
      'Abort a running Amicus session. Stops the OpenCode agent ' +
      'immediately. Use when a session is taking too long or is no ' +
      'longer needed.',
    inputSchema: {
      taskId: safeTaskId.describe(
        'The task ID of the running session to abort.'
      ),
      project: z.string().optional().describe(
        'Optional project directory path. Auto-detected from working directory if omitted.'
      ),
    },
  },
  {
    name: 'amicus_fanout',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    description:
      'Run N models on the SAME prompt in parallel (one shared engine) and ' +
      'aggregate the results. Headless only. Returns {waveId, taskIds[]} ' +
      'immediately. Preferred: call amicus_wait with the waveId — one blocking ' +
      'call replaces polling; re-call it while it returns timedOut: true. ' +
      'Fallback (no amicus_wait tool available): poll amicus_status with the ' +
      'waveId (run `sleep 25` between polls). Either way, amicus_read the waveId ' +
      'when done for the aggregated JSON wave document (per-leg summaries ' +
      'inside). Each leg is also an ordinary session readable by taskId.' + NOTICES_NOTE,
    inputSchema: {
      models: z.array(safeModel).min(1).max(10).optional().describe(
        `1-10 models (2+ for genuine fan-out). Short aliases (${aliasNames}) or full model IDs — ` +
        'bare provider/model routes direct-first (canonical), openrouter/provider/model forces ' +
        "OpenRouter. Duplicates allowed. Omit when using 'council'."
      ),
      council: z.string().optional().describe(
        "Run a saved council, or a built-in bench ('free', 'budget', 'frontier'), instead of 'models'. " +
        "Expands to the council's members; a saved council of the same name shadows a built-in. " +
        'Mutually exclusive with \'models\'.'
      ),
      gateway: z.enum(GATEWAY_MODES).optional().describe(
        'Routing preference: auto (direct-first, default), direct (require a ' +
        'direct provider key), or openrouter (force OpenRouter).'
      ),
      prompt: z.string().min(1, 'prompt must not be empty').describe(
        'The briefing sent to every model. Self-contained briefings work best (set includeContext false).'
      ),
      agent: z.enum(['Plan', 'Build']).optional().describe(
        'Agent mode for every leg. Build (default): full tool access. Plan: analysis without edits (reads, searches and shell allowed). Chat is not supported headless.'
      ),
      thinking: z.enum(['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']).optional().describe(
        'Reasoning effort for every leg. Omitted: nothing is sent and each provider\'s own default effort governs. A leg whose model does not declare the level is refused before anything is spent; the other legs run. A leg whose model the engine\'s catalogue does not know in time is sent the level unverified.'
      ),
      timeout: z.number().int('timeout must be a whole number of minutes').positive('timeout must be a positive number of minutes').optional().describe(
        'Per-leg timeout in minutes (wall-clock ≈ slowest leg). Default: 15.'
      ),
      summaryLength: z.enum(['brief', 'normal', 'verbose']).optional().describe(
        'Summary verbosity for every leg.'
      ),
      includeContext: z.boolean().optional().describe(
        'Include parent conversation context (built once, shared by all legs). ' +
        'Default: true. Set false for self-contained briefings.'
      ),
      coworkProcess: safeCowork.optional().describe(
        'Cowork VM process name (e.g., "modest-laughing-goodall"). ' +
        'Extract from CWD: /sessions/<name>/. Required for parent context loading from Cowork.'
      ),
      parentSession: safeSessionId.optional().describe(
        'Claude Code session UUID for exact context matching. ' +
        'Prevents ambiguity when multiple sessions are active in the same project.'
      ),
      onComplete: z.enum(['mcp-notify']).optional().describe(
        'Advisory: send an MCP info notification carrying the terminal event doc when the run ' +
        'finishes (best-effort; amicus_wait remains the reliable completion mechanism). Exec ' +
        'commands are NOT accepted over MCP.'
      ),
      pack: z.string().optional().describe('Policy pack name or path — bench/chair/options/template defaults for this run; explicit params override pack values (recorded either way).'),
      tag: safeTag.optional().describe('Label this session for list/search/spend grouping'),
      project: z.string().optional().describe(
        'Optional project directory path. Auto-detected from working directory if omitted.'
      ),
    },
  },
  {
    name: 'amicus_council_tally',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    description:
      'Deterministic council tally over an ASSEMBLED, de-anonymized input ' +
      '(meta + findings + adjudications + rankings). Peers-only tier cascade ' +
      '(Confirmed/Contested/Disputed/Unchecked/Singleton) + street-cred. Pure + synchronous: ' +
      'returns the tally record immediately. No subprocess, no polling. Claude ' +
      'assembles the input and may override margin tiers afterward.',
    inputSchema: {
      // v4.8 PR4c R4c-5: the three seat keys are declared here or zod SILENTLY
      // STRIPS them, and `amicus_council_tally` stays permanently on the #137
      // behaviour while `amicus council tally` (a raw JSON.parse with no schema)
      // gets the fix. Deliberately PERMISSIVE — validate the envelope, let
      // tally() be the single arbiter of shape on both paths, matching
      // amicus_verdict's own `record: z.record(z.any())`. `z.array(z.record())`
      // would reject a string seat table the CLI accepts, and a bare
      // `.optional()` would reject the `|| null` a hand-assembling caller
      // writes, which serializes byte-identically to omitting the key.
      // ⚠️ ALL THREE keys carry `.nullable()`, not two of three (council C1).
      // Bare `.optional()` on `seats` failed the WHOLE call with `seats:
      // Expected array, received null` where `amicus council tally` — the raw
      // JSON.parse at cli-handlers-council.js:24 — accepts it and every
      // seat-space reader treats it as absent (`Array.isArray(null)` is
      // false). That is the same silent fork in the same schema, one key
      // later. `amicus_verdict` below already spells its array/record
      // envelope keys this way (`seatLoss` :461, `degrades` :465).
      meta: z.object({
        runId: z.string(), runType: z.string().optional(), date: z.string().optional(),
        models: z.array(z.string()).min(1), chair: z.string().optional(),
        claudeInCouncil: z.boolean().optional(), seats: z.array(z.any()).nullable().optional(),
        // v4.9 W5.2: declared or zod strips it (the same #137-shaped silent
        // fork as the seat keys above) — a task run's meta.intent would vanish
        // from every hand-assembled MCP call and the ledger gates would see a
        // review run.
        // ⚠️ PR #200 round-4 C1: an ENUM here, NOT the permissive z.string()
        // the neighbouring envelope keys use — because this key's failure
        // direction is not inert. `intent` is read by exact match (`=== 'task'`)
        // at every consumer, so a near-miss spelling ('Task') passed a
        // z.string(), rode meta VERBATIM into tally.json, and matched NOTHING:
        // the ledger gates in cli-handlers-council.js and mcp-server.js then
        // APPEND the task run's rankings to the reliability ledger — the
        // polluting direction. (PR #200 round-5 B1 closed the same hazard on the
        // OTHER door: `amicus council tally` reads that file with no schema at
        // all, so runTally now refuses an unmatched spelling before its own gate.
        // Both doors state the same two values; neither gate was widened.)
        // The `.nullable()`/permissive idiom above is for
        // keys where tally() can still be the single arbiter of shape; it
        // cannot arbitrate a value whose whole meaning is its exact spelling.
        // Both spellings accepted, matching amicus_council_run's enum below, so
        // one input does not mean two things at two doors.
        intent: z.enum(['review', 'task']).optional(),
        // #307: declared or zod strips it. `true` says every judge was given the WHOLE material (not a cut one), so two agreeing peers lift a raiser's mark; set it only then.
        judgeMaterial: z.boolean().optional(),
      }).describe('Run metadata; meta.models lists every reviewed model.'),
      findings: z.array(z.object({
        id: z.string(), raiser: z.string(), severity: z.string(), claim: z.string().optional(),
        raiserSeat: z.string().nullable().optional(),
        // SI-23 (R10): `location` was silently stripped by this closed
        // z.object too — the same #137-shaped fork as the seat keys above,
        // one key later. R10 (as relayed) also named `evidence`/`file`/`line`
        // as siblings to fix here; MEASURED against findings.js :: REQUIRED
        // (Stage-1's required-field list), briefings.js ::
        // FINDINGS_JSON_SHAPE (the JSON contract every reviewer is briefed
        // on), and every `f.<key>` read under src/ — none of those three
        // exist anywhere in this codebase's finding shape. Only `location`
        // does: anonymize.js :: toGlobalFindings forwards it alongside
        // `claim` into the exact "run-global findings" shape this tool
        // already documents below, and briefings-debate.js ::
        // findingBlockDefense / debate.js :: debateTargets read it on the
        // engine's native debate stage — unreachable from this MCP tool
        // today (no MCP debate step exists), so this is a document-shape /
        // round-trip fix here, not an unlocked renderer. `rationale` is also
        // Stage-1-required but toGlobalFindings does not forward it past
        // Stage-1 either; adding it here would invent a shape the engine's
        // own path never produces, so it stays out.
        // Plain `.optional()`, matching `claim` immediately above — a
        // same-shape string sibling, not a seat field, so the `.nullable()`
        // seat idiom explained above `meta` doesn't apply here.
        // tally.js :: tally's `outFindings` map was ALSO dropping
        // `claim`/`location` from every finding regardless of what survived
        // validation, on the CLI and MCP paths alike — declaring the field
        // here alone would validate but never reach the document, so that
        // map forwards both, the same emit-when-present way it already
        // forwards `raiserSeat`. R10 shipped only `location`'s forward and
        // left `claim`'s for later (`claim` was already declared above,
        // pre-R10); SI-23 fix round 1 (PR #183 council, A1/B1) closed that
        // gap in the same map, same convention.
        location: z.string().optional(),
        unchecked: z.string().optional(),
      })).describe('Run-global findings (ids already A1/B2/C3-prefixed by Claude).'),
      adjudications: z.array(z.object({
        judge: z.string(), findingId: z.string(), verdict: z.enum(['agree', 'dispute', 'neutral', 'unverifiable']),
        seat: z.string().nullable().optional(),
      })).describe('One row per (judge × finding).'),
      // v4.8 T3.2: `seat` added here to match `adjudications.seat` immediately
      // above — the channel run-assemble.js's buildTallyInput now puts on
      // rankings[] (the judge's own seat, emit-when-DIFFERENT) is otherwise
      // unreachable from a hand-assembled MCP call: zod strips unknown keys
      // by default. NOT R10's territory — R10 covers SI-23 (findings[]
      // losing evidence/file/line) as its own document-shape PR; this is a
      // different field on a different array, and the adjudications.seat
      // precedent immediately above is this repo's own pattern of adding a
      // seat field in the PR that introduces it, not deferring to a later
      // schema PR.
      // v4.8 T3.3 adds `orderSeats` for the same reason and by the same rule.
      // It is the seat-valued PARALLEL of `order` (street-cred.js ::
      // rankPositions keys on it), so without the declaration an MCP caller
      // that sends it gets the alias collapse SI-20 exists to fix, silently.
      // `nullable()` inside the arrays is load-bearing, not defensive:
      // anonymize.js :: rankingToOrder emits `null` for every slot with no
      // distinguishing seat, so a mixed bench legitimately sends nulls.
      rankings: z.array(z.object({
        judge: z.string(), order: z.array(z.union([z.string(), z.array(z.string())])),
        seat: z.string().nullable().optional(),
        orderSeats: z.array(z.union([z.string().nullable(),
          z.array(z.string().nullable())])).nullable().optional(),
      })).describe("Each judge's preference order over the reviews (ties = nested array)."),
      runStats: z.array(z.record(z.any())).optional().describe('Optional per-model run stats (status/duration/usage).'),
      project: z.string().optional().describe('Optional project directory path.'),
    },
  },
  {
    name: 'amicus_council_stats',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    description:
      'Per-model reviewer reliability derived from the append-only council ledger ' +
      '(avg peers-only street-cred, lifetime confirm/fact-error rates). ' +
      '`taskRuns`, when present, is what each seat did in task runs: counts only, no peer ranking, ' +
      'not part of the reliability numbers. Read-only; no inputs required.',
    inputSchema: {
      project: z.string().optional().describe('Optional project directory path.'),
    },
  },
  {
    name: 'amicus_verdict',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    description:
      "Merge a tally record with Claude's Stage-4 decisions into the verdict " +
      'object (final tiers after overrides, decisions, applied flags). Pure + ' +
      'synchronous; returns the verdict. Writes nothing unless render:true AND ' +
      'outDir are given — then it also refreshes <outDir>/report.html.',
    inputSchema: {
      // PR #200 tail B1: the trim warning lives HERE, on `record`, not on the
      // tool description — every sibling that can be silently destroyed
      // (overallVerdict, seatLoss, degrades) states its own preserve-or-lose
      // rule in its own describe, and this is the same class of loss.
      record: z.record(z.any()).describe('A tally() output record (from amicus_council_tally). '
        + 'If you trim it by hand to save tokens, PRESERVE meta.intent: on this tool it is the '
        + 'ONLY carrier of task mode (the CLI has three), so dropping it silently rebuilds a task '
        + "run on the review scale — ANSWER: becomes VERDICT: and the report's Answer summary "
        + 'becomes Verdict summary.'),
      decisions: z.array(z.object({
        id: z.string(), decision: z.string().optional(), applied: z.boolean().optional(),
        duplicateOf: z.string().nullable().optional(),
        tierOverride: z.object({ from: z.string(), to: z.string(), reason: z.string() }).nullable().optional(),
      })).optional().describe('Stage-4 per-finding decisions (default []).'),
      overallVerdict: z.string().nullable().optional().describe(
        "The chair's terminal line — VERDICT: on a review run, ANSWER: on a task run — read " +
        'from the engine-written <runDir>/verdict.json (or the closing terminal line of ' +
        'chair-output.md). Pass it through whenever you overwrite verdict.json — it is the ' +
        'only copy, tally.json has none. Omit when the chair was skipped; never author one ' +
        'yourself.'),
      seatLoss: z.record(z.any()).nullable().optional().describe(
        'The engine-written <runDir>/verdict.json seatLoss block (v4.5.2 — critic seating). ' +
        'Additive passthrough — preserved onto the rebuilt verdict; omitted → absent, never ' +
        'fabricated (#87).'),
      degrades: z.array(z.record(z.any())).nullable().optional().describe(
        'The engine-written <runDir>/verdict.json degrades[] (v4.6 Plan 2 — what was lost). ' +
        'Additive passthrough — preserved onto the rebuilt verdict; omitted → absent, never ' +
        'fabricated (#87).'),
      coverage: z.record(z.any()).nullable().optional().describe(
        'The engine-written <runDir>/verdict.json coverage block (#307 — what the council was shown). ' +
        'Additive passthrough — preserved onto the rebuilt verdict; an invalid value is dropped, never ' +
        'fabricated. When given, it wins over the coverage read from the prior verdict.json in outDir; ' +
        'omit both and the rebuilt verdict carries none.'),
      render: z.boolean().optional().describe('Also return the markdown rendering of the decided verdict (and refresh report.html when outDir is given).'),
      outDir: z.string().optional().describe('Dir to write report.html into when render:true — resolved against the project dir and rejected if it escapes it. Omit to write nothing. Pass the run\'s own folder even without render: the sources each seat opened (issue 379), and coverage when you pass none, are carried over from its verdict.json.'),
      project: z.string().optional().describe('Optional project directory path.'),
    },
  },
  {
    name: 'amicus_council_run',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    description:
      'Run the FULL headless council engine: Stage-1 independent reviews → ' +
      'anonymized peer cross-review → deterministic tally → non-bench chair ' +
      'synthesis → verdict.json + report.html, without any orchestrating agent. ' +
      'A review run whose project is inside a git repository gives its seats a read-only copy of the repository by ' +
      'default, and the files they open are sent to the seat models\' providers (see tree). Judges and debate legs can open files in the same copy by default; what they open goes to the provider each judge or debate leg runs on (see treeJudges). ' +
      'Returns {runId, runDir} immediately (async). Preferred: call amicus_wait ' +
      'with the runId; re-call while it returns timedOut: true. Artifacts land ' +
      'in runDir. Exit semantics: run.json status complete (full run), partial ' +
      '(degraded: dead leg / thin judging / no chair verdict), error, aborted. ' +
      'A finished run may list lessons: facts about its seats worth keeping. Offer the user a note for notesFile, ' +
      'their own notes, and write it only after they agree.' + NOTICES_NOTE,
    inputSchema: {
      briefingFile: z.string().describe(
        'Path to the briefing file (self-contained material + criteria). The file is ' +
        'copied into the run dir; councils always brief via file (no inline prompt).'
      ),
      models: z.array(safeModel).min(2).max(10).optional().describe(
        `2-10 bench seats. Short aliases (${aliasNames}) or full model IDs. Omit when using 'council'.`
      ),
      council: z.string().optional().describe(
        "Run a saved council or built-in bench ('free', 'budget', 'frontier') instead of 'models'."
      ),
      chair: safeModel.optional().describe(
        "Chair model (default 'deepseek'). Must NOT be a bench seat; synthesizes the verdict."
      ),
      critic: safeModel.optional().describe(
        'Optional critic seat: one bench member swaps to an adversarial brief. Must BE a bench seat. ' +
        'Mutually exclusive with lenses.'
      ),
      lenses: z.array(safeLens).optional().describe(
        'Optional expert lenses, one per seat (count must equal seat count). Forces no-ledger. ' +
        'Mutually exclusive with critic.'
      ),
      outDir: z.string().optional().describe(
        'Run directory (default <project>/council-<runId>/).'
      ),
      maxCost: z.number().positive('maxCost must be a positive number').optional().describe(
        'Whole-run USD ceiling, checked before each paid stage launch.'
      ),
      timeoutMinutes: z.number().int('must be a whole number of minutes').positive('must be a positive number of minutes').optional().describe(
        'Per-leg timeout in minutes (existing fanout semantics). Default: 15.'
      ),
      gateway: z.enum(GATEWAY_MODES).optional().describe(
        'Routing preference: auto (default), direct, or openrouter.'
      ),
      debate: z.boolean().optional().describe(
        'Add a Stage-2.5 rebuttal round: raisers defend Contested/Disputed findings and ' +
        'disputing judges re-vote before the chair synthesizes.'
      ),
      claudeReviewFile: z.string().optional().describe(
        "Path to Claude's own review file (prose + findings JSON) to include as a judged " +
        'entry. Claude is reviewed and ranked like a seat, but never judges or chairs.'
      ),
      noCostGate: z.boolean().optional().describe(
        'Disable the per-leg price gate for the WHOLE run (repairs and chair included). ' +
        'Use for an intentional o3-class council. Independent of maxCost, which still caps the total.'
      ),
      onComplete: z.enum(['mcp-notify']).optional().describe(
        'Advisory: send an MCP info notification carrying the terminal event doc when the run ' +
        'finishes (best-effort; amicus_wait remains the reliable completion mechanism). Exec ' +
        'commands are NOT accepted over MCP.'
      ),
      pack: z.string().optional().describe('Policy pack name or path — bench/chair/options/template defaults for this run; explicit params override pack values (recorded either way).'),
      tag: safeTag.optional().describe('Label this session for list/search/spend grouping'),
      // v4.9 W5.2: `.optional()` never `.default()` — absent IS 'review'.
      intent: z.enum(['review', 'task']).optional().describe(
        "Run intent (v4.9). 'task' marks a task-mode run, recorded as intent: 'task' on " +
        "run.json/verdict.json and kept out of the reliability ledger; 'review' is the " +
        'default and is never stored.'
      ),
      tools: z.array(z.string().min(1)).max(12).optional().describe(
        'Tool ids stage-1 seats may use, by the engine\'s own ids (task mode defaults to webfetch and websearch (when web search is on), review to none). ' +
        'A review run in a git repository already gives seats read, glob and grep on a copy of the repository (see tree). ' +
        'Over MCP the only tools you can add are ones that never touch local files (webfetch, websearch, todowrite); ' +
        'read, grep, glob and bash on the live project folder are refused here. task, skill, question, invalid, edit, write and ' +
        'apply_patch are always refused. Cannot be combined with agent (task runs only).'
      ),
      // #307 step 3b: src/mcp-council-tree.js :: resolveMcpTree turns these into the child's tree flags.
      tree: z.enum(['working', 'none']).optional().describe(
        'What the review seats can read besides the briefing. Omit it, and a review run whose project folder is inside a git ' +
        'repository gives each seat a temporary read-only copy of the files git tracks in that repository\'s top folder ' +
        '(current content, uncommitted edits included). Left out of the copy: secret and common credential files by name, ' +
        'instruction files, engine configuration, the .git folder, links, and amicus\'s own records. The files a seat opens ' +
        'are sent to that seat\'s model provider, and the reviews that quote them go to the judges and the chair; what a judge writes goes to the chair too. ' +
        'By default the judges and debate legs can also open files in the copy (see treeJudges); the chair cannot. The copy is ' +
        'made only when the repository\'s top folder is at or below a folder the MCP client opened, a folder ' +
        'AMICUS_PROJECT_ROOTS lists, the project folder, or the system temp folder. The project folder counts ' +
        'only when it lies at or below one of those, AMICUS_PROJECT_DIR or the folder the server was started in. ' +
        'None of the folders named here counts when it is or holds your home folder. Otherwise, and whenever the copy cannot be made, the run goes ahead on the briefing alone ' +
        'and the tree field of amicus_status and amicus_wait says why. "working": also copy untracked files git does not ' +
        'ignore; the run fails if the copy cannot be made. "none": briefing only. Task runs never get a copy.'
      ),
      treeRef: z.string().regex(/^[A-Za-z0-9_./@^~{}+][A-Za-z0-9_./@^~{}+-]{0,199}$/,
        'a git ref: 1-200 characters (letters, digits and _ . / @ ^ ~ { } + -), not starting with -').optional().describe(
        'Give the seats a copy of the files at a git ref (branch, tag or commit) instead of the working tree; git objects ' +
        'are read and nothing is checked out. The run fails if the ref does not resolve or the copy cannot be made. ' +
        'Over MCP this works only in an ordinary repository, one whose .git is a real folder at its top with no shared, ' +
        'redirected or linked git data; a linked worktree, a submodule checkout or a clone that shares another repository\'s ' +
        'objects is refused (use tree: "working" there). Not together with tree.'
      ),
      // #307 step 4: src/mcp-council-tree.js :: resolveMcpTree turns it into --tree-judges / --no-tree-judges.
      treeJudges: z.boolean().optional().describe(
        'Judges and debate legs open files in the copy the seats read with read, glob and grep (never webfetch or websearch); what those tools return goes to the provider each judge or debate leg runs on. Judges are the seat models and may open files they did not open as seats; the chair cannot open the copy. On by default when the run has a copy; false turns it off. true makes it a requirement and is refused when the run has no copy (tree "none", a task run, or a default copy that was skipped).'
      ),
      agent: z.enum(['Plan', 'Build']).optional().describe(
        'Task runs only: run every leg on the engine\'s own agent instead of the council agents (no tool allowlist). Refused on a review run.'
      ),
      coverage: z.object({
        bytesShown: z.number().int().nonnegative(), bytesTotal: z.number().int().nonnegative(),
        filesShown: z.number().int().nonnegative(), filesTotal: z.number().int().nonnegative(),
      }).strict().optional().describe(
        'What the council was shown, declared by you: bytesShown of bytesTotal and filesShown of filesTotal (whole numbers, each shown no larger than its total). ' +
        'Recorded as coverage in run.json and verdict.json and printed in the report; amicus does not measure it. Omit it and the report says the totals were not declared.'
      ),
      ui: z.boolean().optional().describe(
        'Auto-open the Council Workspace window on this run. Default: opens when the client is ' +
        'Claude Code (local), Electron is installed, a display exists, and config workspace.autoOpen is ' +
        'not false. false: never open. true: open even for other clients (still requires Electron + ' +
        'a display; never installs).'
      ),
      project: z.string().optional().describe(
        'Optional project directory path. Auto-detected from working directory if omitted.'
      ),
    },
  },
  {
    name: 'amicus_spend',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    description:
      'Read-only cross-run cost rollup from the spend ledger (mirrors the CLI ' +
      '`amicus spend` query flags). Filter by since/wave/council/project/model/op, keep ' +
      'only failed (wasted) rows, and group by a dimension. Returns a versioned ' +
      'spend doc (ids/numbers/paths only, never model-generated text) — never fenced.',
    inputSchema: {
      since: z.string().optional().describe(
        "Only rows from the last N days, as an integer followed by 'd' (e.g. '7d')."
      ),
      wave: z.string().optional().describe('Only rows from this fan-out wave id.'),
      council: z.string().optional().describe('Only rows from this council run id or preset name.'),
      filterProject: z.string().optional().describe(
        'Only rows whose recorded project dir matches this absolute path (a ledger-row ' +
        'filter, NOT this tool\'s working-directory selector — the ledger is global, not ' +
        'per-project). Pass \'.\' to mean the current project dir.'
      ),
      model: z.string().optional().describe('Only rows whose model id starts with this.'),
      op: z.enum(['start', 'continue', 'resume', 'leg']).optional().describe('Only rows for this operation.'),
      failed: z.boolean().optional().describe('Only non-complete (wasted) rows.'),
      groupBy: z.enum(GROUP_DIMS).optional().describe(
        `Group the rollup by this dimension (default 'model'). One of: ${GROUP_DIMS.join(', ')}.`
      ),
      rows: z.boolean().optional().describe(`Include matching raw rows in the result, capped at ${ROWS_CAP}.`),
    },
  },
  {
    name: 'amicus_guide',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    description:
      'Get detailed usage instructions for Amicus — when to spawn ' +
      'sessions, how to write good briefings, agent selection guidelines, ' +
      'and the async workflow pattern. Call this first if you haven\'t ' +
      'used Amicus before.',
    inputSchema: {},
  },
  ];
}

/**
 * Returns the guide text for the amicus_guide tool.
 * Includes live alias table from user config.
 * @returns {string} Markdown-formatted guide text
 */
function getGuideText() {
  const { getEffectiveAliases } = require('./utils/config');
  const { RUNNING_VERSION, versionWarning } = require('./utils/version-info');
  const aliases = getEffectiveAliases();
  const aliasRows = Object.entries(aliases)
    .map(([name, model]) => `| ${name} | ${model} |`)
    .join('\n');
  // #33: surface the running version (and a call-time staleness warning) so a
  // post-upgrade agent session can tell it's running old code. Spec 2026-08-03
  // adds the registry-side sibling: a newer release exists (not latched here —
  // the guide is the on-demand surface).
  const warn = versionWarning();
  const updateLine = require('./utils/update-notice').guideUpdateLine();
  const versionLine = `**Running amicus version:** ${RUNNING_VERSION}`
    + (updateLine ? `\n\n> ${updateLine}` : '')
    + (warn ? `\n\n> ⚠️ ${warn}` : '');

  return `# Amicus Usage Guide

${versionLine}

## What Is Amicus?
Amicus spawns parallel conversations with different LLMs and folds results back into your context.

## When to Use Amicus
**DO:** Different model's strengths needed, deep exploration, parallel investigation.
**DON'T:** Simple tasks you can handle directly.

## Async Workflow

### Headless Mode (noUi: true)
1. amicus_start with model + prompt + noUi: true -> get task ID
2. **Preferred:** call amicus_wait with the task ID — one blocking call (up to
   ~50s) replaces the sleep+status loop; re-call it while it returns timedOut: true
3. amicus_read to get the summary once complete
4. Act on findings

**Fallback (only if amicus_wait is unavailable):**
1. Run \`sleep 25\` in your shell (this enforces the polling interval)
2. amicus_status to check progress
3. If still running, run \`sleep 25\` again before each subsequent amicus_status call
4. amicus_read to get the summary once complete

**IMPORTANT (fallback path only):** Always run \`sleep 25\` before every amicus_status call. This is not optional. Each premature poll wastes context tokens for zero benefit. The sleep command enforces the wait mechanically.

### Interactive Mode (noUi: false, default)
1. amicus_start with model + prompt -> get task ID
2. Tell the user: "Let me know when you're done with the session and have clicked Fold."
3. Do NOT poll amicus_status. Wait for the user to tell you it's done.
4. If the user starts a new message without mentioning the session, ask if they're done or just call amicus_read
5. Act on findings

### Fan-Out (amicus_fanout)
Run the SAME prompt across 1-10 models in parallel (one shared engine):
1. amicus_fanout with models + prompt -> {waveId, taskIds[]}
2. **Preferred:** call amicus_wait with the waveId (re-call while timedOut: true). **Fallback:** sleep 25, then amicus_status with the waveId (repeat until done)
3. amicus_read the waveId -> aggregated JSON wave document (per-leg summaries inside)
Each leg is an ordinary session: read/resume/continue it by taskId.

## Agent Selection
| Agent | Reads | Writes | Bash | Use When |
|-------|-------|--------|------|----------|
| Chat (interactive default*) | auto | asks | asks | Questions, analysis |
| Plan | auto | denied | auto | Analysis without edits |
| Build | auto | auto | auto | Implementation tasks |

* Headless (\`noUi\`) runs auto-convert Chat to Build — Chat would otherwise stall waiting on write/bash approval with no UI to approve it.

## Writing Good Briefings
Include: Objective, Background, Files of interest, Success criteria, Constraints.

## Available Model Aliases
| Alias | Model |
|-------|-------|
${aliasRows}

Or use a full model ID. Bare \`provider/model\` (e.g. anthropic/claude-opus-4-8) is the canonical,
policy-routed form — it routes direct-first (your direct provider key if configured, else
OpenRouter). \`openrouter/provider/model\` is an explicit override that forces OpenRouter. The
\`gateway\` param (or \`routing.prefer\` in config.json) controls this per call or globally.
Run amicus_setup to configure defaults and add custom aliases.

## Session Matching
Cowork: pass coworkProcess (extract from CWD: /sessions/<name>/).
Claude Code CLI: pass parentSession with your session UUID.

## Context Control (includeContext)

By default, Amicus includes your parent conversation history as context. Set \`includeContext: false\` to skip this and save tokens when the briefing is self-contained.

### MUST Include Context (Red Flags)
- Task references prior conversation ("the code we discussed", "that bug", "the approach you suggested")
- Fact checking or second opinions on recent work
- Code review of changes made in this session
- "Does this look right?" or validation requests
- Continuing a debugging thread
- Any task where the session needs to understand what happened before

### Safe to Skip Context
- Greenfield tasks with explicit file paths and instructions
- General knowledge or research questions
- Tasks fully scoped in the briefing (files, criteria, constraints all specified)
- Independent analysis unrelated to current conversation

### Self-Contained Briefing Template
When setting \`includeContext: false\`, write a richer briefing:

\`\`\`
**Objective:** [Specific goal]
**Files to read:** [Exact paths]
**Relevant code:** [Paste key snippets if needed]
**Success criteria:** [How to know when done]
**Constraints:** [Scope limits, things to avoid]
\`\`\`

The session has NO other context. Everything it needs must be in the briefing.

## Existing Sessions
Call amicus_list before spawning. Use amicus_resume to reopen or amicus_continue to build on previous findings.
`;
}

module.exports = {
  getTools,
  getGuideText,
  safeTaskId,
  safeModel,
};
