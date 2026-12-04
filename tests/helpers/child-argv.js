// tests/helpers/child-argv.js
'use strict';

/**
 * The MCP server hands every amicus child each value as ONE `--flag=value` token
 * (src/mcp-child-argv.js :: buildChildArgv). Tests written before that read a flag's value as the
 * NEXT element; splitChildArgv splits each `--flag=value` token back into `--flag`, `value` (at the
 * first `=`), so those assertions keep reading the same pairs. Every other element is kept as it is.
 * The invariant itself is judged on the raw argv (tests/mcp-child-argv-invariant.test.js).
 * @param {string[]} argv
 * @returns {string[]}
 */
function splitChildArgv(argv) {
  const out = [];
  for (const t of argv || []) {
    const eq = typeof t === 'string' && t.startsWith('--') ? t.indexOf('=') : -1;
    if (eq > 2) { out.push(t.slice(0, eq), t.slice(eq + 1)); } else { out.push(t); }
  }
  return out;
}

module.exports = { splitChildArgv };
