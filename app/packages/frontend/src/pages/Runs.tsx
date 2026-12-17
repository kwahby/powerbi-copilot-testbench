import { useState, type FormEvent } from 'react';
import { ArrowRight, CircleCheck, ExternalLink, Play, X } from 'lucide-react';
import { clsx } from 'clsx';

import { Card, ModelChip, PageHeader, RateBar, SectionHeading, StatusPill } from '@/components/bench-ui';
import { EmptyState, ErrorState } from '@/components/states';
import { cancelRequest, dismissRequest, DISMISSED_MESSAGE, queueRun, type ProjectData } from '@/lib/bench-data';
import { parseTextList } from '@/lib/case-file';
import { dateValue, formatDate, formatRate, isTrue, modelName, targetLabel } from '@/lib/format';
import { requestKindLabel, type RunnerState } from '@/lib/live';
import { RUNNER_NOTEBOOK_NAME, RUNNER_NOTEBOOK_URL } from '@/lib/runner';
import { buildRunFacts, isActiveRequest, requestCaseKeys, type RunFacts } from '@/lib/runs';
import { buttonClass, focusRing, inputClass } from '@/lib/ui';
import type { ProjectRecord, RunRequestRecord, TargetChoice } from '@rayfin-app/shared';
import { RunDetail } from './RunDetail';
import { ChoiceCard, Field, QueuedHint } from './shared';

