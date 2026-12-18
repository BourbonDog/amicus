/**
 * The config layouts scripts/probe-engine-config.js measures. A file key is `<root>/<path>`; the roots are
 * `xdg` (the global config folder), `legacy` (~/.opencode), `dir` (OPENCODE_CONFIG_DIR), `file` (OPENCODE_CONFIG)
 * `project` (the working folder) and `home` (its parent). `trusted` runs the case with the project trusted
 * (AMICUS_TRUST_PROJECT_CONFIG=1); without it amicus tells the engine to ignore project configs.
 * `stops` marks the cases the pinned engine refuses (measured).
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
  { id: 'trusted-project', stops: true, trusted: true, files: { 'project/opencode.json': top } },
  { id: 'trusted-project-jsonc', stops: true, trusted: true, files: { 'project/opencode.jsonc': top } },
  { id: 'trusted-dot-opencode', stops: true, trusted: true, files: { 'project/.opencode/opencode.json': top } },
  { id: 'trusted-parent', stops: true, trusted: true, files: { 'home/opencode.json': top } },
  { id: 'trusted-project-config-json', stops: false, trusted: true, files: { 'project/config.json': top } },
  { id: 'trusted-above-git', stops: false, trusted: true, files: { 'project/.git/HEAD': 'ref: refs/heads/main', 'project/.git/config': '[core]', 'project/.git/objects/.keep': '', 'project/.git/refs/heads/.keep': '', 'home/opencode.json': top } },
  { id: 'trusted-dot-opencode-jsonc', stops: true, trusted: true, files: { 'project/.opencode/opencode.jsonc': top } },
  { id: 'trusted-mid-parent', stops: true, trusted: true, work: 'a/b', files: { 'project/a/opencode.json': top } },
  { id: 'trusted-mid-dot-opencode', stops: true, trusted: true, work: 'a/b', files: { 'project/a/.opencode/opencode.json': top } },
  { id: 'trusted-mid-dot-opencode-jsonc', stops: true, trusted: true, work: 'a/b', files: { 'project/a/.opencode/opencode.jsonc': top } },
  { id: 'bad-json', stops: true, files: { 'xdg/opencode.json': '{"oops"' } },
  { id: 'bad-config-json', stops: true, files: { 'xdg/config.json': '{"oops"' } },
  { id: 'bad-legacy', stops: true, files: { 'legacy/opencode.json': '{"oops"' } },
  { id: 'bad-dir', stops: true, files: { 'dir/opencode.json': '{"oops"' }, env: { OPENCODE_CONFIG_DIR: 'dir' } },
  { id: 'bad-file', stops: true, files: { 'file/custom.json': '{"oops"' }, env: { OPENCODE_CONFIG: 'file/custom.json' } },
  { id: 'bad-project', stops: true, trusted: true, files: { 'project/opencode.json': '{"oops"' } },
  { id: 'bad-project-dot-opencode', stops: true, trusted: true, files: { 'project/.opencode/opencode.json': '{"oops"' } },
  { id: 'empty-file', stops: false, files: { 'xdg/opencode.json': '' } },
  { id: 'blank-file', stops: true, files: { 'xdg/opencode.json': ' \n\t\n' } },
  { id: 'comment-only', stops: true, files: { 'xdg/opencode.jsonc': '// nothing yet\n' } },
  { id: 'bom', stops: false, files: { 'xdg/opencode.json': '\uFEFF{}' } },
  { id: 'env-substitution', stops: false, files: { 'xdg/opencode.json': '{"snapshot": {env:PROBE_UNSET_BOOL}false}' } },
  { id: 'empty-legacy', stops: false, files: { 'legacy/opencode.json': '' } },
];

module.exports = { CASES };
