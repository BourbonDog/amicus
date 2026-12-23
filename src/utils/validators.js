/**
 * Input Validators
 *
 * Validation helper functions for CLI argument validation.
 * These validators run before sidecar launch to fail fast with clear errors.
 */

const fs = require('fs');
const path = require('path');
const { isValidAgent, isHeadlessSafe, OPENCODE_AGENTS } = require('./agent-mapping');

/**
 * Valid agent modes for --agent option
 * These are OpenCode's native agents.
 * Custom agents defined in ~/.config/opencode/agents/ are also accepted.
 */
const VALID_AGENT_MODES = OPENCODE_AGENTS;

/**
 * Provider to API key mapping
 */
const { PROVIDER_KEY_MAP } = require('./provider-registry');

/** Task ID format: alphanumeric, hyphens, underscores, 1-64 chars, not starting with '-' (as mcp-tools.js :: safeTaskId; tests/task-id-pattern-agree.test.js) */
const TASK_ID_PATTERN = /^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,63}$/;

// Not starting with '-': the MCP tool schemas use this same pattern (mcp-tools.js :: safeTag; pinned equal by tests).
const TAG_PATTERN = /^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,63}$/;
/**
 * v4.7 F8 (D13): tag validation REJECTS (unlike sanitizeCouncilName, which
 * cleans) — a stored tag is a user-chosen search key, so silent truncation
 * or charset-stripping would make `--search`/`--group-by tag` miss it.
 * Non-string guards the valueless `--tag` parse (cli.js turns it into true).
 */
function validateTag(value) {
  if (typeof value !== 'string' || !TAG_PATTERN.test(value)) {
    return { ok: false, error: 'Invalid --tag: 1-64 chars, letters/digits/_/- only' };
  }
  return { ok: true, tag: value };
}

/**
 * Validate a task ID format (safe for use in file paths)
 * @param {string} taskId
 * @returns {{valid: boolean, error?: string}}
 */
function validateTaskId(taskId) {
  if (!taskId) {
    return { valid: false, error: 'Task ID is required' };
  }
  if (!TASK_ID_PATTERN.test(taskId)) {
    return { valid: false, error: 'Invalid task ID format. Must be 1-64 alphanumeric, hyphen, or underscore characters.' };
  }
  return { valid: true };
}

// Session path resolution (incl. #40 cross-project index fallback) lives in its
// own module to keep this file under the size gate; re-exported below.
const { safeSessionDir } = require('./session-path');

/**
 * Validate prompt content is not empty or whitespace-only
 * @param {string} prompt
 * @returns {{valid: boolean, error?: string}}
 */
function validatePromptContent(prompt) {
  if (!prompt || prompt.trim().length === 0) {
    return { valid: false, error: 'Error: --prompt cannot be empty or whitespace-only' };
  }
  return { valid: true };
}

/**
 * Validate cwd directory exists
 * @param {string} cwdPath
 * @returns {{valid: boolean, error?: string}}
 */
function validateCwdPath(cwdPath) {
  // Skip validation if not provided (will use default)
  if (!cwdPath) {
    return { valid: true };
  }

  if (!fs.existsSync(cwdPath)) {
    return { valid: false, error: `Error: --cwd path does not exist: ${cwdPath}` };
  }

  try {
    const stat = fs.statSync(cwdPath);
    if (!stat.isDirectory()) {
      return { valid: false, error: `Error: --cwd path is not a directory: ${cwdPath}` };
    }
  } catch (e) {
    return { valid: false, error: `Error: --cwd path is not accessible: ${cwdPath}` };
  }

  return { valid: true };
}

/**
 * Find a session file in Claude's project directories
 * Claude stores sessions in subdirectories named after the hashed project path
 * @param {string} baseDir - The base ~/.claude/projects directory
 * @param {string} sessionId - The session ID to find
 * @returns {boolean} Whether the session was found
 */
function findSessionInProjectDirs(baseDir, sessionId) {
  if (!fs.existsSync(baseDir)) {
    return false;
  }

  try {
    const entries = fs.readdirSync(baseDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory()) {
        const sessionFile = path.join(baseDir, entry.name, `${sessionId}.jsonl`);
        if (fs.existsSync(sessionFile)) {
          return true;
        }
      }
    }
  } catch (e) {
    // Ignore errors reading directories
  }

  return false;
}

/**
 * Validate explicit session ID exists
 * @param {string} session
 * @param {string} _projectPath - Project path (unused, for future use)
 * @returns {{valid: boolean, error?: string}}
 */
function validateExplicitSession(session, _projectPath) {
  // Skip validation for 'current' or undefined (deferred resolution)
  if (!session || session === 'current') {
    return { valid: true };
  }

  // Check in ~/.claude/projects subdirectories
  const homeDir = process.env.HOME || process.env.USERPROFILE;
  const claudeProjectsDir = path.join(homeDir, '.claude', 'projects');

  // Check if explicit session file exists in any project subdirectory
  const found = findSessionInProjectDirs(claudeProjectsDir, session);
  if (!found) {
    return {
      valid: false,
      error: `Error: --session '${session}' not found. Use 'amicus list' to see available sessions or omit --session for most recent.`
    };
  }

  return { valid: true };
}

