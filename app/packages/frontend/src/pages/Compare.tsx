import { useState } from 'react';
import { clsx } from 'clsx';

import { Card, Led, ModelChip, PageHeader, RateBar, ScoreRing, SectionHeading } from '@/components/bench-ui';
import { EmptyState } from '@/components/states';
import type { ProjectData } from '@/lib/bench-data';
import { caseTitle, formatDate, formatPoints, formatRate, humanizeCategory, isTrue, targetLabel, type ModelLabels } from '@/lib/format';
import type { AttemptGroup, CaseSummary } from '@/lib/insights';
import type { Navigate, OpenRun } from '@/lib/routes';
import { buildRunFacts, caseMap, changeOf, latestRun, type RunFacts } from '@/lib/runs';
import { buttonClass, focusRing, variantLabel } from '@/lib/ui';
import type { ProjectRecord } from '@rayfin-app/shared';
import { ChangeBadge, RunSelect } from './shared';

export function ComparePage({ data, onNavigate, onOpenRun }: { data: ProjectData; onNavigate: Navigate; onOpenRun: OpenRun }) {
  const { project } = data;
  const facts = buildRunFacts(data).filter((item) => item.run.status !== 'running' && item.summary.attempted > 0);
  const runs = facts.map((item) => item.run);
  const [leftRunId, setLeftRunId] = useState('');
  const [rightRunId, setRightRunId] = useState('');
  const [onlyDifferences, setOnlyDifferences] = useState(false);
  const defaultLeft = latestRun(facts, 'baseline');
  const defaultRight = latestRun(facts, 'candidate');
  const left = facts.find((item) => item.run.runId === leftRunId) ?? defaultLeft ?? facts[1] ?? facts[0];
  const right = facts.find((item) => item.run.runId === rightRunId) ?? defaultRight ?? facts[0];

  return (
    <div className="space-y-600">
      <PageHeader
        eyebrow="Head to head"
        title="Compare"
        description={`Put two runs side by side. By default: the latest full ${project.baselineLabel} run against the latest full ${project.candidateLabel} run. Bench errors and skipped answers don't count towards the score.`}
      />
      {runs.length < 2 ? (
        <EmptyState
          title="Two finished runs are needed"
          hint={`Run ${targetLabel(project, 'both')} on the Runs page. When both runs finish, they appear here side by side.`}
          action={
            <button type="button" onClick={() => onNavigate('runs')} className={buttonClass('primary')}>
              Go to Runs
            </button>
          }
        />
      ) : (
        <>
          <Card className="grid gap-400 p-500 md:grid-cols-2">
            <RunSelect label="Left run" runs={runs} labels={project} value={left?.run.runId ?? ''} onChange={setLeftRunId} />
            <RunSelect label="Right run" runs={runs} labels={project} value={right?.run.runId ?? ''} onChange={setRightRunId} />
          </Card>
          {left && right ? (
            <CompareBody
              project={project}
              left={left}
              right={right}
              onlyDifferences={onlyDifferences}
              onToggleDifferences={setOnlyDifferences}
              onOpenRun={onOpenRun}
            />
          ) : null}
        </>
      )}
    </div>
  );
}

function CompareSide({ project, facts, align }: { project: ProjectRecord; facts: RunFacts; align: 'left' | 'right' }) {
  const { run, summary } = facts;
  const label = targetLabel(project, run.target);
  return (
    <div className={clsx('flex min-w-0 flex-1 items-center gap-400', align === 'right' && 'md:flex-row-reverse md:text-right')}>
      <ScoreRing rate={summary.rate} label={`${label} score`} size="md" accent={run.target} onDark />
      <div className="min-w-0">
        <ModelChip target={run.target} label={label} onDark />
        <p className="mt-200 line-clamp-2 text-400 leading-400 font-semibold break-words" title={run.note}>
          {run.note || 'Test run'}
        </p>
        <p className="mt-100 truncate text-200 leading-200 text-hero-muted" title={run.modelName}>
          {run.modelName}
        </p>
        <p className="mt-100 text-200 leading-200 text-hero-muted">
          {formatDate(run.startedAt)} · {facts.isFull ? 'Full run' : 'Focused run'}
        </p>
        <p className="mt-100 text-200 leading-200 text-hero-muted">
          {summary.passed} of {summary.attempted} answers correct
        </p>
      </div>
    </div>
  );
}

