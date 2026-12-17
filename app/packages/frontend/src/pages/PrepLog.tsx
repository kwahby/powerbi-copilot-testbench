import { useState, type FormEvent } from 'react';
import { ArrowRight, Plus, Trash2 } from 'lucide-react';

import { Card, ModelChip, PageHeader } from '@/components/bench-ui';
import { ConfirmDelete, EmptyState } from '@/components/states';
import { addPrepChange, deletePrepChange, type ProjectData } from '@/lib/bench-data';
import { dateValue, formatDate, formatRate, targetLabel, type ModelLabels } from '@/lib/format';
import type { OpenRun } from '@/lib/routes';
import { buildRunFacts, type RunFacts } from '@/lib/runs';
import { buttonClass, focusRing, inputClass } from '@/lib/ui';
import type { PrepChangeRecord } from '@rayfin-app/shared';
import { ChangeBadge, Field, RunSelect } from './shared';

const areaLabels: Record<PrepChangeRecord['area'], string> = {
  schema: 'AI data schema',
  'verified answer': 'Verified answer',
  instruction: 'AI instruction',
  description: 'Description',
  model: 'Model change',
};

export function PrepLogPage({ data, onRefresh, onOpenRun }: { data: ProjectData; onRefresh(): Promise<void>; onOpenRun: OpenRun }) {
  const { project } = data;
  const [area, setArea] = useState<PrepChangeRecord['area']>('description');
  const [description, setDescription] = useState('');
  const [runIdBefore, setRunIdBefore] = useState('');
  const [runIdAfter, setRunIdAfter] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      await addPrepChange({
        projectId: project.id,
        area,
        description: description.trim(),
        runIdBefore: runIdBefore || null,
        runIdAfter: runIdAfter || null,
      });
      setDescription('');
      setRunIdBefore('');
      setRunIdAfter('');
      await onRefresh();
      setSaved(true);
    } catch {
      setError('The change could not be saved. Check your sign-in and data permissions, then retry.');
    } finally {
      setSaving(false);
    }
  }

  const facts = buildRunFacts(data);
  const factsById = new Map(facts.map((item) => [item.run.runId, item]));
  const changes = [...data.changes].sort((a, b) => dateValue(b.changedAt) - dateValue(a.changedAt));
  const runs = facts.filter((item) => item.run.status !== 'running').map((item) => item.run);

  return (
    <div className="space-y-600">
      <PageHeader
        eyebrow="Experiment log"
        title="Prep log"
        description={`Record one Prep data for AI change at a time on ${project.candidateLabel} and link the runs before and after it, so every score change has a cause.`}
      />
      <Card className="p-600">
        <form onSubmit={(event) => void submit(event)} className="grid gap-400 lg:grid-cols-3">
          <Field label="What changed" className="lg:col-span-2">
            <input
              required
              maxLength={2000}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="For example: added a description to Net Revenue"
              className={inputClass}
            />
          </Field>
          <Field label="Area">
            <select value={area} onChange={(event) => setArea(event.target.value as PrepChangeRecord['area'])} className={inputClass}>
              {(Object.keys(areaLabels) as Array<PrepChangeRecord['area']>).map((key) => (
                <option key={key} value={key}>
                  {areaLabels[key]}
                </option>
              ))}
            </select>
          </Field>
          <RunSelect label="Run before the change" runs={runs} labels={project} value={runIdBefore} onChange={setRunIdBefore} emptyLabel="Not linked" />
          <RunSelect label="Run after the change" runs={runs} labels={project} value={runIdAfter} onChange={setRunIdAfter} emptyLabel="Not linked" />
          <div className="flex flex-wrap items-end justify-between gap-300">
            {error ? (
              <p role="alert" className="text-200 leading-300 text-danger">
                {error}
              </p>
            ) : saved ? (
              <p role="status" className="text-300 font-semibold text-success">
                Change recorded.
              </p>
            ) : (
              <span />
            )}
            <button type="submit" disabled={saving || !description.trim()} className={buttonClass('primary')}>
              <Plus className="icon-size-200" aria-hidden="true" /> {saving ? 'Saving…' : 'Log change'}
            </button>
          </div>
        </form>
      </Card>
      {changes.length === 0 ? (
        <EmptyState
          title="No changes logged"
          hint="Change one thing in Prep data for AI, run the tests again, and log it here to see what each change does."
        />
      ) : (
        <ol className="relative space-y-400 border-l-2 border-border pl-600">
          {changes.map((change) => (
            <ChangeItem
              key={change.id}
              change={change}
              labels={project}
              before={change.runIdBefore ? factsById.get(change.runIdBefore) : undefined}
              after={change.runIdAfter ? factsById.get(change.runIdAfter) : undefined}
              onRefresh={onRefresh}
              onOpenRun={onOpenRun}
            />
          ))}
        </ol>
      )}
    </div>
  );
}

