import { useEffect, useState } from 'react';
import {
  Check,
  ChevronDown,
  CircleCheck,
  CircleX,
  Gauge,
  Lightbulb,
  MessageSquareText,
  Plus,
  RotateCcw,
  Sparkles,
  TriangleAlert,
} from 'lucide-react';
import { clsx } from 'clsx';

import {
  Card,
  CopyButton,
  Kpi,
  Led,
  MiniTable,
  ModelChip,
  OutcomeChip,
  RateBar,
  ScoreRing,
  SegmentedControl,
  StatusPill,
  VerdictBadge,
} from '@/components/bench-ui';
import { ErrorState } from '@/components/states';
import { patchTestCase, queueRun, type ProjectData } from '@/lib/bench-data';
import { parseTextList } from '@/lib/case-file';
import { caseTitle, formatDate, formatRate, humanizeCaseKey, humanizeCategory, isTrue, modelName, targetLabel } from '@/lib/format';
import {
  classifyResult,
  parseAnswerPreview,
  suggestPromptFixes,
  type AttemptGroup,
  type CaseSummary,
  type ModelTip,
  type OutcomeKey,
} from '@/lib/insights';
import { hasPendingRetest, type RunFacts } from '@/lib/runs';
import { buttonClass, statusTone, toneSolid, variantLabel, verdictTone } from '@/lib/ui';
import type { ProjectRecord, RunResultRecord, TestCaseRecord } from '@rayfin-app/shared';

type GroupFilter = 'all' | 'attention' | 'passed';

interface RetestControl {
  pending: boolean;
  busy: boolean;
  onRetest(): void;
}

function needsAttention(group: AttemptGroup): boolean {
  return group.verdict !== 'passed' && group.verdict !== 'skipped';
}

function caseOrder(item: CaseSummary): number {
  if (item.verdict === 'failed') return 0;
  if (item.groups.some(needsAttention)) return 1;
  return 2;
}

function groupDomId(runId: string, key: string): string {
  return `group-${runId}-${key}`.replace(/[^A-Za-z0-9_-]/gu, '-');
}

function caseDomId(runId: string, caseKey: string): string {
  return `case-${runId}-${caseKey}`.replace(/[^A-Za-z0-9_-]/gu, '-');
}

function scrollToId(id: string) {
  window.requestAnimationFrame(() => {
    document.getElementById(id)?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  });
}

