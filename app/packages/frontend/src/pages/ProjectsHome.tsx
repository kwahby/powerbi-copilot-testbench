import { useEffect, useState } from 'react';
import { ArrowRight, BookOpen, FolderOpen, LoaderCircle, Plus, Sparkles, TriangleAlert } from 'lucide-react';
import { clsx } from 'clsx';

import { Card, ModelChip, ScoreRing } from '@/components/bench-ui';
import { createSampleProject, loadProjectSummary } from '@/lib/bench-data';
import { SAMPLE_TARGET } from '@/lib/sample';
import { formatDate, isTrue } from '@/lib/format';
import type { RunnerState } from '@/lib/live';
import { isActiveRequest, latestFullRate } from '@/lib/runs';
import { buttonClass } from '@/lib/ui';
import type { ProjectRecord, RunRequestRecord, Target, TestCaseRecord, TestRunRecord } from '@rayfin-app/shared';
import { ProjectWizard } from './ProjectWizard';

interface Summary {
  cases: TestCaseRecord[];
  runs: TestRunRecord[];
  requests: RunRequestRecord[];
}

export function ProjectsHome({
  projects,
  runner,
  version,
  onOpen,
}: {
  projects: ProjectRecord[];
  runner: RunnerState;
  /** Changes when background polling sees new runs or requests, so the cards reload. */
  version: number;
  onOpen(projectId: string): void;
}) {
  const [creating, setCreating] = useState(false);
  const [sampleBusy, setSampleBusy] = useState(false);
  const [sampleError, setSampleError] = useState<string | null>(null);
  const empty = projects.length === 0;

  async function createSample() {
    if (!SAMPLE_TARGET) return;
    setSampleBusy(true);
    setSampleError(null);
    try {
      const project = await createSampleProject(SAMPLE_TARGET);
      onOpen(project.id);
    } catch {
      setSampleError('The sample project could not be created. Check your sign-in and app permissions, then retry.');
      setSampleBusy(false);
    }
  }

  return (
    <div className="space-y-800">
      <section
        aria-labelledby="home-title"
        className="dark @container relative isolate overflow-hidden rounded-4xl bg-hero p-600 text-hero-foreground shadow-8 md:p-1000"
      >
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 bg-hero-glow" />
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 bg-dot-grid opacity-40" />
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 bg-scanlines" />
        <p className="text-200 leading-200 font-semibold tracking-widest text-hero-muted uppercase">Power BI Copilot · test bench</p>
        <h2 id="home-title" className="mt-300 max-w-3xl font-heading text-hero-800 leading-hero-800 font-bold tracking-tight @3xl:text-hero-900 @3xl:leading-hero-900">
          Does Copilot answer <span className="text-gradient-candidate">correctly</span>?
        </h2>
        <p className="mt-400 max-w-2xl text-400 leading-500 text-hero-muted">
          Ask Copilot the same business questions on two versions of a semantic model, check every answer against an expected DAX result, and see
          which version answers better.
        </p>
        <div className="mt-600 flex flex-wrap gap-300">
          <button type="button" onClick={() => setCreating(true)} className={buttonClass('hero')}>
            <Plus className="icon-size-200" aria-hidden="true" /> New project
          </button>
          {!empty && SAMPLE_TARGET ? (
            <button type="button" disabled={sampleBusy} onClick={() => void createSample()} className={buttonClass('heroGhost')}>
              {sampleBusy ? <LoaderCircle className="icon-size-200 animate-spin" aria-hidden="true" /> : <Sparkles className="icon-size-200" aria-hidden="true" />}
              {sampleBusy ? 'Creating the sample…' : 'Try the sample project'}
            </button>
          ) : null}
        </div>
        {!empty && sampleError ? (
          <p role="alert" className="mt-300 text-300 font-semibold text-danger">
            {sampleError}
          </p>
        ) : null}
      </section>

      {empty && SAMPLE_TARGET ? (
        <SampleCard busy={sampleBusy} error={sampleError} onCreate={() => void createSample()} onNew={() => setCreating(true)} />
      ) : empty ? (
        <StartCard onNew={() => setCreating(true)} />
      ) : (
        <section aria-labelledby="projects-title" className="space-y-400">
          <div className="flex flex-wrap items-end justify-between gap-300">
            <div>
              <h2 id="projects-title" className="font-heading text-600 leading-600 font-bold tracking-tight">
                Projects
              </h2>
              <p className="mt-100 text-300 leading-400 text-muted-foreground">Each project compares two semantic models with its own test cases.</p>
            </div>
          </div>
          <ul className="grid gap-400 md:grid-cols-2 2xl:grid-cols-3">
            {projects.map((project) => (
              <li key={project.id}>
                <ProjectCard project={project} version={version} onOpen={() => onOpen(project.id)} />
              </li>
            ))}
          </ul>
        </section>
      )}

      {creating ? (
        <ProjectWizard
          runner={runner}
          onClose={() => setCreating(false)}
          onSaved={(projectId) => {
            setCreating(false);
            onOpen(projectId);
          }}
        />
      ) : null}
    </div>
  );
}

