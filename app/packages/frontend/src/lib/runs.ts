import type { RunRequestRecord, RunResultRecord, Target, TestCaseRecord, TestRunRecord } from '@rayfin-app/shared';

import { parseTextList } from './case-file';
import { dateValue, isTrue } from './format';
import { summarizeRun, type CaseSummary, type RunSummary } from './insights';

export interface RunFacts {
  run: TestRunRecord;
  summary: RunSummary;
  /** Number of test cases with results in this run. */
  caseCount: number;
  /** True when every included case ran with all its wordings. */
  isFull: boolean;
}

/** Per-run summaries, newest first. */
export function buildRunFacts(data: {
  cases: TestCaseRecord[];
  runs: TestRunRecord[];
  results: RunResultRecord[];
}): RunFacts[] {
  const included = data.cases.filter((testCase) => isTrue(testCase.reviewed)).length;
  const byRun = new Map<string, RunResultRecord[]>();
  for (const result of data.results) {
    const list = byRun.get(result.runId);
    if (list) list.push(result);
    else byRun.set(result.runId, [result]);
  }
  return [...data.runs]
    .sort((a, b) => dateValue(b.startedAt) - dateValue(a.startedAt))
    .map((run) => {
      const results = byRun.get(run.runId) ?? [];
      const summary = summarizeRun(results, data.cases);
      const caseCount = summary.cases.length;
      const hasVariants = results.some((result) => result.variantIndex > 0);
      return {
        run,
        summary,
        caseCount,
        isFull: included > 0 && caseCount >= included && hasVariants && run.status !== 'partial' && run.status !== 'running',
      };
    });
}

export function latestFullRun(facts: RunFacts[], target: Target): RunFacts | undefined {
  return facts.find((item) => item.isFull && item.run.target === target);
}

/**
 * Latest finished full run per side without loading results (for project cards). A run counts as
 * full when a full-run request produced it, or when it made at least 80% of the calls a full run needs.
 */
export function latestFullRate(
  data: { cases: TestCaseRecord[]; runs: TestRunRecord[]; requests: RunRequestRecord[] },
  target: Target,
): TestRunRecord | undefined {
  const fullRunIds = new Set(
    data.requests
      .filter((request) => request.kind === 'run' && isTrue(request.includeVariants) && requestCaseKeys(request).length === 0)
      .flatMap((request) => parseTextList(request.runIdsJson)),
  );
  const expectedCalls = data.cases
    .filter((testCase) => isTrue(testCase.reviewed))
    .reduce((total, testCase) => total + (1 + parseTextList(testCase.variantsJson).length) * Number(testCase.runs || 1), 0);
  return [...data.runs]
    .filter((run) =>
      run.target === target &&
      run.status !== 'running' &&
      run.status !== 'partial' &&
      run.totalCalls > 0 &&
      (fullRunIds.has(run.runId) || (expectedCalls > 0 && run.totalCalls >= expectedCalls * 0.8)))
    .sort((a, b) => dateValue(b.startedAt) - dateValue(a.startedAt))[0];
}
export function requestCaseKeys(request: Pick<RunRequestRecord, 'caseKeysJson'>): string[] {
  return parseTextList(request.caseKeysJson);
}

export function isActiveRequest(request: Pick<RunRequestRecord, 'status'>): boolean {
  return request.status === 'queued' || request.status === 'running';
}

export function hasPendingRetest(requests: RunRequestRecord[], caseKey: string, target: Target): boolean {
  return requests.some((request) =>
    request.kind === 'run' &&
    isActiveRequest(request) &&
    (request.target === target || request.target === 'both') &&
    requestCaseKeys(request).includes(caseKey));
}

/** Latest full run for a side, or the latest run of any size when there is no full run yet. */
export function latestRun(facts: RunFacts[], target: Target): RunFacts | undefined {
  return latestFullRun(facts, target) ?? facts.find((item) => item.run.target === target && item.run.status !== 'running');
}

export function caseMap(facts: RunFacts | undefined): Map<string, CaseSummary> {
  return new Map((facts?.summary.cases ?? []).map((item) => [item.caseKey, item]));
}

/** The newest run on a side that asked this case, with the case's summary in that run. */
export function latestCaseResult(
  facts: RunFacts[],
  target: Target,
  caseKey: string,
): { facts: RunFacts; item: CaseSummary } | undefined {
  for (const entry of facts) {
    if (entry.run.target !== target) continue;
    const item = entry.summary.cases.find((summary) => summary.caseKey === caseKey);
    if (item) return { facts: entry, item };
  }
  return undefined;
}
export type Change = 'better' | 'worse' | 'same' | 'none';

/** Direction of a pass-rate change; differences under half a point count as unchanged. */
export function changeOf(before: number | null, after: number | null): Change {
  if (before === null || after === null) return 'none';
  if (after - before > 0.005) return 'better';
  if (before - after > 0.005) return 'worse';
  return 'same';
}
