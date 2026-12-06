// tests/council/fixtures/unchecked-input.js
'use strict';
// #307 B3: a three-finding tally input shared by the Unchecked reader tests.
//   C1  Confirmed: two peers agree, no mark.
//   U1  Unchecked by VOTE: two peers vote `unverifiable` (basis.u = 2), no mark.
//   U2  Unchecked by MARK: two peers agree, but the raiser marked it unchecked.
const MARK = 'the caller in <b>x.js</b> was not shown';

function uncheckedInput() {
  return {
    meta: { runId: 'r-unchecked', date: '2026-12-06', runType: 'headless', models: ['gemini', 'gpt', 'qwen'], chair: 'deepseek', claudeInCouncil: false },
    findings: [
      { id: 'C1', raiser: 'gemini', severity: 'major', claim: 'checked claim' },
      { id: 'U1', raiser: 'gemini', severity: 'minor', claim: 'claim about a file not shown' },
      { id: 'U2', raiser: 'gemini', severity: 'nit', claim: 'marked claim', unchecked: MARK },
    ],
    adjudications: [
      { findingId: 'C1', judge: 'gpt', verdict: 'agree' }, { findingId: 'C1', judge: 'qwen', verdict: 'agree' },
      { findingId: 'U1', judge: 'gpt', verdict: 'unverifiable' }, { findingId: 'U1', judge: 'qwen', verdict: 'unverifiable' },
      { findingId: 'U2', judge: 'gpt', verdict: 'agree' }, { findingId: 'U2', judge: 'qwen', verdict: 'agree' },
    ],
    rankings: [{ judge: 'gpt', order: ['gemini', 'qwen'] }, { judge: 'qwen', order: ['gemini', 'gpt'] }],
    runStats: [{ model: 'gemini', role: 'seat', status: 'complete', durationMs: 100, usage: null }],
  };
}

module.exports = { uncheckedInput, MARK };
