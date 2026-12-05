'use strict';
/**
 * The foreground summary echo (sidecar/session-utils.js :: outputSummary, shared by start, continue and resume
 * without --json) prints model text through the same terminal pass `amicus read` uses
 * (council/run-text.js :: runTextBlock): control, escape and bidi characters are removed, line breaks are
 * kept, and ordinary text prints unchanged. Characters are built from code points.
 */
const { outputSummary } = require('../src/sidecar/session-utils');
const { fenceSidecarOutput } = require('../src/utils/untrusted-fence');

const ESC = String.fromCharCode(27);
const BEL = String.fromCharCode(7);
const RLO = String.fromCharCode(0x202e);
const C1_CSI = String.fromCharCode(0x9b);

function printed(summary) {
  const out = jest.spyOn(console, 'log').mockImplementation(() => {});
  const err = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
  try {
    outputSummary(summary, { completed: true });
    return out.mock.calls.map((c) => c.join(' ')).join('\n');
  } finally { out.mockRestore(); err.mockRestore(); }
}

describe('the foreground summary echo goes through the terminal pass', () => {
  test('escape sequences, bell, C1 and bidi controls are removed; the prose and its line breaks stay', () => {
    const text = printed(`line one ${ESC}]52;c;QUJD${BEL}\nline two ${ESC}[2J${RLO}cba ${C1_CSI}31m`);
    for (const ch of [ESC, BEL, RLO, C1_CSI]) { expect(text).not.toContain(ch); }
    expect(text).toContain('line one');
    expect(text).toMatch(/line one[^\n]*\nline two/);
  });

  test('positive control: ordinary multi-line text prints exactly as the fence gives it', () => {
    const summary = 'An answer.\n\n- one\n- two\n';
    expect(printed(summary)).toBe(fenceSidecarOutput(summary));
  });
});

describe('the fan-out human report goes through the same pass', () => {
  const wave = (summary) => ({
    waveId: 'w1', status: 'complete', counts: { complete: 1, total: 1 }, durationMs: 1000,
    legs: [{ taskId: 'l1', model: 'm', status: 'complete', summary }],
  });
  const terminal = () => require('../src/sidecar/fanout-output').formatWaveTerminal;

  test('a leg summary loses its escape and bidi characters and keeps its line breaks', () => {
    const text = terminal()(wave(`first ${ESC}]52;c;QUJD${BEL}\nsecond ${RLO}x`));
    for (const ch of [ESC, BEL, RLO]) { expect(text).not.toContain(ch); }
    expect(text).toMatch(/first[^\n]*\nsecond/);
  });

  test('positive control: an ordinary report is unchanged', () => {
    const w = wave('plain\ntext');
    expect(terminal()(w)).toBe(require('../src/sidecar/fanout-output').formatWaveHuman(w));
  });

  test.each(['src/sidecar/fanout.js', 'src/sidecar/fanout-retry.js'])('%s prints the report only through formatWaveTerminal', (file) => {
    const text = require('fs').readFileSync(require('path').join(__dirname, '..', file), 'utf8');
    expect(text).toContain('formatWaveTerminal(');
    expect(text).not.toMatch(/formatWaveHuman\(/);
  });
});

describe('the council run human output prints its folder through the same pass', () => {
  const render = (outDir) => require('../src/cli-council-run-render').renderRunHuman({
    runId: 'r1', status: 'complete', exitCode: 0, bench: ['a'], chair: 'c', options: { outDir },
  });
  test('control, escape, C1 and bidi characters in the folder are removed', () => {
    const text = render(`/tmp/run${ESC}]0;title${BEL}${C1_CSI}${RLO}x`);
    for (const ch of [ESC, BEL, RLO, C1_CSI]) { expect(text).not.toContain(ch); }
    expect(text).toMatch(/ {2}dir: {3}\/tmp\/run/);
  });
  test('positive control: an ordinary folder prints as it is', () => {
    expect(render('/tmp/council-r1')).toContain('  dir:   /tmp/council-r1\n');
  });
});
