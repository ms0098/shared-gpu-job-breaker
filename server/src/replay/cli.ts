import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareFromFile } from './compare.js';
import { formatSummary } from './format.js';

/**
 * npm run replay [-- path/to/trace.csv] [--seed N]
 * Replays the trace under every policy, prints a Markdown report and saves it to
 * docs/replay-report.md at the repository root.
 */
const here = dirname(fileURLToPath(import.meta.url));
// src/replay -> repo root is 3 levels up; dist/src/replay (compiled) is 4.
const repoRoot = resolve(here, here.split(sep).includes('dist') ? '../../../..' : '../../..');
const args = process.argv.slice(2);
const seedIdx = args.indexOf('--seed');
const seed = seedIdx >= 0 ? Number(args[seedIdx + 1]) : undefined;
const tracePath =
  args.find((a, i) => !a.startsWith('--') && (seedIdx < 0 || i !== seedIdx + 1)) ?? resolve(repoRoot, '01a_trace.csv');

const started = Date.now();
const summary = compareFromFile(tracePath, undefined, seed);
const markdown = formatSummary(summary);
console.log(markdown);

const outPath = resolve(repoRoot, 'docs/replay-report.md');
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, markdown + '\n');
console.log(`\nReplayed ${tracePath} in ${Date.now() - started} ms. Report saved to ${outPath}`);

const drift = summary.results.filter((r) => r.attribution_drift_units !== 0);
if (drift.length > 0) {
  console.error('Cost attribution drift detected:', drift.map((r) => r.policy).join(', '));
  process.exit(1);
}