function StartCard({ onNew }: { onNew(): void }) {
  return (
    <Card className="relative overflow-hidden border-primary/40 p-600 md:p-800">
      <div className="relative grid gap-600 md:grid-cols-[1fr_auto] md:items-center">
        <div>
          <h2 className="font-heading text-600 leading-600 font-bold tracking-tight">Create your first project</h2>
          <p className="mt-200 max-w-2xl text-300 leading-500 text-muted-foreground">
            A project compares two versions of a semantic model, for example your current model and a copy with Prep data for AI. Pick the two
            models, add test cases with expected DAX answers, and run both.
          </p>
        </div>
        <button type="button" onClick={onNew} className={buttonClass('primary')}>
          <Plus className="icon-size-200" aria-hidden="true" /> New project
        </button>
      </div>
    </Card>
  );
}

function SampleCard({
  busy,
  error,
  onCreate,
  onNew,
}: {
  busy: boolean;
  error: string | null;
  onCreate(): void;
  onNew(): void;
}) {
  return (
    <Card className="relative overflow-hidden border-primary/40 p-600 md:p-800">
      <div aria-hidden="true" className="pointer-events-none absolute -top-1/2 -right-1/4 size-[28rem] rounded-full bg-primary/10 blur-3xl" />
      <div className="relative grid gap-600 md:grid-cols-[1fr_auto] md:items-center">
        <div>
          <p className="inline-flex items-center gap-200 rounded-full bg-primary/10 px-300 py-100 text-200 leading-200 font-semibold text-primary">
            <Sparkles className="icon-size-100" aria-hidden="true" /> Start here
          </p>
          <h2 className="mt-300 font-heading text-600 leading-600 font-bold tracking-tight">Try the sample project</h2>
          <p className="mt-200 max-w-2xl text-300 leading-500 text-muted-foreground">
            Creates a ready-made project with eight test cases on the Contoso Media sample models: the plain model against a copy with Prep data for
            AI. The runner then checks the expected answers, and you can run both models right away.
          </p>
          <ol className="mt-400 grid gap-200 text-300 leading-400 sm:grid-cols-3">
            {['Test cases with expected DAX', 'Run both models', 'Compare the scores'].map((text, index) => (
              <li key={text} className="flex items-center gap-200">
                <span className="flex size-600 shrink-0 items-center justify-center rounded-full bg-muted font-numeric text-200 font-bold">{index + 1}</span>
                {text}
              </li>
            ))}
          </ol>
        </div>
        <div className="flex flex-col gap-200 md:items-end">
          <button type="button" disabled={busy} onClick={onCreate} className={buttonClass('primary')}>
            {busy ? <LoaderCircle className="icon-size-200 animate-spin" aria-hidden="true" /> : <Sparkles className="icon-size-200" aria-hidden="true" />}
            {busy ? 'Creating the sample…' : 'Create the sample project'}
          </button>
          <button type="button" onClick={onNew} className={buttonClass('ghost', 'sm')}>
            Or start with your own models
          </button>
        </div>
      </div>
      {busy ? (
        <p role="status" className="relative mt-400 text-200 leading-300 text-muted-foreground">
          Adding the project and its test cases. This takes a few seconds…
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="relative mt-400 text-300 font-semibold text-danger">
          {error}
        </p>
      ) : null}
    </Card>
  );
}

