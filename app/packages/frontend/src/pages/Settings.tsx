import { useState, type ReactNode } from 'react';
import { Columns3, ExternalLink, Pencil, RefreshCw, Sigma, Table2, Trash2, TriangleAlert } from 'lucide-react';
import { clsx } from 'clsx';

import { Card, CopyButton, ModelChip, PageHeader, SectionHeading } from '@/components/bench-ui';
import { deleteProject, queueSchemaRefresh, type ProjectData } from '@/lib/bench-data';
import { formatDate, formatRate, targetLabel } from '@/lib/format';
import type { RunnerState } from '@/lib/live';
import { RUNNER_NOTEBOOK_NAME, RUNNER_NOTEBOOK_URL } from '@/lib/runner';
import { isActiveRequest } from '@/lib/runs';
import { buttonClass, inputClass } from '@/lib/ui';
import type { ModelFieldRecord, ProjectRecord, Target } from '@rayfin-app/shared';
import { Field, QueuedHint, SchemaBanner } from './shared';
import { ProjectWizard } from './ProjectWizard';

function schemaCounts(fields: ModelFieldRecord[], side: Target) {
  const own = fields.filter((field) => field.side === side);
  return {
    tables: new Set(own.map((field) => field.tableName)).size,
    columns: own.filter((field) => field.kind === 'column').length,
    measures: own.filter((field) => field.kind === 'measure').length,
  };
}

export function SettingsPage({
  data,
  runner,
  onRefresh,
  onDeleted,
}: {
  data: ProjectData;
  runner: RunnerState;
  onRefresh(): Promise<void>;
  onDeleted(): void;
}) {
  const { project } = data;
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  return (
    <div className="space-y-600">
      <PageHeader
        eyebrow="Project"
        title="Settings"
        description="The workspace, the two models and their labels, and the defaults for new test cases."
        action={
          <button type="button" onClick={() => setEditing(true)} className={buttonClass('primary')}>
            <Pencil className="icon-size-200" aria-hidden="true" /> Edit project
          </button>
        }
      />
      {notice ? (
        <p role="status" className="rounded-2xl border border-success/40 bg-success/10 px-400 py-300 text-300 leading-400 font-semibold">
          {notice}
        </p>
      ) : null}
      <ProjectCard project={project} onEdit={() => setEditing(true)} />
      <SchemaCard data={data} runner={runner} onRefresh={onRefresh} />
      <RunnerCard runner={runner} />
      <DangerZone project={project} onDeleted={onDeleted} />
      {editing ? (
        <ProjectWizard
          project={project}
          runner={runner}
          onClose={() => setEditing(false)}
          onSaved={(_id, schemaQueued) => {
            setEditing(false);
            setNotice(
              schemaQueued
                ? 'Saved. The models changed, so the runner reads their tables and measures again.'
                : 'Saved.',
            );
            void onRefresh();
          }}
        />
      ) : null}
    </div>
  );
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-200 leading-200 font-semibold uppercase tracking-wider text-muted-foreground">{label}</dt>
      <dd className="mt-100 text-300 leading-400 break-words">{children}</dd>
    </div>
  );
}

function ProjectCard({ project, onEdit }: { project: ProjectRecord; onEdit(): void }) {
  return (
    <Card className="p-600">
      <SectionHeading
        title={project.name}
        hint={project.description || 'No description.'}
        action={
          <button type="button" onClick={onEdit} className={buttonClass('secondary', 'sm')}>
            <Pencil className="icon-size-100" aria-hidden="true" /> Edit
          </button>
        }
      />
      <dl className="mt-500 grid gap-500 sm:grid-cols-2 lg:grid-cols-3">
        <Detail label="Workspace">{project.workspaceName}</Detail>
        <Detail label="Main model">
          <span className="flex flex-wrap items-center gap-200">
            <ModelChip target="baseline" label={project.baselineLabel} /> {project.baselineModelName}
          </span>
        </Detail>
        <Detail label="Comparison model">
          <span className="flex flex-wrap items-center gap-200">
            <ModelChip target="candidate" label={project.candidateLabel} /> {project.candidateModelName}
          </span>
        </Detail>
        <Detail label="Runs per wording">{project.defaultRuns}</Detail>
        <Detail label="Number tolerance">{formatRate(project.defaultTolerancePct)}</Detail>
        <Detail label="Pass threshold">{formatRate(project.defaultPassThreshold)}</Detail>
      </dl>
    </Card>
  );
}

