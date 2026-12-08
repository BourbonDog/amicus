// tests/council/tree-withheld.test.js
'use strict';

/** #307 step 3a: the rule for what a tree snapshot leaves out (src/council/tree-withheld.js). */
const { withheldReason } = require('../../src/council/tree-withheld');

describe('withheldReason', () => {
  test.each([
    ['.env', 'secret'],
    ['.ENV', 'secret'],
    ['prod.env', 'secret'],
    ['a/b/.env.local', 'secret'],
    ['.envrc', 'secret'],
    ['x.envrc', 'secret'],
    ['opencode.json', 'engine-config'],
    ['pkg/opencode.jsonc', 'engine-config'],
    ['.opencode/agent/a.md', 'engine-config'],
    ['sub/.OpenCode/x', 'engine-config'],
    ['AGENTS.md', 'instructions'],
    ['docs/Agents.MD', 'instructions'],
    ['CLAUDE.md', 'instructions'],
    ['x/CONTEXT.md', 'instructions'],
    ['.git/config', 'git'],
    ['sub/.git/HEAD', 'git'],
  ])('%s is withheld as %s', (rel, why) => {
    expect(withheldReason(rel)).toBe(why);
  });

  test.each([
    ['.claude/amicus_sessions/s.json', 'amicus-records'],
    ['a/.Claude/Amicus_Sessions/x', 'amicus-records'],
  ])('%s is withheld as %s (amicus own records)', (rel, why) => {
    expect(withheldReason(rel)).toBe(why);
  });

  test('a record folder or file handed in by the caller is withheld, and only those', () => {
    const ctx = { recordDirs: new Set(['out/q3']), recordFiles: new Set(['verdict.json']) };
    expect(withheldReason('out/q3/anything.md', ctx)).toBe('amicus-records');
    expect(withheldReason('verdict.json', ctx)).toBe('amicus-records');
    expect(withheldReason('out/q3-b/x.md', ctx)).toBeNull();
    expect(withheldReason('sub/verdict.json', ctx)).toBeNull();
    expect(withheldReason('out/q3/anything.md')).toBeNull();
  });

  // Council round 2 C2: the run-folder NAME alone withholds nothing; tree-records.js decides by content (its own tests).
  test.each(['council-0123abcd/run.json', 'x/COUNCIL-0123ABCD/verdict.json', 'council-deadbeef/notes.txt'])('%s is not withheld by its folder name alone', (rel) => {
    expect(withheldReason(rel)).toBeNull();
  });

  test.each(['council-notes/x.txt', 'council-0123abc/x', 'council-0123abcde/x', 'council-0123abcg/x', 'my-council/x', 'council-0123abcd'])('%s is kept (not the generated run-folder name)', (rel) => {
    expect(withheldReason(rel)).toBeNull();
  });

  test.each([
    '.npmrc', 'sub/.NPMRC', '.netrc', '_netrc', '.pypirc', '.git-credentials', '.dockercfg', 'id_rsa', 'a/ID_RSA', 'id_dsa', 'id_ecdsa', 'id_ed25519', 'id_ecdsa_sk', 'deep/ID_ED25519_SK',
    'cert.pem', 'KEY.PEM', 'server.key', 'a/b/store.p12', 'x.pfx', 'x.jks', 'x.keystore',
    '.aws/credentials', 'home/.AWS/Credentials', '.docker/config.json', '.ssh/config', '.ssh/known_hosts', 'a/.ssh/anything/deep', '.gnupg/pubring.kbx',
  ])('%s is withheld as a secret (credential files)', (rel) => {
    expect(withheldReason(rel)).toBe('secret');
  });

  // Council round 1 (A1), ruling 2026-12-07: the widened credential list, compared case-insensitively at any depth.
  test.each([
    '.gitcookies', 'a/.GitCookies', '.kube/config', 'home/.KUBE/Config', '.claude/settings.local.json', 'x/.Claude/Settings.Local.JSON',
    '.htpasswd', 'web/.HTPASSWD', '.terraformrc', 'terraform.tfvars', 'infra/Terraform.TFVARS', 'prod.auto.tfvars', 'X.AUTO.TFVARS',
    'terraform.tfstate', 'infra/state.TFSTATE', 'terraform.tfstate.backup', 'a/B.TFSTATE.BACKUP',
    '.config/gcloud/credentials.db', 'home/.Config/GCloud/legacy_credentials/me/adc.json', '.config/gcloud/configurations/config_default',
    'secrets.yml', 'secrets.yaml', 'deploy/Secrets.YAML', 'secrets.json', 'credentials.json', 'gcp/CREDENTIALS.JSON',
  ])('%s is withheld as a secret (widened credential list)', (rel) => {
    expect(withheldReason(rel)).toBe('secret');
  });

  test.each([
    'gradle.properties', 'android/GRADLE.PROPERTIES', 'secrets.md', 'credentials.js', 'secrets.yml.example', 'my-secrets.json',
    '.kube/other', 'kube/config', '.claude/settings.json', 'claude/settings.local.json', '.config/other/x', 'gcloud/x', 'config/gcloud/x',
    'terraform.tf', 'variables.tfvars.md', 'tfstate.md',
  ])('%s is kept (not on the widened list)', (rel) => { expect(withheldReason(rel)).toBeNull(); });

  // Council round 2 A3: every *.tfvars and *.tfvars.json, and Yarn's .yarnrc / .yarnrc.yml (registry tokens).
  test.each([
    'prod.tfvars', 'envs/Staging.TFVARS', 'x.tfvars.json', 'infra/Prod.TFVARS.JSON', '.yarnrc', 'pkg/.YARNRC', '.yarnrc.yml', 'a/b/.Yarnrc.YML',
  ])('%s is withheld as a secret (council round 2)', (rel) => { expect(withheldReason(rel)).toBe('secret'); });

  test.each(['tfvars', 'tfvars.md', 'x.tfvars.example', 'yarnrc', '.yarnrc.yml.example', 'yarn.lock', '.yarn/releases/yarn.cjs', 'gradle.properties'])(
    '%s is kept (council round 2 keep-case)', (rel) => { expect(withheldReason(rel)).toBeNull(); });

  test.each(['id_rsa.pub','id_ed25519.pub', 'id_ed25519_sk.pub', 'monkey.js', 'keys.md', 'README.pem.md', 'key.js', 'credentials', 'aws/credentials', 'config.json', '.docker/other.json', 'npmrc', 'ssh/config'])(
    '%s is kept (not a credential file)', (rel) => { expect(withheldReason(rel)).toBeNull(); });

  test.each([
    'env.js', 'environment.md', '.envoy/x', 'opencode.json.md', 'AGENTS.md.bak',
    'src/agents.md.js', '.gitignore', '.github/workflows/ci.yml',
  ])('%s is kept', (rel) => {
    expect(withheldReason(rel)).toBeNull();
  });
});