/**
 * Validate agent mode (native OpenCode agents or any non-empty custom agent string).
 * @param {string} agent
 * @returns {{valid: boolean, error?: string}}
 */
function validateAgentMode(agent) {
  // Allow undefined/null - will default to Build
  if (!agent) {
    return { valid: true };
  }

  // Use isValidAgent which accepts all non-empty strings
  // This allows custom agents defined in user's OpenCode agent directory
  if (!isValidAgent(agent)) {
    return {
      valid: false,
      error: `Error: --agent cannot be empty. Examples: ${VALID_AGENT_MODES.join(', ')}`
    };
  }

  return { valid: true };
}

/**
 * Validate agent is compatible with headless (--no-ui) mode.
 * 'chat' agent requires user permission for writes/bash and stalls headless.
 *
 * @param {string} agent - Agent name
 * @returns {{valid: boolean, error?: string, warning?: string}}
 */
function validateHeadlessAgent(agent) {
  if (!agent) {
    return { valid: true };
  }

  const safe = isHeadlessSafe(agent);

  if (safe === false) {
    return {
      valid: false,
      error: 'Error: --agent chat requires interactive mode (remove --no-ui or use --agent build)'
    };
  }

  if (safe === null) {
    return {
      valid: true,
      warning: `Warning: Custom agent '${agent}' may not be headless-safe. Ensure it does not require user interaction.`
    };
  }

  return { valid: true };
}

const { validateMcpSpec, validateMcpConfigFile } = require('./mcp-validators');
const { VARIANT_LEVELS, validateThinkingLevel } = require('./thinking-validators');

/**
 * Validate API key is present for the given model's provider.
 * Assumes loadCredentials() has already run (projects .env + auth.json → process.env).
 * @param {string} model - e.g. 'openrouter/google/gemini-2.5-flash'
 * @returns {{valid: boolean, error?: string}}
 */
function validateApiKey(model) {
  if (!model) {
    return { valid: true };
  }

  const provider = model.split('/')[0].toLowerCase();
  const providerInfo = PROVIDER_KEY_MAP[provider];

  if (!providerInfo) {
    return { valid: true };
  }

  if (!process.env[providerInfo.key]) {
    const keyName = providerInfo.key;
    const isWin = process.platform === 'win32';
    const persist = isWin
      ? `  - Persist it for new shells: setx ${keyName} <your-key>\n` +
        `    (or add $env:${keyName} to your PowerShell $PROFILE)\n`
      : `  - Persist it across shells: add 'export ${keyName}=<your-key>' to ~/.zshenv\n` +
        '    (non-interactive shells like Claude Code and CI do not source ~/.zshrc)\n';
    return {
      valid: false,
      code: 'MISSING_KEY',
      error:
        `Error: ${keyName} not found for ${providerInfo.name}.\n\n` +
        'Fix with one of:\n' +
        `  - Store it in Amicus (recommended): amicus key ${provider} <apikey>\n` +
        persist +
        '  - Or add it to ~/.local/share/opencode/auth.json\n',
    };
  }

  return { valid: true };
}

/**
 * Flag values refused before any launch. Numbers: `--timeout 1h` is NaN (passes `<= 0`) and a bare
 * flag is `true` (means 1); a value not typed (pack fill) may be a numeric string.
 * A nameless --exclude-mcp would leave the unwanted server in.
 * @param {object} args - parsed CLI args
 * @returns {string|null} the error message, or null
 */
function flagValueError(args) {
  for (const flag of ['timeout', 'context-turns', 'context-max-tokens', 'opencode-port', 'max-cost']) {
    const value = args[flag];
    const typed = !!(args.__explicit && args.__explicit.has(flag));
    if (value === undefined || (!typed && (flag === 'opencode-port' || flag === 'max-cost'))) { continue; }
    const n = value === true || (typed && typeof value !== 'number') ? NaN : Number(value);
    const port = flag === 'opencode-port'; // 0 lets the system pick one
    const whole = flag !== 'timeout' && flag !== 'max-cost'; // 2.5 turns would send the whole conversation (context-builder.js)
    if ((whole && !Number.isInteger(n)) || !(port ? n >= 0 && n <= 65535 : Number.isFinite(n) && n > 0)) {
      return `Error: --${flag} must be ${port ? 'a whole number from 0 to 65535 (0 picks a free port)' : `a positive ${whole ? 'whole ' : ''}number`}`;
    }
  }
  const nameless = [].concat(args['exclude-mcp'] || []).some((name) => !String(name).trim());
  return nameless ? 'Error: --exclude-mcp requires a server name' : null;
}

module.exports = {
  flagValueError,
  VALID_AGENT_MODES,
  PROVIDER_KEY_MAP,
  VARIANT_LEVELS,
  TASK_ID_PATTERN,
  validateTaskId,
  TAG_PATTERN,
  validateTag,
  safeSessionDir,
  validatePromptContent,
  validateCwdPath,
  validateExplicitSession,
  validateAgentMode,
  validateHeadlessAgent,
  validateMcpSpec,
  validateMcpConfigFile,
  validateApiKey,
  validateThinkingLevel,
  findSessionInProjectDirs,
  // Re-exported from input-validators.js
  validateStartInputs: require('./input-validators').validateStartInputs,
};