function SchemaCard({ data, runner, onRefresh }: { data: ProjectData; runner: RunnerState; onRefresh(): Promise<void> }) {
  const { project, fields } = data;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const queued = data.requests.find((request) => request.kind === 'schema' && isActiveRequest(request));

  async function refresh() {
    setBusy(true);
    setError(null);
    try {
      await queueSchemaRefresh(project.id);
      await onRefresh();
    } catch {
      setError('The request could not be queued. Check your app permissions, then retry.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="space-y-400 p-600">
      <SectionHeading
        title="Tables and measures"
        hint={
          project.schemaRefreshedAt
            ? `Read from both models ${formatDate(project.schemaRefreshedAt)}. Used by the DAX helper in the test case editor.`
            : 'Used by the DAX helper in the test case editor.'
        }
        action={
          <button type="button" disabled={busy || Boolean(queued)} onClick={() => void refresh()} className={buttonClass('secondary', 'sm')}>
            <RefreshCw className={clsx('icon-size-100', (busy || queued) && 'animate-spin')} aria-hidden="true" /> Refresh tables and measures
          </button>
        }
      />
      <SchemaBanner project={project} onRefresh={onRefresh} />
      {queued?.status === 'queued' ? <QueuedHint runner={runner} /> : null}
      {error ? (
        <p role="alert" className="text-300 font-semibold text-danger">
          {error}
        </p>
      ) : null}
      <div className="grid gap-300 md:grid-cols-2">
        {(['baseline', 'candidate'] as const).map((side) => {
          const counts = schemaCounts(fields, side);
          return (
            <div key={side} className="rounded-2xl border border-border p-400">
              <p className="flex flex-wrap items-center gap-200 text-300 leading-300 font-semibold">
                <ModelChip target={side} label={targetLabel(project, side)} />
                <span className="truncate">{side === 'baseline' ? project.baselineModelName : project.candidateModelName}</span>
              </p>
              <dl className="mt-300 grid grid-cols-3 gap-200">
                <SchemaCount icon={Table2} label="Tables" value={counts.tables} />
                <SchemaCount icon={Columns3} label="Columns" value={counts.columns} />
                <SchemaCount icon={Sigma} label="Measures" value={counts.measures} />
              </dl>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

function SchemaCount({ icon: Icon, label, value }: { icon: typeof Table2; label: string; value: number }) {
  return (
    <div className="rounded-xl bg-muted/50 px-300 py-200">
      <dt className="flex items-center gap-100 text-200 leading-200 text-muted-foreground">
        <Icon className="icon-size-100" aria-hidden="true" /> {label}
      </dt>
      <dd className="mt-100 font-numeric text-500 leading-500 font-bold tabular-nums">{value}</dd>
    </div>
  );
}

function RunnerCard({ runner }: { runner: RunnerState }) {
  return (
    <Card className="space-y-300 p-600">
      <SectionHeading
        title="Runner notebook"
        hint="The browser cannot talk to Power BI. This Fabric notebook picks up queued work, asks Copilot, runs the DAX and writes the results back."
      />
      <div className="flex flex-wrap items-center gap-300">
        <code className="rounded-xl bg-muted px-300 py-200 font-mono text-300">{RUNNER_NOTEBOOK_NAME}</code>
        <CopyButton text={RUNNER_NOTEBOOK_NAME} label="Copy name" />
        {RUNNER_NOTEBOOK_URL ? (
          <a href={RUNNER_NOTEBOOK_URL} target="_blank" rel="noreferrer" className={buttonClass('secondary', 'sm')}>
            <ExternalLink className="icon-size-100" aria-hidden="true" /> Open in Fabric
          </a>
        ) : null}
      </div>
      <p className="text-300 leading-400">
        <span className="font-semibold">{runner.label}.</span> <span className="text-muted-foreground">{runner.hint}</span>
      </p>
      <p className="text-200 leading-300 text-muted-foreground">
        Tests run as the runner notebook's owner. Anyone who can open this app can run DAX through that account on the models listed here.
      </p>
    </Card>
  );
}

function DangerZone({ project, onDeleted }: { project: ProjectRecord; onDeleted(): void }) {
  const [confirmText, setConfirmText] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const matches = confirmText.trim() === project.name.trim();

  async function remove() {
    setDeleting(true);
    setError(null);
    try {
      await deleteProject(project.id);
      onDeleted();
    } catch {
      setError('The project could not be deleted. Retry in a moment.');
      setDeleting(false);
    }
  }

  return (
    <Card className="space-y-400 border-danger/40 p-600">
      <div className="flex items-start gap-300">
        <TriangleAlert className="mt-100-nudge icon-size-300 shrink-0 text-danger" aria-hidden="true" />
        <div>
          <h2 className="text-400 leading-400 font-bold">Delete project</h2>
          <p className="mt-100 text-300 leading-400 text-muted-foreground">
            Removes the project, its test cases and its Prep log. The runner then deletes its runs and results. This cannot be undone; export
            the test cases first if you may need them again.
          </p>
        </div>
      </div>
      <form
        className="flex flex-wrap items-end gap-300"
        onSubmit={(event) => {
          event.preventDefault();
          if (matches) void remove();
        }}
      >
        <Field label={<>Type <span className="font-mono">{project.name}</span> to confirm</>} className="min-w-64 flex-1">
          <input value={confirmText} onChange={(event) => setConfirmText(event.target.value)} autoComplete="off" className={inputClass} />
        </Field>
        <button type="submit" disabled={!matches || deleting} className={buttonClass('danger')}>
          <Trash2 className="icon-size-200" aria-hidden="true" /> {deleting ? 'Deleting…' : 'Delete project'}
        </button>
      </form>
      {error ? (
        <p role="alert" className="text-300 font-semibold text-danger">
          {error}
        </p>
      ) : null}
    </Card>
  );
}
