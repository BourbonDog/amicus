// scripts/canary-env.js
'use strict';

/**
 * The engine canary's own environment filter (tests/engine-project-config-canary.integration.test.js),
 * applied on top of scripts/run-integration-keyless.js :: buildKeylessEnv. That shared builder
 * strips provider keys only; the canary also drops every variable whose NAME looks like a credential
 * (a token, secret, password, credential or key), so none reaches the engine it starts. The shared
 * builder is left alone because other tests pin its output.
 */

const CREDENTIAL_NAME = /(TOKEN|SECRET|PASSWORD|CREDENTIAL|API_KEY|_KEY$)/i;

/**
 * @param {object} env
 * @returns {object} a copy without the credential-named variables
 */
function dropCredentialNames(env) {
  const out = {};
  for (const [k, v] of Object.entries(env)) {
    if (!CREDENTIAL_NAME.test(k)) { out[k] = v; }
  }
  return out;
}

module.exports = { CREDENTIAL_NAME, dropCredentialNames };