function CompareBody({
  project,
  left,
  right,
  onlyDifferences,
  onToggleDifferences,
  onOpenRun,
}: {
  project: ProjectRecord;
  left: RunFacts;
  right: RunFacts;
  onlyDifferences: boolean;
  onToggleDifferences(value: boolean): void;
  onOpenRun: OpenRun;
}) {
  const before = caseMap(left);
  const after = caseMap(right);
  const keys = [...new Set([...before.keys(), ...after.keys()])].sort();
  const delta = left.summary.rate !== null && right.summary.rate !== null ? right.summary.rate - left.summary.rate : null;
  const rows = keys.map((key) => ({ key, before: before.get(key), after: after.get(key) }));
  const changed = rows.filter(
    (row) => changeOf(row.before?.rate ?? null, row.after?.rate ?? null) !== 'same' || row.before?.verdict !== row.after?.verdict,
  );
  const shown = onlyDifferences ? changed : [...changed, ...rows.filter((row) => !changed.includes(row))];
  const counts = {
    better: rows.filter((row) => changeOf(row.before?.rate ?? null, row.after?.rate ?? null) === 'better').length,
    worse: rows.filter((row) => changeOf(row.before?.rate ?? null, row.after?.rate ?? null) === 'worse').length,
  };

  return (
    <>
      <section
        aria-label="Score comparison"
        className="dark @container relative isolate overflow-hidden rounded-4xl bg-hero p-600 text-hero-foreground shadow-8 md:p-800"
      >
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 bg-hero-glow opacity-70" />
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 bg-scanlines" />
        <div className="flex flex-col items-stretch gap-500 md:flex-row md:items-center">
          <CompareSide project={project} facts={left} align="left" />
          <div className="flex shrink-0 flex-col items-center gap-100 text-center">
            <span
              className={clsx(
                'font-numeric text-hero-800 leading-hero-800 font-bold whitespace-nowrap tabular-nums @4xl:text-hero-900 @4xl:leading-hero-900',
                delta === null ? 'text-hero-muted' : delta > 0.005 ? 'text-success' : delta < -0.005 ? 'text-danger' : 'text-hero-muted',
              )}
            >
              {delta === null ? '—' : formatPoints(delta)}
            </span>
            <span className="text-200 leading-200 tracking-widest text-hero-muted uppercase">change in correct answers</span>
            <span className="mt-200 text-200 leading-200 text-hero-muted">
              {counts.better} better · {counts.worse} worse
            </span>
          </div>
          <CompareSide project={project} facts={right} align="right" />
        </div>
      </section>

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-300 border-b border-border p-500">
          <SectionHeading title="Case by case" hint="Lights show each answer: green correct, red wrong, amber bench error." />
          <label className="inline-flex cursor-pointer items-center gap-200 text-300 leading-300 font-semibold">
            <input
              type="checkbox"
              checked={onlyDifferences}
              onChange={(event) => onToggleDifferences(event.target.checked)}
              className={clsx('size-400 accent-primary', focusRing)}
            />
            Only show differences ({changed.length})
          </label>
        </div>
        {shown.length === 0 ? (
          <p className="p-600 text-center text-300 text-muted-foreground">
            {rows.length === 0 ? 'No comparable results.' : 'No differences between these runs.'}
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {shown.map((row) => (
              <CompareRow
                key={row.key}
                labels={project}
                caseKey={row.key}
                before={row.before}
                after={row.after}
                left={left}
                right={right}
                onOpenRun={onOpenRun}
              />
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}

function CompareRow({
  labels,
  caseKey,
  before,
  after,
  left,
  right,
  onOpenRun,
}: {
  labels: ModelLabels;
  caseKey: string;
  before: CaseSummary | undefined;
  after: CaseSummary | undefined;
  left: RunFacts;
  right: RunFacts;
  onOpenRun: OpenRun;
}) {
  const testCase = before?.testCase ?? after?.testCase;
  const variants = [...new Set([...(before?.groups ?? []), ...(after?.groups ?? [])].map((group) => group.variantIndex))].sort((a, b) => a - b);
  const groupFor = (item: CaseSummary | undefined, variantIndex: number) => item?.groups.find((group) => group.variantIndex === variantIndex);
  return (
    <li className="p-500">
      <div className="flex flex-wrap items-center gap-300">
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-200 text-400 leading-400 font-bold">
            {caseTitle(caseKey, testCase)}
            {isTrue(testCase?.critical) ? (
              <span className="rounded-full bg-danger/10 px-200 py-100-nudge text-200 leading-200 font-semibold text-danger">Critical</span>
            ) : null}
          </p>
          <p className="mt-100 text-200 leading-200 text-muted-foreground">{testCase?.category ? humanizeCategory(testCase.category) : caseKey}</p>
        </div>
        <ChangeBadge before={before?.rate ?? null} after={after?.rate ?? null} />
      </div>
      <div className="mt-300 grid gap-300 md:grid-cols-2">
        <CompareBar labels={labels} facts={left} item={before} onOpen={() => onOpenRun(left.run.runId, caseKey)} />
        <CompareBar labels={labels} facts={right} item={after} onOpen={() => onOpenRun(right.run.runId, caseKey)} />
      </div>
      <div className="mt-300 space-y-100">
        {variants.map((variantIndex) => {
          const leftGroup = groupFor(before, variantIndex);
          const rightGroup = groupFor(after, variantIndex);
          const prompt = leftGroup?.prompt ?? rightGroup?.prompt ?? '';
          return (
            <div key={variantIndex} className="grid items-center gap-200 rounded-xl bg-muted/50 px-300 py-200 md:grid-cols-2">
              <div className="flex min-w-0 items-center gap-300">
                <span className="w-1200 shrink-0 text-200 leading-200 font-semibold text-muted-foreground">{variantLabel(variantIndex)}</span>
                <LedRow group={leftGroup} />
                <span className="truncate text-200 leading-200 text-muted-foreground" title={prompt}>
                  “{prompt}”
                </span>
              </div>
              <div className="flex items-center gap-300 md:justify-end">
                <span className="text-200 leading-200 text-muted-foreground md:hidden">{targetLabel(labels, right.run.target)}</span>
                <LedRow group={rightGroup} />
              </div>
            </div>
          );
        })}
      </div>
    </li>
  );
}

function LedRow({ group }: { group: AttemptGroup | undefined }) {
  if (!group) return <span className="text-200 leading-200 text-muted-foreground">Not run</span>;
  return (
    <span className="flex shrink-0 items-center gap-100">
      {group.attempts.map((attempt) => (
        <Led key={attempt.id} status={attempt.status} label={`Attempt ${attempt.runNo}: ${attempt.status}`} />
      ))}
    </span>
  );
}

function CompareBar({
  labels,
  facts,
  item,
  onOpen,
}: {
  labels: ModelLabels;
  facts: RunFacts;
  item: CaseSummary | undefined;
  onOpen(): void;
}) {
  const label = targetLabel(labels, facts.run.target);
  return (
    <div className="flex items-center gap-300">
      <button
        type="button"
        onClick={onOpen}
        disabled={!item}
        title={item ? `Open the ${label} answers` : undefined}
        className={clsx(
          'w-20 shrink-0 truncate rounded text-left text-200 leading-200 font-semibold enabled:hover:underline',
          focusRing,
          facts.run.target === 'candidate' ? 'text-candidate' : 'text-baseline',
        )}
      >
        {label}
      </button>
      <span className="flex-1">
        <RateBar rate={item?.rate ?? null} threshold={item?.threshold} accent={facts.run.target} label={`${label} pass rate`} thick />
      </span>
      <span className="w-1200 shrink-0 text-right font-numeric text-300 leading-300 font-bold tabular-nums">{formatRate(item?.rate ?? null)}</span>
    </div>
  );
}
