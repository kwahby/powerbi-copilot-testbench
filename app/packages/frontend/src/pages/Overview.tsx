import {
  ArrowRight,
  CircleCheck,
  CircleDashed,
  GitCompareArrows,
  ListChecks,
  MessageSquareText,
  Play,
  ScanSearch,
  Trophy,
  type LucideIcon,
} from 'lucide-react';
import { clsx } from 'clsx';

import { Card, Led, ModelChip, OutcomeChip, RateBar, ScoreRing, SectionHeading, VerdictBadge } from '@/components/bench-ui';
import type { ProjectData } from '@/lib/bench-data';
import { caseTitle, formatPoints, formatRate, humanizeCategory, isTrue, modelName, targetLabel } from '@/lib/format';
import { answersNeeded, classifyResult, type AttemptGroup, type CaseSummary } from '@/lib/insights';
import type { Navigate, OpenRun, PageId } from '@/lib/routes';
import { buildRunFacts, caseMap, latestFullRun, latestRun, type RunFacts } from '@/lib/runs';
import { buttonClass, focusRing, variantLabel } from '@/lib/ui';
import type { ProjectRecord, Target } from '@rayfin-app/shared';
import { SchemaBanner } from './shared';

export function OverviewPage({
  data,
  onNavigate,
  onOpenRun,
  onRefresh,
}: {
  data: ProjectData;
  onNavigate: Navigate;
  onOpenRun: OpenRun;
  onRefresh(): Promise<void>;
}) {
  const { project } = data;
  const facts = buildRunFacts(data);
  const baseline = latestRun(facts, 'baseline');
  const candidate = latestRun(facts, 'candidate');
  return (
    <div className="space-y-1000">
      <SchemaBanner project={project} onRefresh={onRefresh} />
      <GettingStarted data={data} facts={facts} onNavigate={onNavigate} />
      <Scoreboard project={project} baseline={baseline} candidate={candidate} onNavigate={onNavigate} onOpenRun={onOpenRun} />
      {baseline || candidate ? (
        <>
          <CaseDuel project={project} baseline={baseline} candidate={candidate} onOpenRun={onOpenRun} />
          <NeedsAttention project={project} runs={[baseline, candidate]} onOpenRun={onOpenRun} />
        </>
      ) : null}
      <HowItWorks project={project} />
    </div>
  );
}

/* ------------------------------------------------------------ getting started */

