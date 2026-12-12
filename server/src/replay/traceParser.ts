import { createHash } from 'node:crypto';
import { OUTCOMES, PRIORITIES, VALID_GPUS, type GpuCount, type Outcome, type Priority } from '../domain/types.js';

export interface TraceRow {
  line: number;
  submittedAt: number;
  team: string;
  gpus: GpuCount;
  estimatedMinutes: number;
  actualMinutes: number;
  priority: Priority;
  outcome: Outcome;
  idempotencyKey: string;
}

export interface TraceIssue {
  line: number;
  reason: string;
  raw: string;
}

export interface ParsedTrace {
  rows: TraceRow[];
  invalid: TraceIssue[];
  duplicates: { line: number; duplicateOfLine: number; raw: string }[];
  /** Rows whose timestamp carried a non-UTC offset (+01:00, -07:00) and were converted. */
  offsetTimestamps: number;
  /** Rows that appeared earlier in the file than a row submitted before them. */
  outOfOrderRows: number;
}

const EXPECTED_HEADER = 'submitted_at,team,gpus,estimated_minutes,actual_minutes,priority,outcome';
// Strict ISO-8601 with an explicit zone; anything else is rejected rather than guessed.
const ISO_WITH_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

/**
 * Parse the trace and clean it:
 *  - timestamps with offsets are normalised to UTC; rows are sorted by UTC time
 *    (stable, so file order breaks ties);
 *  - exact duplicates (same fields after UTC normalisation) get the same deterministic
 *    idempotency key and are skipped, as a client retry would be;
 *  - invalid rows (bad GPU count such as 3 or 16, bad numbers, unknown enum values)
 *    are rejected with a reason instead of aborting the replay.
 */
export function parseTrace(csv: string): ParsedTrace {
  const lines = csv.split(/\r?\n/);
  const header = lines[0]?.trim();
  if (header !== EXPECTED_HEADER) throw new Error(`Unexpected trace header: "${header}"`);

  const result: ParsedTrace = { rows: [], invalid: [], duplicates: [], offsetTimestamps: 0, outOfOrderRows: 0 };
  const seen = new Map<string, number>();
  let latest = Number.NEGATIVE_INFINITY;

  for (let i = 1; i < lines.length; i++) {
    const raw = lines[i].trim();
    if (raw === '') continue;
    const line = i + 1;
    const parsed = parseRow(raw, line);
    if ('reason' in parsed) {
      result.invalid.push(parsed);
      continue;
    }
    if (!parsed.utcWasExplicit) result.offsetTimestamps++;
    const row = parsed.row;
    const prior = seen.get(row.idempotencyKey);
    if (prior !== undefined) {
      result.duplicates.push({ line, duplicateOfLine: prior, raw });
      continue;
    }
    seen.set(row.idempotencyKey, line);
    if (row.submittedAt < latest) result.outOfOrderRows++;
    latest = Math.max(latest, row.submittedAt);
    result.rows.push(row);
  }

  result.rows.sort((a, b) => a.submittedAt - b.submittedAt || a.line - b.line);
  return result;
}

function parseRow(raw: string, line: number): { row: TraceRow; utcWasExplicit: boolean } | TraceIssue {
  const fail = (reason: string): TraceIssue => ({ line, reason, raw });
  const cols = raw.split(',').map((c) => c.trim());
  if (cols.length !== 7) return fail(`expected 7 columns, got ${cols.length}`);
  const [ts, team, gpusS, estS, actS, priority, outcome] = cols;

  if (!ISO_WITH_ZONE.test(ts)) return fail(`timestamp "${ts}" is not ISO-8601 with a zone`);
  const submittedAt = Date.parse(ts);
  if (Number.isNaN(submittedAt)) return fail(`unparseable timestamp "${ts}"`);
  if (!team) return fail('missing team');

  const gpus = Number(gpusS);
  if (!VALID_GPUS.includes(gpus as GpuCount)) return fail(`gpus=${gpusS} is not one of ${VALID_GPUS.join(', ')}`);
  const est = Number(estS);
  if (!Number.isFinite(est) || est <= 0) return fail(`estimated_minutes=${estS} must be > 0`);
  const act = Number(actS);
  if (!Number.isFinite(act) || act < 0) return fail(`actual_minutes=${actS} must be >= 0`);
  if (!PRIORITIES.includes(priority as Priority)) return fail(`unknown priority "${priority}"`);
  if (!OUTCOMES.includes(outcome as Outcome)) return fail(`unknown outcome "${outcome}"`);

  const utc = new Date(submittedAt).toISOString();
  const key = createHash('sha256')
    .update([utc, team, gpus, est, act, priority, outcome].join('|'))
    .digest('hex')
    .slice(0, 24);

  return {
    utcWasExplicit: ts.endsWith('Z'),
    row: {
      line,
      submittedAt,
      team,
      gpus: gpus as GpuCount,
      estimatedMinutes: est,
      actualMinutes: act,
      priority: priority as Priority,
      outcome: outcome as Outcome,
      idempotencyKey: `trace-${key}`,
    },
  };
}
