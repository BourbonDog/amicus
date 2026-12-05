// tests/skills-no-trust-route.test.js
'use strict';

/**
 * Agents read every file under skills/. Whether to trust a project's own engine configuration is
 * the decision of the person running amicus, so no skill file names the CLI flag, the environment
 * variable or the config key that trust it (src/utils/project-config-trust.js names them).
 */
const fs = require('fs');
const path = require('path');

const SKILLS = path.join(__dirname, '..', 'skills');
const NAMES = ['trust-project-config', 'AMICUS_TRUST_PROJECT_CONFIG', 'trustProjectConfig'];

function filesUnder(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { return filesUnder(p); }
    return e.isFile() ? [p] : [];
  });
}

test('skills/ holds files to scan', () => {
  expect(filesUnder(SKILLS).length).toBeGreaterThan(0);
});

test('no file under skills/ names a way to trust project-level engine configuration', () => {
  const hits = [];
  for (const file of filesUnder(SKILLS)) {
    const text = fs.readFileSync(file, 'utf8');
    for (const name of NAMES) {
      if (text.includes(name)) { hits.push(`${path.relative(SKILLS, file)}: ${name}`); }
    }
  }
  expect(hits).toEqual([]);
});