function GettingStarted({ data, facts, onNavigate }: { data: ProjectData; facts: RunFacts[]; onNavigate: Navigate }) {
  const { project, cases } = data;
  const ranBoth = Boolean(latestFullRun(facts, 'baseline') && latestFullRun(facts, 'candidate'));
  const steps: Array<{ title: string; text: string; done: boolean; page: PageId; action: string }> = [
    {
      title: 'Add test cases',
      text: 'Write business questions with the DAX that returns the right answer, or import a JSON file. Expected answers are checked automatically.',
      done: cases.length > 0,
      page: 'cases',
      action: 'Open test cases',
    },
    {
      title: 'Run both models',
      text: `Ask Copilot every question on ${project.baselineLabel} and ${project.candidateLabel}.`,
      done: ranBoth,
      page: 'runs',
      action: 'Start a run',
    },
    {
      title: 'Compare',
      text: 'See which questions improved, which got worse and why.',
      done: ranBoth,
      page: 'compare',
      action: 'Compare',
    },
  ];
  if (steps.every((step) => step.done)) return null;
  const next = steps.findIndex((step) => !step.done);

  return (
    <section aria-labelledby="start-title" className="animate-rise space-y-400">
      <SectionHeading
        id="start-title"
        title="Getting started"
        hint={`${steps.filter((step) => step.done).length} of ${steps.length} steps done.`}
      />
      <ol className="grid gap-400 md:grid-cols-3">
        {steps.map((step, index) => (
          <li
            key={step.title}
            className={clsx(
              'flex flex-col rounded-3xl border bg-card p-500 shadow-2',
              index === next ? 'border-primary shadow-8' : 'border-border',
            )}
          >
            <div className="flex items-center gap-300">
              {step.done ? (
                <CircleCheck className="icon-size-300 shrink-0 text-success" aria-hidden="true" />
              ) : (
                <span
                  aria-hidden="true"
                  className={clsx(
                    'grid size-600 shrink-0 place-items-center rounded-full font-numeric text-200 font-bold',
                    index === next ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground',
                  )}
                >
                  {index + 1}
                </span>
              )}
              <h4 className="text-400 leading-400 font-bold">
                {step.title}
                <span className="sr-only">{step.done ? ' (done)' : ' (to do)'}</span>
              </h4>
            </div>
            <p className="mt-200 flex-1 text-300 leading-400 text-muted-foreground">{step.text}</p>
            {step.done ? null : (
              <button
                type="button"
                onClick={() => onNavigate(step.page)}
                className={clsx(buttonClass(index === next ? 'primary' : 'secondary', 'sm'), 'mt-400 self-start')}
              >
                {step.action} <ArrowRight className="icon-size-100" aria-hidden="true" />
              </button>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}

/* ----------------------------------------------------------------- scoreboard */

function scoreHeadline(project: ProjectRecord, baseline: RunFacts | undefined, candidate: RunFacts | undefined): string {
  const before = baseline?.summary.rate ?? null;
  const after = candidate?.summary.rate ?? null;
  if (before !== null && after !== null) {
    const delta = after - before;
    if (delta > 0.005) return `${project.candidateLabel} lifted Copilot from ${formatRate(before)} to ${formatRate(after)}`;
    if (delta < -0.005) return `${project.candidateLabel} scored lower than ${project.baselineLabel}: ${formatRate(after)} vs ${formatRate(before)}`;
    return `Both models answered ${formatRate(after)} correctly`;
  }
  if (before !== null) return `${project.baselineLabel} answered ${formatRate(before)} correctly. Run ${project.candidateLabel} to compare.`;
  if (after !== null) return `${project.candidateLabel} answered ${formatRate(after)} correctly. Run ${project.baselineLabel} to compare.`;
  return 'Ready for the first head-to-head run';
}

function Scoreboard({
  project,
  baseline,
  candidate,
  onNavigate,
  onOpenRun,
}: {
  project: ProjectRecord;
  baseline: RunFacts | undefined;
  candidate: RunFacts | undefined;
  onNavigate: Navigate;
  onOpenRun: OpenRun;
}) {
  const before = baseline?.summary.rate ?? null;
  const after = candidate?.summary.rate ?? null;
  const delta = before !== null && after !== null ? after - before : null;
  const problems = (facts: RunFacts | undefined) => (facts ? facts.summary.failed + facts.summary.errors : 0);
  const worst = [baseline, candidate]
    .filter((item): item is RunFacts => item !== undefined && problems(item) > 0)
    .sort((a, b) => problems(b) - problems(a))[0];
  const bothFull = Boolean(baseline?.isFull && candidate?.isFull);

  return (
    <section
      aria-labelledby="scoreboard-title"
      className="dark relative isolate animate-rise overflow-hidden rounded-4xl bg-hero text-hero-foreground shadow-16"
    >
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 bg-hero-glow" />
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 bg-dot-grid opacity-50" />
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 bg-scanlines" />
      <div className="p-600 md:p-1000">
        <p className="inline-flex items-center gap-200 rounded-full border border-hero-line bg-hero-foreground/5 px-300 py-100 text-200 leading-200 font-semibold uppercase tracking-widest text-hero-muted">
          <span aria-hidden="true" className="size-200 animate-blink rounded-full bg-live" />
          Scoreboard · {bothFull ? 'latest full runs' : 'latest runs'}
        </p>
        <h2 id="scoreboard-title" className="mt-400 max-w-4xl text-hero-900 leading-hero-900 font-bold tracking-tight">
          {scoreHeadline(project, baseline, candidate)}
        </h2>
        <p className="mt-300 max-w-3xl text-400 leading-500 text-hero-muted">
          The same business questions go to both models. Every Copilot answer is checked against the expected answer: the
          numbers must match, the column names don't have to.
        </p>

        <div className="mt-800 flex flex-col items-stretch gap-500 sm:flex-row">
          <ScoreSide project={project} facts={baseline} target="baseline" onOpenRun={onOpenRun} />
          <div className="flex flex-row items-center justify-center gap-300 sm:flex-col">
            <span className="grid size-1200 place-items-center rounded-full border border-hero-line bg-hero font-heading text-300 font-bold tracking-widest text-hero-muted">
              VS
            </span>
            {delta !== null ? (
              <span
                className={clsx(
                  'rounded-full px-300 py-100 font-numeric text-400 leading-400 font-bold tabular-nums',
                  delta > 0.005 ? 'bg-success/20 text-success' : delta < -0.005 ? 'bg-danger/20 text-danger' : 'bg-hero-foreground/10 text-hero-muted',
                )}
              >
                {formatPoints(delta)}
              </span>
            ) : null}
          </div>
          <ScoreSide project={project} facts={candidate} target="candidate" onOpenRun={onOpenRun} />
        </div>

        <div className="mt-800 flex flex-wrap gap-300">
          {worst ? (
            <button type="button" onClick={() => onOpenRun(worst.run.runId)} className={buttonClass('hero')}>
              <ScanSearch className="icon-size-200" aria-hidden="true" /> See what failed
            </button>
          ) : null}
          {baseline && candidate ? (
            <button type="button" onClick={() => onNavigate('compare')} className={buttonClass('heroGhost')}>
              <GitCompareArrows className="icon-size-200" aria-hidden="true" /> Compare side by side
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => onNavigate('runs')}
            className={buttonClass(worst || (baseline && candidate) ? 'heroGhost' : 'hero')}
          >
            <Play className="icon-size-200" aria-hidden="true" /> Start a run
          </button>
        </div>
      </div>
    </section>
  );
}

function ScoreSide({
  project,
  facts,
  target,
  onOpenRun,
}: {
  project: ProjectRecord;
  facts: RunFacts | undefined;
  target: Target;
  onOpenRun: OpenRun;
}) {
  const label = targetLabel(project, target);
  const subtitle = modelName(project, target);
  if (!facts) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-200 rounded-3xl border border-dashed border-hero-line p-600 text-center">
        <ModelChip target={target} label={label} onDark />
        <p className="text-400 leading-400 font-semibold">No run yet</p>
        <p className="max-w-full truncate text-300 leading-300 text-hero-muted" title={subtitle}>
          {subtitle}
        </p>
      </div>
    );
  }
  const { summary } = facts;
  return (
    <div
      className={clsx(
        'flex min-w-0 flex-1 flex-col items-center gap-400 rounded-3xl border bg-hero-foreground/5 p-500 text-center',
        target === 'candidate' ? 'border-hero-accent/40 shadow-glow' : 'border-hero-line',
      )}
    >
      <div className="flex max-w-full flex-col items-center gap-100">
        <ModelChip target={target} label={label} onDark />
        <p className="max-w-full truncate text-300 leading-300 text-hero-muted" title={subtitle}>
          {subtitle}
          {facts.isFull ? '' : ' · partial run'}
        </p>
      </div>
      <ScoreRing rate={summary.rate} label={`${label} score`} size="lg" accent={target} onDark />
      <div>
        <p className="font-numeric text-hero-700 leading-hero-700 font-bold tabular-nums">
          {summary.passed}
          <span className="text-500 text-hero-muted"> / {summary.attempted}</span>
        </p>
        <p className="text-200 leading-200 text-hero-muted">answers correct</p>
      </div>
      <p className={clsx('text-300 leading-300 font-semibold', summary.failingCases > 0 ? 'text-danger' : 'text-success')}>
        {summary.failingCases === 0 ? 'Every case passed' : `${summary.failingCases} of ${facts.caseCount} cases below pass mark`}
      </p>
      <button
        type="button"
        onClick={() => onOpenRun(facts.run.runId)}
        className="mt-auto inline-flex items-center gap-100 rounded-md text-300 font-semibold text-hero-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hero-accent"
      >
        Open answers <ArrowRight className="icon-size-200" aria-hidden="true" />
      </button>
    </div>
  );
}

/* ----------------------------------------------------------------- how it works */

function HowItWorks({ project }: { project: ProjectRecord }) {
  const steps: Array<{ icon: LucideIcon; title: string; text: string }> = [
    {
      icon: ListChecks,
      title: 'Define',
      text: 'Each test case is a business question, a few alternative wordings and a DAX query that returns the right answer.',
    },
    {
      icon: MessageSquareText,
      title: 'Ask',
      text: 'A Fabric notebook asks Power BI Copilot every question, in every wording, several times.',
    },
    {
      icon: ScanSearch,
      title: 'Check',
      text: "Copilot's query runs on the model and its numbers are compared with the expected answer. Values decide, not column names.",
    },
    {
      icon: GitCompareArrows,
      title: 'Compare',
      text: `The same questions run on ${project.baselineLabel} and ${project.candidateLabel}, so the effect of your changes is visible.`,
    },
  ];
  return (
    <section aria-labelledby="how-title" className="space-y-400">
      <SectionHeading id="how-title" title="How the test bench works" />
      <ol className="grid gap-400 md:grid-cols-2 xl:grid-cols-4">
        {steps.map(({ icon: Icon, title, text }, index) => (
          <li key={title} className="relative overflow-hidden rounded-3xl border border-border bg-card p-600 shadow-2">
            <span aria-hidden="true" className="absolute -top-200 right-400 font-numeric text-hero-1000 leading-hero-1000 font-bold text-primary/10">
              {index + 1}
            </span>
            <span className="grid size-1000 place-items-center rounded-xl bg-primary/10 text-primary">
              <Icon className="icon-size-300" aria-hidden="true" />
            </span>
            <h4 className="mt-400 text-500 leading-500 font-bold">{title}</h4>
            <p className="mt-200 text-300 leading-400 text-muted-foreground">{text}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

/* --------------------------------------------------------------------- duels */

function CaseDuel({
  project,
  baseline,
  candidate,
  onOpenRun,
}: {
  project: ProjectRecord;
  baseline: RunFacts | undefined;
  candidate: RunFacts | undefined;
  onOpenRun: OpenRun;
}) {
  const before = caseMap(baseline);
  const after = caseMap(candidate);
  const keys = [...new Set([...before.keys(), ...after.keys()])].sort((a, b) => {
    const rank = (key: string) => Math.min(before.get(key)?.rate ?? 1, after.get(key)?.rate ?? 1);
    return rank(a) - rank(b) || a.localeCompare(b);
  });

  return (
    <Card className="p-600">
      <SectionHeading
        title="Case by case"
        hint="Each bar is the share of correct answers and the tick is the pass mark. Select a bar to open those answers."
      />
      <ul className="mt-500 divide-y divide-border">
        {keys.map((key) => {
          const sample = before.get(key) ?? after.get(key);
          return (
            <li key={key} className="grid gap-300 py-400 md:grid-cols-3 md:items-center md:gap-600">
              <div className="min-w-0">
                <p className="line-clamp-2 text-400 leading-400 font-semibold" title={key}>
                  {caseTitle(key, sample?.testCase)}
                </p>
                <p className="mt-100 flex flex-wrap items-center gap-200 text-200 leading-200 text-muted-foreground">
                  {humanizeCategory(sample?.testCase?.category)}
                  {isTrue(sample?.testCase?.critical) ? <span className="font-semibold text-danger">Critical</span> : null}
                </p>
              </div>
              <div className="space-y-200 md:col-span-2">
                <DuelBar project={project} facts={baseline} item={before.get(key)} target="baseline" caseKey={key} onOpenRun={onOpenRun} />
                <DuelBar project={project} facts={candidate} item={after.get(key)} target="candidate" caseKey={key} onOpenRun={onOpenRun} />
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

function DuelBar({
  project,
  facts,
  item,
  target,
  caseKey,
  onOpenRun,
}: {
  project: ProjectRecord;
  facts: RunFacts | undefined;
  item: CaseSummary | undefined;
  target: Target;
  caseKey: string;
  onOpenRun: OpenRun;
}) {
  const label = targetLabel(project, target);
  if (!facts || !item) {
    return (
      <div className="flex items-center gap-300 px-200 text-200 leading-200 text-muted-foreground">
        <span className="w-1200 shrink-0 truncate font-semibold" title={label}>
          {label}
        </span>{' '}
        Not run
      </div>
    );
  }
  const needed = answersNeeded(item.threshold, item.attempted);
  const passRule = needed === null ? `pass mark ${formatRate(item.threshold)}` : `${needed} needed to pass`;
  return (
    <button
      type="button"
      onClick={() => onOpenRun(facts.run.runId, caseKey)}
      aria-label={`${label}: ${item.passed} of ${item.attempted} correct, ${passRule}. Open answers.`}
      className={clsx('group flex w-full items-center gap-300 rounded-lg px-200 py-100 text-left transition-colors hover:bg-accent', focusRing)}
    >
      <span
        title={label}
        className={clsx('w-1200 shrink-0 truncate text-200 leading-200 font-semibold', target === 'candidate' ? 'text-candidate' : 'text-baseline')}
      >
        {label}
      </span>
      <span className="flex-1">
        <RateBar rate={item.rate} threshold={item.threshold} accent={target} label={`${label} pass rate`} thick />
      </span>
      <span className="w-1200 shrink-0 text-right font-numeric tabular-nums">
        <span className="block text-300 leading-300 font-bold">
          {item.passed}/{item.attempted}
        </span>
        <span className="block text-100 leading-100 text-muted-foreground">{formatRate(item.rate)}</span>
      </span>
      <span className="w-1200 shrink-0">
        {item.verdict === 'failed' ? (
          <span
            title={needed === null ? `Pass mark ${formatRate(item.threshold)}` : `Needs ${needed} of ${item.attempted} to pass`}
            className="block text-center leading-none"
          >
            <span className="rounded-full bg-danger/10 px-200 py-100-nudge text-200 leading-200 font-semibold text-danger">Fail</span>
            {needed === null ? null : <span className="mt-100 block text-100 leading-100 text-muted-foreground">needs {needed}</span>}
          </span>
        ) : item.verdict === 'passed' ? (
          <CircleCheck className="icon-size-200 text-success" aria-hidden="true" />
        ) : (
          <CircleDashed className="icon-size-200 text-muted-foreground" aria-hidden="true" />
        )}
      </span>
      <ArrowRight className="icon-size-200 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" aria-hidden="true" />
    </button>
  );
}

function NeedsAttention({
  project,
  runs,
  onOpenRun,
}: {
  project: ProjectRecord;
  runs: Array<RunFacts | undefined>;
  onOpenRun: OpenRun;
}) {
  const order = { failed: 0, mixed: 1, error: 2 } as const;
  const items = runs
    .filter((item): item is RunFacts => item !== undefined)
    .flatMap((facts) =>
      facts.summary.cases.flatMap((item) =>
        item.groups
          .filter((group): group is AttemptGroup & { verdict: keyof typeof order } => group.verdict in order)
          .map((group) => ({ facts, item, group })),
      ),
    )
    .sort((a, b) => order[a.group.verdict] - order[b.group.verdict] || a.group.passed - b.group.passed);
  const shown = items.slice(0, 6);

  return (
    <section aria-labelledby="attention-title" className="space-y-400">
      <SectionHeading
        id="attention-title"
        title="Needs attention"
        hint={
          items.length === 0
            ? undefined
            : `${items.length} prompt ${items.length === 1 ? 'wording' : 'wordings'} with wrong answers in the latest runs${items.length > shown.length ? `; showing the ${shown.length} worst` : ''}.`
        }
      />
      {shown.length === 0 ? (
        <Card className="flex items-center gap-400 p-600">
          <span className="grid size-1200 shrink-0 place-items-center rounded-2xl bg-success/10 text-success">
            <Trophy className="icon-size-400" aria-hidden="true" />
          </span>
          <div>
            <p className="text-400 leading-400 font-semibold">All clear</p>
            <p className="mt-100 text-300 leading-400 text-muted-foreground">Every prompt wording in the latest runs met its pass mark.</p>
          </div>
        </Card>
      ) : (
        <ul className="grid gap-400 md:grid-cols-2 xl:grid-cols-3">
          {shown.map(({ facts, item, group }) => {
            const problem = group.attempts.find((attempt) => attempt.status !== 'passed');
            const outcome = problem ? classifyResult(problem).outcome : null;
            return (
              <li key={`${facts.run.runId}-${group.key}`} className="flex flex-col rounded-3xl border border-danger/30 bg-card p-500 shadow-2">
                <div className="flex flex-wrap items-center gap-200">
                  <ModelChip target={facts.run.target} label={targetLabel(project, facts.run.target)} />
                  <VerdictBadge verdict={group.verdict} label={`${group.passed}/${group.attempted} correct`} />
                </div>
                <p className="mt-300 line-clamp-1 text-200 leading-200 font-semibold uppercase tracking-wider text-muted-foreground">
                  {humanizeCategory(item.testCase?.category)} · {variantLabel(group.variantIndex)}
                </p>
                <p className="mt-100 flex-1 text-400 leading-500 font-medium">“{group.prompt}”</p>
                <div className="mt-300 flex items-center gap-100" aria-label="Answers">
                  {group.attempts.map((attempt) => (
                    <Led key={attempt.id} status={attempt.status} label={`Attempt ${attempt.runNo}: ${attempt.status}`} />
                  ))}
                </div>
                {outcome ? (
                  <div className="mt-300">
                    <OutcomeChip outcome={outcome} />
                  </div>
                ) : null}
                <button
                  type="button"
                  onClick={() => onOpenRun(facts.run.runId, item.caseKey)}
                  className={clsx(buttonClass('secondary', 'sm'), 'mt-400 self-start')}
                >
                  See why and how to fix <ArrowRight className="icon-size-100" aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