function ChangeItem({
  change,
  labels,
  before,
  after,
  onRefresh,
  onOpenRun,
}: {
  change: PrepChangeRecord;
  labels: ModelLabels;
  before: RunFacts | undefined;
  after: RunFacts | undefined;
  onRefresh(): Promise<void>;
  onOpenRun: OpenRun;
}) {
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    setDeleting(true);
    setError(null);
    try {
      await deletePrepChange(change.id);
      await onRefresh();
    } catch {
      setError('The change could not be deleted. Retry in a moment.');
      setDeleting(false);
    }
  }

  return (
    <li className="relative">
      <span aria-hidden="true" className="absolute top-500 -left-800 size-400 rounded-full border-4 border-background bg-primary" />
      <Card className="p-500">
        <div className="flex flex-wrap items-center justify-between gap-200">
          <span className="rounded-full bg-primary/10 px-300 py-100 text-200 leading-200 font-semibold text-primary">
            {areaLabels[change.area] ?? change.area}
          </span>
          <span className="flex items-center gap-200">
            <time className="text-200 leading-200 text-muted-foreground">{formatDate(change.changedAt)}</time>
            <button type="button" aria-label="Delete this change" title="Delete" onClick={() => setConfirming(true)} className={buttonClass('ghost', 'sm')}>
              <Trash2 className="icon-size-200 text-danger" aria-hidden="true" />
            </button>
          </span>
        </div>
        <p className="mt-300 text-400 leading-500">{change.description}</p>
        <div className="mt-300 flex flex-wrap items-center gap-300 text-200 leading-300 text-muted-foreground">
          <LinkedRun label="Before" labels={labels} runId={change.runIdBefore} facts={before} onOpenRun={onOpenRun} />
          <ArrowRight className="icon-size-200" aria-hidden="true" />
          <LinkedRun label="After" labels={labels} runId={change.runIdAfter} facts={after} onOpenRun={onOpenRun} />
          {before && after ? <ChangeBadge before={before.summary.rate} after={after.summary.rate} /> : null}
        </div>
        {confirming ? (
          <div className="mt-300">
            <ConfirmDelete label="this log entry" pending={deleting} onCancel={() => setConfirming(false)} onConfirm={() => void remove()} />
          </div>
        ) : null}
        {error ? (
          <p role="alert" className="mt-200 text-300 font-semibold text-danger">
            {error}
          </p>
        ) : null}
      </Card>
    </li>
  );
}

function LinkedRun({
  label,
  labels,
  runId,
  facts,
  onOpenRun,
}: {
  label: string;
  labels: ModelLabels;
  runId: string | null | undefined;
  facts: RunFacts | undefined;
  onOpenRun: OpenRun;
}) {
  if (!runId) return <span>{label}: not linked</span>;
  if (!facts) {
    return (
      <span>
        {label}: <span className="font-mono">{runId}</span>
      </span>
    );
  }
  return (
    <button
      type="button"
      onClick={() => onOpenRun(facts.run.runId)}
      className={`inline-flex items-center gap-200 rounded-full px-100 hover:underline ${focusRing}`}
    >
      {label}:
      <ModelChip target={facts.run.target} label={targetLabel(labels, facts.run.target)} />
      <span className="font-semibold text-foreground">{facts.run.note || 'Test run'}</span>
      <span className="font-numeric font-bold text-foreground tabular-nums">{formatRate(facts.summary.rate)}</span>
    </button>
  );
}
