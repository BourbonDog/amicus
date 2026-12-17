/**
 * The config layouts scripts/probe-engine-config.js measures. A file key is `<root>/<path>`; the roots are
 * `xdg` (the global config folder), `legacy` (~/.opencode), `dir` (OPENCODE_CONFIG_DIR), `file` (OPENCODE_CONFIG)
 * and `project` (the working folder). `stops` marks the cases the pinned engine refuses (measured).
 */

'use strict';

const RULES = '[{"action":"edit","resource":"*","effect":"deny"}]';
const top = `{"permissions":${RULES}}`;
const onAgent = (key) => `{"${key}":{"helper":{"permissions":${RULES}}}}`;

const CASES = [
  { id: 'empty', stops: false, files: { 'xdg/opencode.json': '{}' } },
  { id: 'v1-permission', stops: false, files: { 'xdg/opencode.json': '{"permission":{"edit":"deny"}}' } },
  { id: 'top-json', stops: true, files: { 'xdg/opencode.json': top } },
  { id: 'top-jsonc', stops: true, files: { 'xdg/opencode.jsonc': `// note\n{"permissions":${RULES},}` } },
  { id: 'top-config-json', stops: true, files: { 'xdg/config.json': top } },
  { id: 'top-empty-list', stops: true, files: { 'xdg/opencode.json': '{"permissions":[]}' } },
  { id: 'top-object', stops: true, files: { 'xdg/opencode.json': '{"permissions":{}}' } },
  { id: 'top-null', stops: true, files: { 'xdg/opencode.json': '{"permissions":null}' } },
  { id: 'agent', stops: true, files: { 'xdg/opencode.json': onAgent('agent') } },
  { id: 'agents', stops: true, files: { 'xdg/opencode.json': onAgent('agents') } },
  { id: 'mode', stops: true, files: { 'xdg/opencode.json': onAgent('mode') } },
  { id: 'agent-md', stops: false, files: { 'xdg/agent/helper.md': '---\ndescription: h\npermissions:\n  - action: edit\n    resource: "*"\n    effect: deny\n---\nhi\n' } },
  { id: 'agents-md', stops: false, files: { 'xdg/agents/helper.md': '---\ndescription: h\npermissions:\n  - action: edit\n    resource: "*"\n    effect: deny\n---\nhi\n' } },
  { id: 'legacy-home', stops: true, files: { 'legacy/opencode.json': top } },
  { id: 'config-dir', stops: true, files: { 'dir/opencode.json': top }, env: { OPENCODE_CONFIG_DIR: 'dir' } },
  { id: 'config-file', stops: true, files: { 'file/custom.json': top }, env: { OPENCODE_CONFIG: 'file/custom.json' } },
  { id: 'legacy-jsonc', stops: true, files: { 'legacy/opencode.jsonc': top } },
  { id: 'legacy-config-json', stops: false, files: { 'legacy/config.json': top } },
  { id: 'dir-jsonc', stops: true, files: { 'dir/opencode.jsonc': top }, env: { OPENCODE_CONFIG_DIR: 'dir' } },
  { id: 'dir-config-json', stops: false, files: { 'dir/config.json': top }, env: { OPENCODE_CONFIG_DIR: 'dir' } },
  { id: 'project', stops: false, files: { 'project/opencode.json': top } },
];

module.exports = { CASES };