export function RunsPage({
  data,
  runner,
  onRefresh,
  selectedRunId,
  focusCaseKey,
  onSelectRun,
}: {
  data: ProjectData;
  runner: RunnerState;
  onRefresh(): Promise<void>;
  selectedRunId: string | null;
  focusCaseKey: string | null;
  onSelectRun(runId: string): void;
}) {
  const facts = buildRunFacts(data);
  const [showRunNow, setShowRunNow] = useState(facts.length === 0 && !selectedRunId);
  const selected = facts.find((item) => item.run.runId === selectedRunId) ?? facts[0];
  const requests = [...data.requests].sort((a, b) => dateValue(b.requestedAt) - dateValue(a.requestedAt));

  return (
    <div className="space-y-600">
      <PageHeader
        eyebrow="Test runs"
        title="Runs"
        description="Choose a run to see every Copilot answer. Red lights are wrong answers: open one to see what Copilot returned, why it failed and how to make it pass."
        action={
          <button
            type="button"
            aria-expanded={showRunNow}
            onClick={() => setShowRunNow((value) => !value)}
            className={buttonClass(showRunNow ? 'secondary' : 'primary')}
          >
            {showRunNow ? <X className="icon-size-200" aria-hidden="true" /> : <Play className="icon-size-200" aria-hidden="true" />}
            {showRunNow ? 'Close' : 'New run'}
          </button>
        }
      />
      {showRunNow ? <RunNowPanel data={data} runner={runner} onRefresh={onRefresh} /> : null}
      <RequestQueue project={data.project} requests={requests} facts={facts} runner={runner} onOpenRun={onSelectRun} onRefresh={onRefresh} />
      {facts.length === 0 ? (
        <EmptyState
          title="No runs yet"
          hint="Queue a run above. Its answers appear here as soon as the runner finishes."
          action={
            showRunNow ? null : (
              <button type="button" onClick={() => setShowRunNow(true)} className={buttonClass('primary')}>
                <Play className="icon-size-200" aria-hidden="true" /> New run
              </button>
            )
          }
        />
      ) : (
        <div className="flex flex-col gap-600 xl:flex-row xl:items-start">
          <nav aria-label="Runs" className="min-w-0 space-y-200 xl:w-rail xl:shrink-0">
            <p className="px-100 text-200 leading-200 font-semibold uppercase tracking-widest text-muted-foreground">
              {facts.length} {facts.length === 1 ? 'run' : 'runs'} · newest first
            </p>
            <div className="-mx-100 flex gap-300 overflow-x-auto px-100 pb-200 xl:mx-0 xl:max-h-[calc(100vh-10rem)] xl:flex-col xl:gap-200 xl:overflow-y-auto xl:px-100 xl:py-100">
              {facts.map((item) => (
                <div key={item.run.id} className="w-rail shrink-0 xl:w-auto">
                  <RunCard
                    project={data.project}
                    facts={item}
                    selected={item.run.runId === selected?.run.runId}
                    onSelect={() => onSelectRun(item.run.runId)}
                  />
                </div>
              ))}
            </div>
          </nav>
          <div className="min-w-0 flex-1">
            {selected ? (
              <RunDetail
                key={selected.run.runId}
                facts={selected}
                data={data}
                focusCaseKey={focusCaseKey}
                onRefresh={onRefresh}
              />
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}

function RunCard({
  project,
  facts,
  selected,
  onSelect,
}: {
  project: ProjectRecord;
  facts: RunFacts;
  selected: boolean;
  onSelect(): void;
}) {
  const { run, summary } = facts;
  const label = targetLabel(project, run.target);
  const running = run.status === 'running';
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className={clsx(
        'flex w-full overflow-hidden rounded-2xl border bg-card text-left shadow-2 transition-all',
        focusRing,
        selected ? 'border-primary ring-2 ring-primary' : 'border-border hover:-translate-y-px hover:border-primary/50 hover:shadow-4',
      )}
    >
      <span aria-hidden="true" className={clsx('w-100 shrink-0', run.target === 'candidate' ? 'bg-candidate' : 'bg-baseline')} />
      <span className="block min-w-0 flex-1 p-300">
        <span className="flex items-center justify-between gap-200">
          <ModelChip target={run.target} label={label} />
          <span className="font-numeric text-500 leading-500 font-bold tabular-nums">{formatRate(summary.rate)}</span>
        </span>
        <span className="mt-200 block truncate text-300 leading-300 font-semibold" title={run.note}>
          {run.note || 'Test run'}
        </span>
        <span className="mt-100 block truncate text-200 leading-200 text-muted-foreground">
          {formatDate(run.startedAt)} · {facts.isFull ? 'Full' : 'Focused'}
        </span>
        <span className="mt-200 block">
          <RateBar rate={summary.rate} label={`${run.note || 'Run'} score`} accent={run.target} />
        </span>
        <span className="mt-200 flex flex-wrap items-center gap-200 text-200 leading-200">
          {running ? (
            <span className="inline-flex items-center gap-100 font-semibold text-primary">
              <span aria-hidden="true" className="size-200 animate-blink rounded-full bg-live" /> Asking Copilot…
            </span>
          ) : summary.failed > 0 ? (
            <span className="font-semibold text-danger">{summary.failed} wrong</span>
          ) : summary.attempted > 0 ? (
            <span className="font-semibold text-success">No wrong answers</span>
          ) : (
            <span className="text-muted-foreground">No answers</span>
          )}
          {summary.errors > 0 ? <span className="text-warning">· {summary.errors} bench errors</span> : null}
          {run.status === 'partial' || run.status === 'completed_with_errors' ? <StatusPill status={run.status} /> : null}
        </span>
      </span>
    </button>
  );
}

function RunNowPanel({ data, runner, onRefresh }: { data: ProjectData; runner: RunnerState; onRefresh(): Promise<void> }) {
  const { project } = data;
  const [target, setTarget] = useState<TargetChoice>('both');
  const [size, setSize] = useState<'quick' | 'full'>('full');
  const [scope, setScope] = useState<'all' | 'pick'>('all');
  const [picked, setPicked] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [queued, setQueued] = useState(false);
  const included = data.cases.filter((testCase) => isTrue(testCase.reviewed));
  const chosen = scope === 'all' ? included : included.filter((testCase) => picked.includes(testCase.caseKey));
  const models = target === 'both' ? 2 : 1;
  const quickCalls = chosen.length * models;
  const fullCalls =
    chosen.reduce((total, testCase) => total + (1 + parseTextList(testCase.variantsJson).length) * Number(testCase.runs || 1), 0) * models;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setQueued(false);
    try {
      await queueRun({
        projectId: project.id,
        target,
        quick: size === 'quick',
        note: note.trim() || (size === 'quick' ? 'Quick check' : 'Full run'),
        caseKeys: scope === 'pick' ? chosen.map((testCase) => testCase.caseKey) : null,
      });
      setQueued(true);
      setNote('');
      await onRefresh();
    } catch {
      setError('The run could not be queued. Check your app permissions, then retry.');
    } finally {
      setBusy(false);
    }
  }

  const targets: Array<{ value: TargetChoice; title: string; detail: string }> = [
    {
      value: 'both',
      title: targetLabel(project, 'both'),
      detail: 'Recommended: shows what your changes do to Copilot answers',
    },
    { value: 'baseline', title: `${project.baselineLabel} only`, detail: project.baselineModelName },
    { value: 'candidate', title: `${project.candidateLabel} only`, detail: project.candidateModelName },
  ];

  function toggleCase(caseKey: string) {
    setPicked((current) => (current.includes(caseKey) ? current.filter((key) => key !== caseKey) : [...current, caseKey]));
  }

  return (
    <Card className="animate-rise overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-400 border-b border-border bg-muted/40 p-600">
        <div>
          <h3 id="run-now-heading" className="text-500 leading-500 font-bold">
            Run tests
          </h3>
          <p className="mt-100 max-w-3xl text-300 leading-400 text-muted-foreground">
            Ask Copilot the included test cases and score its answers against the expected answers. The{' '}
            <span className="font-semibold text-foreground">{RUNNER_NOTEBOOK_NAME}</span> notebook does the work and the results
            appear here automatically.
          </p>
          <QueuedHint runner={runner} className="mt-200" />
        </div>
        {RUNNER_NOTEBOOK_URL ? (
          <a href={RUNNER_NOTEBOOK_URL} target="_blank" rel="noreferrer" className={buttonClass('secondary', 'sm')}>
            Open notebook <ExternalLink className="icon-size-200" aria-hidden="true" />
          </a>
        ) : null}
      </div>
      <form aria-labelledby="run-now-heading" onSubmit={(event) => void submit(event)} className="space-y-500 p-600">
        {included.length === 0 ? (
          <p className="rounded-xl bg-warning/10 p-300 text-300 leading-400">
            Include at least one test case in runs before queuing a run. Left-out cases are skipped.
          </p>
        ) : null}
        <fieldset>
          <legend className="text-200 leading-200 font-semibold uppercase tracking-wider text-muted-foreground">Models</legend>
          <div className="mt-200 grid gap-300 md:grid-cols-3">
            {targets.map((option) => (
              <ChoiceCard
                key={option.value}
                name="run-target"
                checked={target === option.value}
                onSelect={() => setTarget(option.value)}
                title={option.title}
                detail={option.detail}
              />
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="text-200 leading-200 font-semibold uppercase tracking-wider text-muted-foreground">Run size</legend>
          <div className="mt-200 grid gap-300 md:grid-cols-2">
            <ChoiceCard
              name="run-size"
              checked={size === 'full'}
              onSelect={() => setSize('full')}
              title="Full"
              detail={`Every wording, repeated per case · about ${fullCalls} Copilot questions`}
            />
            <ChoiceCard
              name="run-size"
              checked={size === 'quick'}
              onSelect={() => setSize('quick')}
              title="Quick check"
              detail={`Main question once per case · about ${quickCalls} Copilot questions`}
            />
          </div>
        </fieldset>
        <fieldset>
          <legend className="text-200 leading-200 font-semibold uppercase tracking-wider text-muted-foreground">Test cases</legend>
          <div className="mt-200 grid gap-300 md:grid-cols-2">
            <ChoiceCard
              name="run-scope"
              checked={scope === 'all'}
              onSelect={() => setScope('all')}
              title="All included cases"
              detail={`${included.length} ${included.length === 1 ? 'case' : 'cases'}`}
            />
            <ChoiceCard
              name="run-scope"
              checked={scope === 'pick'}
              onSelect={() => setScope('pick')}
              title="Choose cases"
              detail={scope === 'pick' ? `${chosen.length} selected` : 'Ask only the cases you pick'}
              disabled={included.length === 0}
            />
          </div>
          {scope === 'pick' ? (
            <div className="mt-300 rounded-2xl border border-border">
              <div className="flex items-center justify-between gap-200 border-b border-border px-400 py-200">
                <span className="text-200 leading-200 font-semibold text-muted-foreground">
                  {chosen.length} of {included.length} selected
                </span>
                <span className="flex gap-100">
                  <button type="button" onClick={() => setPicked(included.map((testCase) => testCase.caseKey))} className={buttonClass('ghost', 'sm')}>
                    All
                  </button>
                  <button type="button" onClick={() => setPicked([])} className={buttonClass('ghost', 'sm')}>
                    None
                  </button>
                </span>
              </div>
              <ul className="max-h-72 divide-y divide-border overflow-y-auto">
                {included.map((testCase) => (
                  <li key={testCase.id}>
                    <label className="flex cursor-pointer items-start gap-300 px-400 py-200 text-300 leading-400 hover:bg-accent/50">
                      <input
                        type="checkbox"
                        checked={picked.includes(testCase.caseKey)}
                        onChange={() => toggleCase(testCase.caseKey)}
                        className="mt-100 accent-primary"
                      />
                      <span className="min-w-0 flex-1">{testCase.prompt}</span>
                    </label>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </fieldset>
        <Field label="Note" hint="Shown in the run history, for example what you changed before this run.">
          <input
            value={note}
            maxLength={200}
            onChange={(event) => setNote(event.target.value)}
            placeholder="For example: after adding synonyms"
            className={inputClass}
          />
        </Field>
        <div className="flex flex-wrap items-center gap-300">
          <button type="submit" disabled={busy || chosen.length === 0} className={buttonClass('primary')}>
            <Play className="icon-size-200" aria-hidden="true" /> {busy ? 'Queuing…' : 'Run now'}
          </button>
          {queued ? (
            <p role="status" className="inline-flex items-center gap-200 text-300 leading-400 font-semibold text-success">
              <CircleCheck className="icon-size-200" aria-hidden="true" /> Queued. Follow it under Requests below.
            </p>
          ) : null}
        </div>
        {error ? <ErrorState message={error} /> : null}
      </form>
    </Card>
  );
}

function linkedRuns(request: RunRequestRecord, facts: RunFacts[]): RunFacts[] {
  const runIds = parseTextList(request.runIdsJson);
  return runIds.flatMap((runId) => facts.filter((item) => item.run.runId === runId));
}

function friendlyFailure(message: string): { headline: string; details: string | null } {
  if (/model list|can't open the .* model|CATALOG_WORKSPACE_IDS/i.test(message)) {
    return { headline: "The runner couldn't open one of the models.", details: message };
  }
  const firstSentence = message.split(/(?<=[.!?])\s/)[0] ?? message;
  const headline = firstSentence.length > 110 ? `${firstSentence.slice(0, 107)}…` : firstSentence;
  return { headline, details: headline === message ? null : message };
}

function FailureNote({ message }: { message: string }) {
  const { headline, details } = friendlyFailure(message);
  return (
    <div className="mt-100 text-200 leading-300">
      <p className="text-danger">{headline}</p>
      {details ? (
        <details className="mt-100 text-muted-foreground">
          <summary className="cursor-pointer select-none">Details</summary>
          <p className="mt-100 break-words">{details}</p>
        </details>
      ) : null}
    </div>
  );
}

/** Dismissed requests, and failures a later request of the same kind has already succeeded after, are hidden. */
function isHiddenRequest(request: RunRequestRecord, all: RunRequestRecord[]): boolean {
  if (request.status === 'cancelled' && request.message === DISMISSED_MESSAGE) return true;
  if (request.status !== 'failed') return false;
  const at = dateValue(request.requestedAt);
  return all.some((other) => other.kind === request.kind && other.status === 'done' && dateValue(other.requestedAt) > at);
}

function requestDetail(project: ProjectRecord, request: RunRequestRecord): string | null {
  if (request.kind !== 'run') return null;
  const quick = request.runsOverride === 1 && !isTrue(request.includeVariants);
  const keys = requestCaseKeys(request);
  const scope = keys.length === 0 ? 'all included cases' : `${keys.length} ${keys.length === 1 ? 'case' : 'cases'}`;
  return `${targetLabel(project, request.target)} · ${quick ? 'Quick check' : 'Full'} · ${scope}`;
}

function RequestQueue({
  project,
  requests,
  facts,
  runner,
  onOpenRun,
  onRefresh,
}: {
  project: ProjectRecord;
  requests: RunRequestRecord[];
  facts: RunFacts[];
  runner: RunnerState;
  onOpenRun(runId: string): void;
  onRefresh(): Promise<void>;
}) {
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  if (requests.length === 0) return null;
  const shown = showAll ? requests : requests.filter((request) => !isHiddenRequest(request, requests));
  const active = shown.filter(isActiveRequest);
  const finished = shown.filter((request) => !isActiveRequest(request));
  const visible = showAll ? shown : [...active, ...finished.slice(0, 4)];
  if (visible.length === 0 && requests.length === shown.length) return null;

  async function cancel(id: string) {
    setCancelling(id);
    setError(null);
    try {
      await cancelRequest(id);
      await onRefresh();
    } catch {
      setError('The request could not be cancelled. Refresh and retry.');
    } finally {
      setCancelling(null);
    }
  }

  async function dismiss(id: string) {
    setCancelling(id);
    setError(null);
    try {
      await dismissRequest(id);
      await onRefresh();
    } catch {
      setError('The request could not be dismissed. Refresh and retry.');
    } finally {
      setCancelling(null);
    }
  }

  return (
    <section aria-label="Runner requests" className="space-y-300">
      <SectionHeading
        title="Requests"
        hint={
          active.length > 0
            ? 'Work waiting for the runner or in progress. This list refreshes automatically.'
            : 'Recent work the runner did for this project.'
        }
        action={
          requests.length > visible.length || showAll ? (
            <button type="button" onClick={() => setShowAll((value) => !value)} className={buttonClass('ghost', 'sm')}>
              {showAll ? 'Show recent only' : `Show all ${requests.length}`}
            </button>
          ) : null
        }
      />
      {error ? <ErrorState message={error} /> : null}
      <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card shadow-2">
        {visible.map((request) => {
          const live = isActiveRequest(request);
          const runs = request.status === 'done' && request.kind === 'run' ? linkedRuns(request, facts) : [];
          const detail = requestDetail(project, request);
          return (
            <li key={request.id} className={clsx('flex flex-wrap items-center justify-between gap-300 p-400', live && 'bg-primary/5')}>
              <div className="flex min-w-0 flex-1 items-start gap-300">
                {live ? <span aria-hidden="true" className="mt-200 size-200 shrink-0 animate-blink rounded-full bg-live" /> : null}
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-200 text-300 leading-300 font-semibold">
                    {requestKindLabel(request)}
                    {detail ? <span className="font-normal text-muted-foreground">· {detail}</span> : null}
                  </p>
                  {request.note && request.kind === 'run' ? (
                    <p className="mt-100 truncate text-200 leading-300" title={request.note}>
                      {request.note}
                    </p>
                  ) : null}
                  <p className="mt-100 text-200 leading-300 text-muted-foreground">
                    Requested {formatDate(request.requestedAt)}
                    {request.finishedAt
                      ? ` · finished ${formatDate(request.finishedAt)}`
                      : request.startedAt
                        ? ` · started ${formatDate(request.startedAt)}`
                        : ''}
                  </p>
                  {runs.length > 0 ? (
                    <div className="mt-200 flex flex-wrap items-center gap-200">
                      {runs.map((item) => (
                        <button
                          key={item.run.runId}
                          type="button"
                          onClick={() => onOpenRun(item.run.runId)}
                          title={modelName(project, item.run.target)}
                          className={clsx(
                            'inline-flex items-center gap-200 rounded-full border border-border bg-background px-300 py-100 text-200 leading-200 font-semibold transition-colors hover:border-primary/60',
                            focusRing,
                          )}
                        >
                          <span className={item.run.target === 'candidate' ? 'text-candidate' : 'text-baseline'}>
                            {targetLabel(project, item.run.target)}
                          </span>
                          <span className="font-numeric tabular-nums">{formatRate(item.summary.rate)}</span>
                          <span className="font-normal text-muted-foreground">
                            {item.summary.passed}/{item.summary.attempted}
                          </span>
                          <ArrowRight className="icon-size-100 text-muted-foreground" aria-hidden="true" />
                        </button>
                      ))}
                    </div>
                  ) : request.message ? (
                    request.status === 'failed' ? (
                      <FailureNote message={request.message} />
                    ) : (
                      <p className="mt-100 break-words text-200 leading-300">{request.message}</p>
                    )
                  ) : null}
                  {request.status === 'queued' ? <QueuedHint runner={runner} className="mt-100" /> : null}
                </div>
              </div>
              <div className="flex items-center gap-200">
                {request.kind === 'run' ? (
                  <ModelChip target={request.target} label={targetLabel(project, request.target)} />
                ) : null}
                <StatusPill status={request.status} />
                {request.status === 'queued' ? (
                  <button
                    type="button"
                    disabled={cancelling === request.id}
                    onClick={() => void cancel(request.id)}
                    className={buttonClass('secondary', 'sm')}
                  >
                    {cancelling === request.id ? 'Cancelling…' : 'Cancel'}
                  </button>
                ) : null}
                {request.status === 'failed' ? (
                  <button
                    type="button"
                    disabled={cancelling === request.id}
                    onClick={() => void dismiss(request.id)}
                    className={buttonClass('ghost', 'sm')}
                  >
                    {cancelling === request.id ? 'Dismissing…' : 'Dismiss'}
                  </button>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
