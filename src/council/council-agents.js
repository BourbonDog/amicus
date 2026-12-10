// src/council/council-agents.js
'use strict';

/**
 * @module council/council-agents
 * The engine agents a council run registers (spec 2026-09-11 §4; #307 step 4, Task 1).
 *
 * Every council leg runs as one of three agents: `council-support` (no tools), `council-seat`
 * (the run's allowlist) and, only when a run wants judges that read a copy of the repository,
 * `council-judge` (its own, narrower allowlist). Seat and judge are built by ONE helper so the
 * `.env` read denials and the sealed `external_directory` cannot differ between them.
 * This module is pure: it builds config objects; nothing here talks to the engine.
 */

const { sealedExternalDirectory } = require('./tool-output-glob');

const SEAT_READ_DENY_PATTERNS = Object.freeze(['*.env', '*.env.*', '*.envrc']); // measured 2026-09-12: patterns a granted `read` must never cover

/**
 * One tool-bearing agent: the `tools` map, the permission block, the `.env` denials.
 * @param {{tools: string[], env: object, description: string}} args @returns {object}
 */
function toolAgent({ tools, env, description }) {
  const allow = Object.fromEntries(tools.map((id) => [id, true]));
  return {
    description,
    mode: 'primary',
    tools: { '*': false, ...allow },
    permission: {
      edit: 'deny',
      bash: tools.includes('bash') ? 'allow' : 'deny',
      webfetch: tools.includes('webfetch') ? 'allow' : 'deny',
      // Always denied, webfetch-only seats too (2026-09-12); #307 5c: '*' then the engine's tool-output glob, by name.
      external_directory: sealedExternalDirectory(env),
      // The '*': 'allow' entry is load-bearing, not decorative (measured 2026-09-12):
      // a nested `read` object REPLACES, rather than refines, the tools-map's
      // read=allow under the engine's findLast evaluation. Dropping it is a named
      // mutant: ENVALLOWDROP — every ordinary read would then fall through to the
      // wildcard *=deny; reddens 'a read seat gets a nested .env-denying read
      // permission' in seat-tools.test.js.
      ...(tools.includes('read') ? { read: { '*': 'allow', ...Object.fromEntries(SEAT_READ_DENY_PATTERNS.map((p) => [p, 'deny'])) } } : {}),
    },
  };
}

/**
 * The agents the run's server registers (spec §4). `'*': false` is the
 * engine's wildcard (measured 2026-09-12: renders a `*=deny` rule, and each
 * `true` renders `<id>=allow` after it). The `webfetch` permission key below
 * follows the `tools` map by construction, not by separate measurement — the
 * 2026-09-12 pass measured `edit`/`bash`/`external_directory`, not `webfetch`;
 * Task 7's engine probe is what asserts the map and the permission stay in
 * agreement on the pinned engine.
 *
 * `.env` files (review r1 P2-R9, superseding the brief's "read[*.env]=ask → B53
 * stall" sentence): the engine evaluates permission with `findLast` over the
 * merged rule list (opencode v1.18.15, packages/opencode/src/permission/index.ts),
 * and its own `read[*.env]=ask` default rule renders BEFORE the seat's tools-map
 * `read=allow` — so a bare `tools.includes('read')` would let a seat granted
 * `read` read `.env` outright, not stall; that is a secrets exposure, not a
 * documented limitation. Measured fix: a nested `permission.read` object renders
 * AFTER the tools map and wins under `findLast`. `read: { '*': 'allow', '*.env':
 * 'deny', '*.env.*': 'deny' }` is measured to deny `.env`/`.env.*` and allow
 * everything else; the `'*': 'allow'` entry is REQUIRED — measured without it,
 * the object REPLACES rather than refines the tools-derived allow and ordinary
 * reads fall through to `*=deny`. `grep` and `bash` have no such fence: opting
 * either in trusts the seat with the tree's contents, `.env` included. Never
 * emits `chat`. `env` (#307 5c): the env the engine is spawned with (tool-output-glob.js).
 * `judgeTools` (#307 step 4): a non-empty array adds `council-judge`, built from
 * `judgeTools` by the same helper as the seat; absent or empty adds nothing, so a
 * run that does not want judge reading registers exactly the two agents it always did.
 * @param {{tools: string[], judgeTools?: string[]|null, env?: object}} args
 * @returns {{'council-seat': object, 'council-support': object, 'council-judge'?: object}}
 */
function buildCouncilAgents({ tools = [], judgeTools = null, env = process.env } = {}) {
  const agents = {
    'council-support': {
      description: 'Council support role (repair, judge, debate, chair): no tools — the material is in the briefing.',
      mode: 'primary',
      tools: { '*': false },
      permission: { edit: 'deny', bash: 'deny', webfetch: 'deny', external_directory: sealedExternalDirectory(env) },
    },
    'council-seat': toolAgent({ tools, env, description: `Council stage-1 seat: tools ${tools.length ? tools.join(', ') : 'none'}.` }),
  };
  if (Array.isArray(judgeTools) && judgeTools.length) {
    // Named mutant "JUDGEWEBFETCH": build this entry from `tools` (the seat's) instead of `judgeTools`;
    // reddens tests/council/council-agents.test.js "the judge gets exactly the judge tools, not the seat tools".
    agents['council-judge'] = toolAgent({
      tools: judgeTools, env,
      description: `Council stage-2 judge and debate leg: reads a copy of the repository with ${judgeTools.join(', ')}; nothing else.`,
    });
  }
  return agents;
}

module.exports = { buildCouncilAgents, SEAT_READ_DENY_PATTERNS };