function SchemaStatus({ project }: { project: ProjectRecord }) {
  if (project.schemaStatus === 'ready') return null;
  const failed = project.schemaStatus === 'failed';
  return (
    <span
      title={failed ? project.schemaMessage || 'The tables and measures could not be read.' : 'The runner reads the tables and measures when it is awake.'}
      className={clsx(
        'inline-flex items-center gap-100 rounded-full px-200 py-100-nudge text-200 leading-200 font-semibold',
        failed ? 'bg-danger/10 text-danger' : 'bg-primary/10 text-primary',
      )}
    >
      {failed ? <TriangleAlert className="icon-size-100" aria-hidden="true" /> : <LoaderCircle className="icon-size-100 animate-spin" aria-hidden="true" />}
      {failed ? 'Tables not read' : 'Reading tables…'}
    </span>
  );
}

function SideScore({ project, side, summary }: { project: ProjectRecord; side: Target; summary: Summary | null }) {
  const run = summary ? latestFullRate(summary, side) : undefined;
  const label = side === 'baseline' ? project.baselineLabel : project.candidateLabel;
  const model = side === 'baseline' ? project.baselineModelName : project.candidateModelName;
  return (
    <div className="flex min-w-0 items-center gap-300">
      <ScoreRing rate={run?.passRate ?? null} label={`${label} latest full run`} size="sm" accent={side} />
      <div className="min-w-0">
        <ModelChip target={side} label={label} />
        <p className="mt-100 truncate text-200 leading-300 text-muted-foreground" title={model}>
          {model}
        </p>
        <p className="text-200 leading-300 text-muted-foreground">{run ? formatDate(run.startedAt) : summary ? 'No full run yet' : ' '}</p>
      </div>
    </div>
  );
}

function ProjectCard({ project, version, onOpen }: { project: ProjectRecord; version: number; onOpen(): void }) {
  const [summary, setSummary] = useState<Summary | null>(null);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const loaded = await loadProjectSummary(project.id);
        if (active) setSummary(loaded);
      } catch {
        // The card still shows the project; the numbers stay empty.
      }
    })();
    return () => {
      active = false;
    };
  }, [project.id, version]);

  const included = summary?.cases.filter((testCase) => isTrue(testCase.reviewed)).length ?? 0;
  const active = summary?.requests.filter(isActiveRequest).length ?? 0;

  return (
    <article
      className={clsx(
        'group relative flex h-full w-full flex-col rounded-3xl border border-border bg-card p-500 text-card-foreground shadow-2 transition-all',
        'hover:-translate-y-100-nudge hover:border-primary/50 hover:shadow-8',
      )}
    >
      <div className="flex w-full items-start justify-between gap-300">
        <div className="min-w-0">
          <h3 className="truncate text-500 leading-500 font-bold tracking-tight" title={project.name}>
            <button
              type="button"
              onClick={onOpen}
              className="text-left after:absolute after:inset-0 after:rounded-3xl focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring"
            >
              {project.name}
            </button>
          </h3>
          <p className="mt-100 flex items-center gap-100 truncate text-200 leading-300 text-muted-foreground">
            <FolderOpen className="icon-size-100 shrink-0" aria-hidden="true" /> {project.workspaceName}
          </p>
        </div>
        <ArrowRight className="mt-100 icon-size-200 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-100 group-hover:text-primary" aria-hidden="true" />
      </div>
      {project.description ? <p className="mt-300 line-clamp-2 text-300 leading-400 text-muted-foreground">{project.description}</p> : null}
      <div className="mt-400 grid w-full gap-300 sm:grid-cols-2">
        <SideScore project={project} side="baseline" summary={summary} />
        <SideScore project={project} side="candidate" summary={summary} />
      </div>
      <div aria-hidden="true" className="flex-1" />
      <div className="mt-400 flex w-full flex-wrap items-center gap-200 border-t border-border pt-300 text-200 leading-200 text-muted-foreground">
        <span className="inline-flex items-center gap-100 font-semibold text-foreground">
          <BookOpen className="icon-size-100" aria-hidden="true" />
          {summary ? `${summary.cases.length} test ${summary.cases.length === 1 ? 'case' : 'cases'}` : 'Loading…'}
        </span>
        {summary && included !== summary.cases.length ? <span>· {included} included in runs</span> : null}
        {active > 0 ? (
          <span className="inline-flex items-center gap-100 font-semibold text-foreground">
            <span aria-hidden="true" className="size-200 animate-blink rounded-full bg-live" /> {active} in queue
          </span>
        ) : null}
        <span className="ml-auto">
          <SchemaStatus project={project} />
        </span>
      </div>
    </article>
  );
}