export function RunDetail({
  facts,
  data,
  focusCaseKey,
  onRefresh,
}: {
  facts: RunFacts;
  data: ProjectData;
  focusCaseKey: string | null;
  onRefresh(): Promise<void>;
}) {
  const { run, summary } = facts;
  const { project } = data;
  const targetName = targetLabel(project, run.target);
  const [filter, setFilter] = useState<GroupFilter>('all');
  const [outcomeKey, setOutcomeKey] = useState<OutcomeKey | null>(null);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [selected, setSelected] = useState<Record<string, number>>({});
  const [queuedCases, setQueuedCases] = useState<string[]>([]);
  const [retesting, setRetesting] = useState<string | null>(null);
  const [retestError, setRetestError] = useState<string | null>(null);

  useEffect(() => {
    if (focusCaseKey) scrollToId(caseDomId(run.runId, focusCaseKey));
  }, [focusCaseKey, run.runId]);

  const groups = summary.cases.flatMap((item) => item.groups);
  const attentionCount = groups.filter(needsAttention).length;
  const passedCount = groups.filter((group) => group.verdict === 'passed').length;

  function groupVisible(group: AttemptGroup): boolean {
    if (filter === 'attention' && !needsAttention(group)) return false;
    if (filter === 'passed' && group.verdict !== 'passed') return false;
    if (outcomeKey && !group.attempts.some((attempt) => classifyResult(attempt).outcome.key === outcomeKey)) return false;
    return true;
  }

  function isExpanded(group: AttemptGroup): boolean {
    return expanded[group.key] ?? needsAttention(group);
  }

  function jumpTo(group: AttemptGroup) {
    if (!groupVisible(group)) {
      setFilter('all');
      setOutcomeKey(null);
    }
    setExpanded((current) => ({ ...current, [group.key]: true }));
    scrollToId(groupDomId(run.runId, group.key));
  }

  async function retest(caseKey: string) {
    setRetesting(caseKey);
    setRetestError(null);
    try {
      const testCase = data.cases.find((item) => item.caseKey === caseKey);
      await queueRun({
        projectId: project.id,
        target: run.target,
        quick: false,
        note: `Re-test: ${caseTitle(caseKey, testCase).slice(0, 80)}`,
        caseKeys: [caseKey],
      });
      setQueuedCases((current) => [...current, caseKey]);
      await onRefresh();
    } catch {
      setRetestError('The re-test could not be queued. Check your app permissions, then retry.');
    } finally {
      setRetesting(null);
    }
  }

  function retestControl(caseKey: string): RetestControl {
    return {
      pending: queuedCases.includes(caseKey) || hasPendingRetest(data.requests, caseKey, run.target),
      busy: retesting === caseKey,
      onRetest: () => void retest(caseKey),
    };
  }

  const orderedCases = [...summary.cases].sort((a, b) => caseOrder(a) - caseOrder(b) || a.caseKey.localeCompare(b.caseKey));
  const visibleCases = orderedCases
    .map((item) => ({ item, groups: item.groups.filter(groupVisible) }))
    .filter((entry) => entry.groups.length > 0);
  const failingOutcomes = summary.outcomes.filter((entry) => entry.outcome.tone !== 'success');
  const passingOutcomes = summary.outcomes.filter((entry) => entry.outcome.tone === 'success');

  return (
    <div className="min-w-0 space-y-600">
      <RunHeader facts={facts} project={project} />

      {run.status === 'partial' ? (
        <Notice tone="danger">This run stopped before every question was asked. Treat its score with care.</Notice>
      ) : null}
      {run.status === 'running' ? (
        <Notice tone="warning">This run is still asking Copilot. New answers appear automatically.</Notice>
      ) : null}
      {run.status === 'no_reviewed_cases' ? (
        <Notice tone="warning">No test cases were included in runs when this run started, so nothing was asked.</Notice>
      ) : null}
      {retestError ? <ErrorState message={retestError} /> : null}

      {summary.cases.length === 0 ? (
        <Card className="p-600 text-center text-300 text-muted-foreground">
          No answers were saved for this run yet.
        </Card>
      ) : (
        <>
          <SignalWall runId={run.runId} cases={orderedCases} onJump={jumpTo} />

          <div className="space-y-300">
            <div className="flex flex-wrap items-center justify-between gap-300">
              <SegmentedControl<GroupFilter>
                label="Show prompts"
                value={filter}
                onChange={setFilter}
                options={[
                  { value: 'all', label: 'All prompts', count: groups.length },
                  { value: 'attention', label: 'Failed', count: attentionCount },
                  { value: 'passed', label: 'Passed', count: passedCount },
                ]}
              />
              {outcomeKey ? (
                <button type="button" onClick={() => setOutcomeKey(null)} className={buttonClass('ghost', 'sm')}>
                  Clear outcome filter
                </button>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-200" role="group" aria-label="Filter by outcome">
              {[...failingOutcomes, ...passingOutcomes].map((entry) => (
                <OutcomeChip
                  key={entry.outcome.key}
                  outcome={entry.outcome}
                  count={entry.count}
                  active={outcomeKey === entry.outcome.key}
                  onClick={() => setOutcomeKey(outcomeKey === entry.outcome.key ? null : entry.outcome.key)}
                />
              ))}
            </div>
          </div>

          {visibleCases.length === 0 ? (
            <Card className="p-600 text-center">
              <p className="text-400 font-semibold">
                {filter === 'attention' ? 'Nothing failed in this run.' : 'No prompts match this filter.'}
              </p>
              <button type="button" onClick={() => { setFilter('all'); setOutcomeKey(null); }} className={clsx(buttonClass('secondary', 'sm'), 'mt-300')}>
                Show all prompts
              </button>
            </Card>
          ) : (
            <div className="space-y-800">
              {visibleCases.map(({ item, groups: caseGroups }) => (
                <CaseSection
                  key={item.caseKey}
                  runId={run.runId}
                  item={item}
                  groups={caseGroups}
                  focused={focusCaseKey === item.caseKey}
                  retest={retestControl(item.caseKey)}
                  targetName={targetName}
                  isExpanded={isExpanded}
                  onToggle={(group) => setExpanded((current) => ({ ...current, [group.key]: !isExpanded(group) }))}
                  selectedRunNo={(group) => selected[group.key]}
                  onSelect={(group, runNo) => setSelected((current) => ({ ...current, [group.key]: runNo }))}
                  onRefresh={onRefresh}
                />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Notice({ tone, children }: { tone: 'danger' | 'warning'; children: string }) {
  return (
    <p className={clsx(
      'flex items-center gap-200 rounded-2xl border px-400 py-300 text-300 leading-400 font-medium',
      tone === 'danger' ? 'border-danger/40 bg-danger/10' : 'border-warning/40 bg-warning/10',
    )}>
      <TriangleAlert className={clsx('icon-size-200 shrink-0', tone === 'danger' ? 'text-danger' : 'text-warning')} aria-hidden="true" />
      {children}
    </p>
  );
}

function RunHeader({ facts, project }: { facts: RunFacts; project: ProjectRecord }) {
  const { run, summary } = facts;
  const label = targetLabel(project, run.target);

  return (
    <Card className="overflow-hidden">
      <div aria-hidden="true" className={clsx('h-100', run.target === 'candidate' ? 'bg-candidate' : 'bg-baseline')} />
      <div className="flex flex-wrap items-center gap-600 p-600">
        <ScoreRing rate={summary.rate} label={`${label} score`} size="md" accent={run.target} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-200">
            <ModelChip target={run.target} label={label} />
            <span className="truncate text-200 leading-200 text-muted-foreground" title={run.modelName || modelName(project, run.target)}>
              {run.modelName || modelName(project, run.target)}
            </span>
            <span className="rounded-full border border-border px-200 py-100-nudge text-200 leading-200 font-semibold text-muted-foreground">
              {facts.isFull ? 'Full run' : 'Focused run'}
            </span>
            <StatusPill status={run.status} />
          </div>
          <h3 className="mt-200 text-hero-700 leading-hero-700 font-bold tracking-tight">{run.note || 'Test run'}</h3>
          <p className="mt-100 text-300 leading-400 text-muted-foreground">
            {formatDate(run.startedAt)} · {summary.attempted} Copilot answers · {facts.caseCount} test cases
          </p>
          <p className="mt-100 font-mono text-200 leading-200 text-muted-foreground">{run.runId}</p>
        </div>
      </div>
      <div className="grid gap-300 border-t border-border bg-muted/40 p-400 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Correct answers" value={`${summary.passed}`} detail={`of ${summary.attempted} scored`} tone="success" icon={CircleCheck} />
        <Kpi label="Wrong answers" value={`${summary.failed}`} detail={summary.failed === 0 ? 'None' : 'Open the red lights below'} tone={summary.failed > 0 ? 'danger' : 'neutral'} icon={CircleX} />
        <Kpi label="Bench errors" value={`${summary.errors}`} detail="Not counted against Copilot" tone={summary.errors > 0 ? 'warning' : 'neutral'} icon={TriangleAlert} />
        <Kpi
          label="Cases below pass mark"
          value={`${summary.failingCases} / ${facts.caseCount}`}
          detail={summary.failingCases === 0 ? 'Every case passed' : 'Need a fix or a re-test'}
          tone={summary.failingCases > 0 ? 'danger' : 'success'}
          icon={Gauge}
        />
      </div>
    </Card>
  );
}

function SignalWall({
  runId,
  cases,
  onJump,
}: {
  runId: string;
  cases: CaseSummary[];
  onJump(group: AttemptGroup): void;
}) {
  return (
    <section aria-labelledby={`wall-${runId}`} className="dark relative overflow-hidden rounded-3xl bg-hero p-600 text-hero-foreground shadow-8">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-hero-glow opacity-60" />
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-scanlines text-hero-foreground" />
      <div className="relative">
        <div className="flex flex-wrap items-end justify-between gap-300">
          <div>
            <h3 id={`wall-${runId}`} className="text-500 leading-500 font-bold tracking-tight">Signal wall</h3>
            <p className="mt-100 text-300 leading-400 text-hero-muted">
              Every light is one Copilot answer. Select a group of lights to open that prompt.
            </p>
          </div>
          <ul className="flex flex-wrap items-center gap-400 text-200 leading-200 text-hero-muted" aria-label="Legend">
            <li className="flex items-center gap-200"><Led status="passed" label="Correct" /> Correct</li>
            <li className="flex items-center gap-200"><Led status="failed" label="Wrong" /> Wrong</li>
            <li className="flex items-center gap-200"><Led status="error" label="Bench error" /> Bench error</li>
          </ul>
        </div>
        <div className="mt-500 divide-y divide-hero-line">
          {cases.map((item) => (
            <div key={item.caseKey} className="flex flex-wrap items-center gap-x-400 gap-y-200 py-300">
              <div className="flex w-full min-w-0 items-center gap-200 sm:w-rail">
                <span
                  aria-hidden="true"
                  className={clsx('size-200 shrink-0 rounded-full', item.verdict === 'failed' ? 'bg-danger animate-blink' : toneSolid[verdictTone(item.verdict)])}
                />
                <span className="truncate text-300 leading-300 font-semibold" title={item.caseKey}>{humanizeCaseKey(item.caseKey)}</span>
                <span className="ml-auto font-numeric text-200 leading-200 tabular-nums text-hero-muted">{formatRate(item.rate)}</span>
              </div>
              <div className="flex flex-1 flex-wrap gap-200">
                {item.groups.map((group) => (
                  <button
                    key={group.key}
                    type="button"
                    onClick={() => onJump(group)}
                    title={`${variantLabel(group.variantIndex)}: “${group.prompt}”`}
                    aria-label={`${humanizeCaseKey(item.caseKey)}, ${variantLabel(group.variantIndex)}: ${group.passed} of ${group.attempted} correct`}
                    className="flex items-center gap-100 rounded-lg border border-hero-line bg-hero-foreground/5 px-200 py-200 transition-colors hover:border-hero-accent hover:bg-hero-foreground/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hero-accent"
                  >
                    {group.attempts.map((attempt) => (
                      <Led key={attempt.id} status={attempt.status} label={`Attempt ${attempt.runNo}: ${attempt.status}`} />
                    ))}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function CaseSection({
  runId,
  item,
  groups,
  focused,
  retest,
  targetName,
  isExpanded,
  onToggle,
  selectedRunNo,
  onSelect,
  onRefresh,
}: {
  runId: string;
  item: CaseSummary;
  groups: AttemptGroup[];
  focused: boolean;
  retest: RetestControl;
  targetName: string;
  isExpanded(group: AttemptGroup): boolean;
  onToggle(group: AttemptGroup): void;
  selectedRunNo(group: AttemptGroup): number | undefined;
  onSelect(group: AttemptGroup, runNo: number): void;
  onRefresh(): Promise<void>;
}) {
  const testCase = item.testCase;
  return (
    <section
      id={caseDomId(runId, item.caseKey)}
      aria-labelledby={`${caseDomId(runId, item.caseKey)}-title`}
      className={clsx('scroll-mt-600 space-y-300 rounded-3xl', focused && 'ring-2 ring-primary ring-offset-4 ring-offset-background')}
    >
      <div className="flex flex-wrap items-center gap-400">
        <div className="min-w-0 grow basis-rail">
          <div className="flex flex-wrap items-center gap-200">
            <h3 id={`${caseDomId(runId, item.caseKey)}-title`} className="text-500 leading-500 font-bold tracking-tight">
              {humanizeCaseKey(item.caseKey)}
            </h3>
            <VerdictBadge verdict={item.verdict} />
            {testCase?.category ? (
              <span className="rounded-full bg-muted px-200 py-100-nudge text-200 leading-200 font-medium text-muted-foreground">{humanizeCategory(testCase.category)}</span>
            ) : null}
            {isTrue(testCase?.critical) ? (
              <span className="rounded-full bg-danger/10 px-200 py-100-nudge text-200 leading-200 font-semibold text-danger">Critical</span>
            ) : null}
          </div>
          <p className="mt-100 text-300 leading-400 text-muted-foreground">
            {item.passed} of {item.attempted} answers correct ({formatRate(item.rate)}) · pass mark {formatRate(item.threshold)}
          </p>
        </div>
        <div className="w-full sm:w-rail">
          <RateBar rate={item.rate} threshold={item.threshold} label={`${humanizeCaseKey(item.caseKey)} pass rate`} thick />
        </div>
        <RetestButton retest={retest} targetName={targetName} />
      </div>
      <div className="space-y-200">
        {groups.map((group) => (
          <PromptGroupCard
            key={group.key}
            runId={runId}
            group={group}
            testCase={testCase}
            expanded={isExpanded(group)}
            onToggle={() => onToggle(group)}
            selectedRunNo={selectedRunNo(group)}
            onSelect={(runNo) => onSelect(group, runNo)}
            retest={retest}
            targetName={targetName}
            onRefresh={onRefresh}
          />
        ))}
      </div>
    </section>
  );
}

function RetestButton({ retest, targetName, variant = 'secondary' }: { retest: RetestControl; targetName: string; variant?: 'secondary' | 'primary' }) {
  return (
    <button
      type="button"
      disabled={retest.pending || retest.busy}
      onClick={retest.onRetest}
      className={buttonClass(variant, 'sm')}
      title={retest.pending ? 'A re-test for this case is already waiting or running.' : `Ask ${targetName} every wording of this case again`}
    >
      {retest.pending ? <Check className="icon-size-200" aria-hidden="true" /> : <RotateCcw className="icon-size-200" aria-hidden="true" />}
      {retest.busy ? 'Queuing…' : retest.pending ? 'Re-test queued' : `Re-test on ${targetName}`}
    </button>
  );
}

function PromptGroupCard({
  runId,
  group,
  testCase,
  expanded,
  onToggle,
  selectedRunNo,
  onSelect,
  retest,
  targetName,
  onRefresh,
}: {
  runId: string;
  group: AttemptGroup;
  testCase: TestCaseRecord | undefined;
  expanded: boolean;
  onToggle(): void;
  selectedRunNo: number | undefined;
  onSelect(runNo: number): void;
  retest: RetestControl;
  targetName: string;
  onRefresh(): Promise<void>;
}) {
  const firstProblem = group.attempts.find((attempt) => attempt.status !== 'passed');
  const attempt = group.attempts.find((item) => item.runNo === selectedRunNo) ?? firstProblem ?? group.attempts[0];
  const adviceAttempt = attempt?.status === 'passed' ? firstProblem : attempt;
  const tone = verdictTone(group.verdict);
  const bodyId = `${groupDomId(runId, group.key)}-body`;

  return (
    <article
      id={groupDomId(runId, group.key)}
      className={clsx(
        'scroll-mt-600 overflow-hidden rounded-2xl border bg-card shadow-2',
        tone === 'danger' ? 'border-danger/50' : tone === 'warning' ? 'border-warning/50' : 'border-border',
      )}
    >
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={bodyId}
        onClick={onToggle}
        className="flex w-full items-center gap-300 p-300 text-left transition-colors hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <span aria-hidden="true" className={clsx('w-100 self-stretch rounded-full', toneSolid[tone])} />
        <span className="min-w-0 flex-1">
          <span className="block text-200 leading-200 font-semibold uppercase tracking-wider text-muted-foreground">
            {variantLabel(group.variantIndex)}
          </span>
          <span className={clsx('mt-100 block text-400 leading-500 font-medium', !expanded && 'truncate')}>“{group.prompt}”</span>
        </span>
        <span className="hidden items-center gap-100 sm:flex">
          {group.attempts.map((item) => (
            <Led key={item.id} status={item.status} label={`Attempt ${item.runNo}: ${item.status}`} />
          ))}
        </span>
        <VerdictBadge verdict={group.verdict} label={`${group.passed}/${group.attempted} correct`} />
        <ChevronDown className={clsx('icon-size-200 shrink-0 text-muted-foreground transition-transform', expanded && 'rotate-180')} aria-hidden="true" />
      </button>
      {expanded && attempt ? (
        <div id={bodyId} className="space-y-400 border-t border-border p-400">
          <div className="flex flex-wrap items-center gap-300">
            <span className="text-200 leading-200 font-semibold uppercase tracking-wider text-muted-foreground">Attempts</span>
            <div className="flex items-center gap-200" role="group" aria-label="Choose an attempt">
              {group.attempts.map((item) => (
                <Led
                  key={item.id}
                  size="lg"
                  status={item.status}
                  label={`Attempt ${item.runNo}: ${item.status}`}
                  selected={item.id === attempt.id}
                  onClick={() => onSelect(item.runNo)}
                />
              ))}
            </div>
          </div>
          <AttemptDetail result={attempt} />
          {adviceAttempt && needsAttention(group) ? (
            <FixPanel
              testCase={testCase}
              attempt={adviceAttempt}
              prompt={group.prompt}
              retest={retest}
              targetName={targetName}
              onRefresh={onRefresh}
            />
          ) : null}
        </div>
      ) : null}
    </article>
  );
}

function AttemptDetail({ result }: { result: RunResultRecord }) {
  const { outcome, detail, original } = classifyResult(result);
  const preview = parseAnswerPreview(result.answerPreview);
  const hasPreview = preview.copilot !== null || preview.copilotText !== null || preview.expected !== null;

  return (
    <div className="space-y-300">
      <div className="flex flex-wrap items-center gap-200">
        <OutcomeChip outcome={outcome} />
        <span className="text-200 leading-200 text-muted-foreground">
          Attempt {result.runNo}
          {result.durationMs > 0 ? ` · answered in ${(result.durationMs / 1000).toFixed(1)} s` : ''}
        </span>
      </div>
      <p className="text-300 leading-400">{outcome.explanation}</p>
      {detail ? (
        <p className="rounded-xl bg-muted px-300 py-200 text-300 leading-400">
          <span className="font-semibold">Scorer: </span>{detail}
        </p>
      ) : null}
      {original && result.status === 'passed' ? (
        <p className="text-200 leading-300 text-muted-foreground">
          Scored on values: a check that compared column names would have failed this answer ({original}).
        </p>
      ) : null}
      {hasPreview ? (
        <div className="grid gap-300 lg:grid-cols-2">
          {preview.copilotText ? (
            <figure className="min-w-0 rounded-2xl border border-border bg-background p-400">
              <figcaption className="flex items-center gap-200 text-200 leading-200 font-semibold uppercase tracking-wider text-muted-foreground">
                <MessageSquareText className="icon-size-200" aria-hidden="true" /> Copilot said
              </figcaption>
              <blockquote className="mt-200 whitespace-pre-wrap text-300 leading-400">{preview.copilotText}</blockquote>
            </figure>
          ) : (
            <MiniTable title="Copilot answered" table={preview.copilot} tone={statusTone(result.status)} />
          )}
          <MiniTable title="Expected answer" table={preview.expected} />
        </div>
      ) : result.answerPreview ? (
        <pre className="overflow-auto whitespace-pre-wrap rounded-xl bg-muted p-300 font-mono text-200 leading-300">{result.answerPreview}</pre>
      ) : null}
      {result.generatedDaxPreview ? (
        <details className="group rounded-xl border border-border">
          <summary className="flex cursor-pointer list-none items-center gap-200 px-300 py-200 text-300 font-semibold text-primary [&::-webkit-details-marker]:hidden">
            <ChevronDown className="icon-size-200 transition-transform group-open:rotate-180" aria-hidden="true" />
            Show the DAX Copilot wrote
          </summary>
          <pre className="overflow-auto whitespace-pre-wrap border-t border-border bg-muted/50 p-300 font-mono text-200 leading-300">{result.generatedDaxPreview}</pre>
        </details>
      ) : null}
    </div>
  );
}

const tipArea: Record<ModelTip['area'], string> = {
  instruction: 'AI instruction',
  description: 'Field description',
  'verified answer': 'Verified answer',
};

function normalizePrompt(value: string): string {
  return value.trim().replace(/\s+/gu, ' ').replace(/[.?!]+$/u, '').toLowerCase();
}

function caseVariants(testCase: TestCaseRecord): string[] {
  return parseTextList(testCase.variantsJson);
}

function FixPanel({
  testCase,
  attempt,
  prompt,
  retest,
  targetName,
  onRefresh,
}: {
  testCase: TestCaseRecord | undefined;
  attempt: RunResultRecord;
  prompt: string;
  retest: RetestControl;
  targetName: string;
  onRefresh(): Promise<void>;
}) {
  const advice = suggestPromptFixes(testCase, { status: attempt.status, reason: attempt.reason, prompt });
  const [busy, setBusy] = useState<string | null>(null);
  const [added, setAdded] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const known = new Set(
    testCase ? [testCase.prompt, ...caseVariants(testCase), ...added].map(normalizePrompt) : added.map(normalizePrompt),
  );

  async function addWording(text: string) {
    if (!testCase) return;
    setBusy(text);
    setError(null);
    try {
      const variants = caseVariants(testCase);
      if (!variants.some((item) => normalizePrompt(item) === normalizePrompt(text))) {
        await patchTestCase(testCase.id, { variantsJson: JSON.stringify([...variants, text]) });
      }
      setAdded((current) => [...current, text]);
      await onRefresh();
    } catch {
      setError('The wording could not be saved. Check your app permissions, then retry.');
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="relative overflow-hidden rounded-2xl border border-primary/30 bg-primary/5 p-400">
      <p className="flex items-center gap-200 text-200 leading-200 font-semibold uppercase tracking-widest text-primary">
        <Sparkles className="icon-size-200" aria-hidden="true" /> How to make this pass
      </p>
      <p className="mt-200 text-400 leading-500 font-semibold">{advice.headline}</p>

      {advice.suggestions.length > 0 ? (
        <div className="mt-400 grid gap-300 md:grid-cols-2">
          {advice.suggestions.map((suggestion) => {
            const exists = known.has(normalizePrompt(suggestion.prompt));
            return (
              <div key={suggestion.prompt} className="flex min-w-0 flex-col rounded-xl border border-border bg-card p-400 shadow-2">
                <p className="text-200 leading-200 font-semibold uppercase tracking-wider text-muted-foreground">{suggestion.title}</p>
                <p className="mt-200 text-400 leading-500 font-semibold">“{suggestion.prompt}”</p>
                <p className="mt-200 flex-1 text-300 leading-400 text-muted-foreground">{suggestion.why}</p>
                <div className="mt-300 flex flex-wrap gap-200">
                  <CopyButton text={suggestion.prompt} />
                  {testCase ? (
                    <button
                      type="button"
                      disabled={exists || busy !== null}
                      onClick={() => void addWording(suggestion.prompt)}
                      className={buttonClass(exists ? 'ghost' : 'primary', 'sm')}
                    >
                      {exists ? <Check className="icon-size-100" aria-hidden="true" /> : <Plus className="icon-size-100" aria-hidden="true" />}
                      {busy === suggestion.prompt ? 'Saving…' : exists ? 'In the test case' : 'Add as wording'}
                    </button>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      ) : null}

      {advice.modelTip ? (
        <div className="mt-400 rounded-xl border border-dashed border-primary/40 bg-card p-400">
          <p className="flex items-center gap-200 text-200 leading-200 font-semibold uppercase tracking-wider text-muted-foreground">
            <Lightbulb className="icon-size-200 text-warning" aria-hidden="true" />
            Or fix it in the model · {tipArea[advice.modelTip.area]}
          </p>
          <p className="mt-200 text-300 leading-400">{advice.modelTip.text}</p>
          <div className="mt-300"><CopyButton text={advice.modelTip.text} label="Copy for Prep data for AI" /></div>
        </div>
      ) : null}

      <div className="mt-400 flex flex-wrap items-center gap-300 border-t border-primary/20 pt-400">
        <RetestButton retest={retest} targetName={targetName} variant="primary" />
        <p className="text-200 leading-300 text-muted-foreground">
          A re-test asks every wording of this case again, including any you just added.
        </p>
      </div>
      {error ? <div className="mt-300"><ErrorState message={error} /></div> : null}
    </div>
  );
}
