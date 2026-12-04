// scripts/canary-env.js
'use strict';

/**
 * The engine canary's own environment filter (tests/engine-project-config-canary.integration.test.js),
 * applied on top of scripts/run-integration-keyless.js :: buildKeylessEnv. That shared builder
 * strips provider keys only; the canary also drops every variable whose NAME looks like a credential
 * (a token, secret, password, credential, key, auth value, cookie, DSN or database URL, or the SSH
 * agent socket), so none reaches the engine it starts. PATH, home and proxy variables are kept.
 * The shared builder is left alone because other tests pin its output.
 */

const CREDENTIAL_NAME = /(TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|API_KEY|COOKIE|_KEY$|_PASS$|_PAT$|_AUTH$|_DSN$|^DATABASE_URL$|^SSH_AUTH_SOCK$)/i;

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
