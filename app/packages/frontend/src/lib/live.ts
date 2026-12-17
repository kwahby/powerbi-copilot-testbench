import type { RunnerHeartbeatRecord, RunRequestRecord, TestRunRecord } from '@rayfin-app/shared';

import { dateValue, formatTime } from './format';
import { RUNNER_SCHEDULE_HINT } from './runner';

export type RunnerKind = 'busy' | 'awake' | 'asleep';

export interface RunnerState {
  kind: RunnerKind;
  label: string;
  hint: string;
}

const AWAKE_WINDOW_MS = 2 * 60_000;
const BUSY_WINDOW_MS = 15 * 60_000;

/** What the runner notebook is doing, from its heartbeat row. `now` is passed in to keep renders pure. */
export function runnerState(runner: RunnerHeartbeatRecord | null | undefined, now: number): RunnerState {
  const age = runner ? now - dateValue(runner.lastSeenAt) : Number.POSITIVE_INFINITY;
  if (runner?.state === 'busy' && age < BUSY_WINDOW_MS) {
    return { kind: 'busy', label: 'Runner working', hint: runner.message?.trim() || 'Working on a queued request.' };
  }
  if (runner?.state === 'idle' && age < AWAKE_WINDOW_MS) {
    const until = formatTime(runner.awakeUntil);
    return {
      kind: 'awake',
      label: until ? `Runner awake until ${until}` : 'Runner awake',
      hint: 'New requests start within seconds.',
    };
  }
  return { kind: 'asleep', label: 'Runner asleep', hint: RUNNER_SCHEDULE_HINT };
}

function payloadCount(request: Pick<RunRequestRecord, 'payloadJson'>): number {
  if (!request.payloadJson) return 0;
  try {
    const payload = JSON.parse(request.payloadJson) as { testCaseIds?: unknown };
    return Array.isArray(payload.testCaseIds) ? payload.testCaseIds.length : 0;
  } catch {
    return 0;
  }
}

/** Friendly name of a runner request. */
export function requestKindLabel(request: Pick<RunRequestRecord, 'kind' | 'payloadJson'>): string {
  switch (request.kind) {
    case 'catalog':
      return 'List workspaces';
    case 'schema':
      return 'Read tables and measures';
    case 'validate': {
      const count = payloadCount(request);
      return count > 1 ? `Check ${count} expected answers` : 'Check expected answer';
    }
    case 'run':
      return 'Run tests';
    case 'purge':
      return 'Delete project data';
    default:
      return 'Request';
  }
}

/** Changes whenever a run or request moves on, so the page knows when to reload everything. */
export function liveSignature(state: {
  runs: Array<Pick<TestRunRecord, 'runId' | 'status' | 'totalCalls'>>;
  requests: Array<Pick<RunRequestRecord, 'id' | 'status'> & { message?: string | null }>;
  project?: { schemaStatus?: string | null } | null;
}): string {
  const runs = state.runs.map((run) => `${run.runId}:${run.status}:${run.totalCalls}`).sort().join(',');
  // The runner writes its progress ("case 3 of 8") to the request message, so it changes as answers arrive.
  const requests = state.requests.map((request) => `${request.id}:${request.status}:${request.message ?? ''}`).sort().join(',');
  return `${state.project?.schemaStatus ?? ''}|${runs}|${requests}`;
}
