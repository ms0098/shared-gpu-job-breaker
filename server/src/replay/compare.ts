import { readFileSync } from 'node:fs';
import { parseTrace, type ParsedTrace } from './traceParser.js';
import { REPLAY_POLICIES, type PolicySpec } from './policies.js';
import { runReplay, type PolicyResult } from './replayRunner.js';
import { computeFindings, type KeyFindings } from './findings.js';

export interface ReplaySummary {
  trace: {
    valid_rows: number;
    duplicates_skipped: number;
    invalid_rejected: number;
    offset_timestamps_normalized: number;
    out_of_order_rows: number;
    duplicates: ParsedTrace['duplicates'];
    invalid: ParsedTrace['invalid'];
  };
  results: PolicyResult[];
  findings: KeyFindings;
}

export function compareFromCsv(csv: string, policies: PolicySpec[] = REPLAY_POLICIES, seed?: number): ReplaySummary {
  const trace = parseTrace(csv);
  const results = policies.map((p) => runReplay(trace, p.name, seed === undefined ? p.config : { ...p.config, seed }));
  return {
    trace: {
      valid_rows: trace.rows.length,
      duplicates_skipped: trace.duplicates.length,
      invalid_rejected: trace.invalid.length,
      offset_timestamps_normalized: trace.offsetTimestamps,
      out_of_order_rows: trace.outOfOrderRows,
      duplicates: trace.duplicates,
      invalid: trace.invalid,
    },
    results,
    findings: computeFindings(trace, results),
  };
}

export function compareFromFile(path: string, policies?: PolicySpec[], seed?: number): ReplaySummary {
  return compareFromCsv(readFileSync(path, 'utf8'), policies, seed);
}
