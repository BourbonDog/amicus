// tests/scripts/canary-env.test.js
'use strict';

/**
 * scripts/canary-env.js :: dropCredentialNames: the engine canary's own environment filter, applied
 * on top of buildKeylessEnv (which strips provider keys only). It drops every variable whose NAME
 * looks like a credential. Pure: names only, the input is never changed.
 */
const { dropCredentialNames, CREDENTIAL_NAME } = require('../../scripts/canary-env');

test.each([
  'CLAUDE_CODE_MESSAGING_TOKEN', 'GITHUB_PERSONAL_ACCESS_TOKEN', 'GH_TOKEN', 'NPM_TOKEN',
  'AWS_SECRET_ACCESS_KEY', 'CLIENT_SECRET', 'DB_PASSWORD', 'GOOGLE_APPLICATION_CREDENTIALS',
  'OPENAI_API_KEY', 'api_key', 'SOME_KEY', 'signing_key', 'Session_Token',
  'DB_PASSWD', 'SMTP_PASS', 'GH_PAT', 'NPM_CONFIG__AUTH', 'PROXY_BASIC_AUTH', 'SESSION_COOKIE',
  'SENTRY_DSN', 'DATABASE_URL', 'SSH_AUTH_SOCK', 'cookie_jar',
])('%s is dropped', (name) => {
  expect(CREDENTIAL_NAME.test(name)).toBe(true);
  expect(dropCredentialNames({ [name]: 'x', PATH: '/bin' })).toEqual({ PATH: '/bin' });
});

test.each([
  'PATH', 'Path', 'HOME', 'USERPROFILE', 'SystemRoot', 'TEMP', 'APPDATA', 'XDG_DATA_HOME',
  'NODE_OPTIONS', 'KEYBOARD_LAYOUT', 'MONKEY', 'OPENCODE_DISABLE_PROJECT_CONFIG', 'AMICUS_TRUST_PROJECT_CONFIG',
  'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'ALL_PROXY', 'http_proxy', 'PATHEXT', 'HOMEDRIVE', 'HOMEPATH',
  'XDG_CONFIG_HOME', 'PROXY_BYPASS', 'COMPAT_MODE', 'AUTHOR_NAME',
])('%s is kept', (name) => {
  expect(CREDENTIAL_NAME.test(name)).toBe(false);
  expect(dropCredentialNames({ [name]: 'v' })).toEqual({ [name]: 'v' });
});

test('the input is not changed', () => {
  const env = { GH_TOKEN: 'x', PATH: '/bin' };
  dropCredentialNames(env);
  expect(env).toEqual({ GH_TOKEN: 'x', PATH: '/bin' });
});
