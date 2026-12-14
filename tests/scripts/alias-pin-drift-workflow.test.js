// tests/scripts/alias-pin-drift-workflow.test.js
'use strict';
/**
 * r2 A3: the weekly CI alias pin audit (.github/workflows/alias-pin-drift.yml) opens an issue whenever the audit exits
 * 1, which is drift, a missing (delisted) pin or an unused hold. The issue's title and its first sentence said the pins
 * were behind the catalog and should be bumped, which is false for a run whose only failure is an unused hold or a
 * missing pin. The title and the lead must hold for all three, and the body must say what to do for each kind of line
 * scripts/check-ci-alias-pins.js :: formatReport prints.
 */
const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');

const file = path.join(__dirname, '..', '..', '.github', 'workflows', 'alias-pin-drift.yml');
const wf = yaml.load(fs.readFileSync(file, 'utf8'));
const steps = wf.jobs.check.steps;
const issueStep = steps.find((s) => s.if === "steps.audit.outputs.code == '1'");

// The issue body's text: every single-quoted echo line of the step, in order (the body is built from plain echo lines).
const echoed = (run) => [...run.matchAll(/^\s*echo '([^']*)'\s*$/gm)].map((m) => m[1]);

describe('alias-pin-drift.yml: the audit issue is true for every outcome (r2 A3)', () => {
  test('the step that opens the issue is found', () => {
    expect(issueStep).toBeDefined();
    expect(typeof issueStep.run).toBe('string');
  });

  test('the title asserts no drift', () => {
    const title = issueStep.env.TITLE;
    expect(title).toBe('CI alias pin audit needs attention');
    expect(title).not.toMatch(/behind|stale|newer|bump|drift/i);
  });

  test('the lead says only that the audit failed', () => {
    const lead = echoed(issueStep.run)[0];
    expect(lead).toMatch(/weekly audit of \.github\/amicus-ci-aliases\.json failed/);
    expect(lead).not.toMatch(/behind|stale|newer|bump|drift/i);
  });

  test('the body says what to do for each kind of failing line', () => {
    const body = echoed(issueStep.run).join('\n');
    for (const kind of ['DRIFTED', 'MISSING', 'UNUSED HOLD']) { expect(body).toContain(kind); }
  });

  test('each kind it names is a line the audit prints', () => {
    const script = fs.readFileSync(path.join(__dirname, '..', '..', 'scripts', 'check-ci-alias-pins.js'), 'utf8');
    for (const kind of ['MISSING: ', 'DRIFTED: ', 'UNUSED HOLD: ']) { expect(script).toContain('`' + kind); }
  });
});
