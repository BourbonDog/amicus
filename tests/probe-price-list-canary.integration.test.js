'use strict';

/**
 * Council Review CI: the step "Warm the engine's price list" (.github/workflows/council-review.yml) writes the
 * file the engine prices from, and this is the standing check that it still does.
 *
 * Why it needs one: the file's place and name are the ENGINE's (opencode-ai 1.18.15, core/models-dev.ts:
 * `<XDG_CACHE_HOME or ~/.cache>/opencode/models.json` for the default source), not amicus's. An engine bump that
 * moves or renames it would leave the step writing a file nothing reads, and the council would go back to
 * recording cost `unknown` for every model the engine's bundled list lacks (run 49624922616: 8 of 9 legs, exit 2),
 * with nothing in the step's own output to say so.
 *
 * scripts/probe-price-list.js harvests the step's program from the workflow, runs it against a synthetic list, and
 * starts the REAL engine (fetch disabled, so nothing is downloaded): a control with no file (P0: the canary row is
 * unknown, cost 0), then the file under the home folder (P1, the runner's case) and under XDG_CACHE_HOME (P2), each
 * of which must price the row and carry its sentinel output ceiling (51234) to the wire. Keyless and $0: the probe
 * re-sandboxes itself and the provider is a local capture server. Three engine starts. The probe bounds its own run
 * at 200 s and prints "price list: FAIL (deadline: …)" when it runs out (scripts/probe-price-list.js ::
 * RUN_DEADLINE_MS), so the 240 s spawn timeout below always leaves a line to read (council release round 4.23.0, B3
 * and C2).
 *
 * Named mutant (measured 2026-12-15, Windows, opencode-ai 1.18.15): MOVEDFILE — in the step's program, write
 * `models-moved.json` instead of `models.json` → P1 and P2 read "NOT priced from the file" (cost 0, max_tokens 64000,
 * limit.output 0), the summary "0 of 2", and the probe exits 1.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const PROBE = path.join(__dirname, '..', 'scripts', 'probe-price-list.js');

test("the engine prices a model from the file the workflow's price-list step writes (probe-price-list.js P0-P2)", () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amicus-price-list-canary-'));
  try {
    const r = spawnSync(process.execPath, [PROBE, '--out', path.join(outDir, 'price-list.json')], {
      cwd: path.join(__dirname, '..'),
      encoding: 'utf8',
      timeout: 240000,
      env: process.env, // the probe re-sandboxes itself (OUTER/INNER) regardless
    });
    const out = `${r.stdout || ''}\n${r.stderr || ''}`;
    const deadline = out.split(/\r?\n/).find((l) => l.startsWith('price list: FAIL ('));
    if (deadline) { throw new Error(`${deadline}\nstatus: ${r.status}\n${out}`); }
    const line = (id) => {
      const hit = out.split(/\r?\n/).find((l) => l.startsWith(`${id} — `));
      if (!hit) { throw new Error(`probe-price-list.js printed no line for ${id}.\nstatus: ${r.status}\n${out}`); }
      return hit;
    };
    // The control first: without it a "priced" reading could come from a bundled row.
    expect(line('P0')).toContain('cost 0, max_tokens 64000, limit.output 0');
    expect(line('P0')).toContain('unknown row, as expected');
    for (const id of ['P1', 'P2']) {
      expect(line(id)).toContain('max_tokens 51234, limit.output 51234, cost.input 3');
      expect(line(id)).toContain('priced from the file');
    }
    // The step said what it wrote, and warned about nothing.
    expect(out).toMatch(/ {2}step: price list: \d+ bytes, 1 providers, written to /);
    expect(out).toContain('  step:   openrouter/probe/price-list-canary -> openrouter/probe/price-list-canary: $3 in / $15 out per million tokens');
    expect(out).not.toContain('step: ::warning::');
    expect(out).toContain('price list: 2 of 2 cases priced from the step\'s file');
    expect(r.status).toBe(0);
  } finally {
    try { fs.rmSync(outDir, { recursive: true, force: true }); } catch { /* temp dir */ }
  }
}, 300000);
