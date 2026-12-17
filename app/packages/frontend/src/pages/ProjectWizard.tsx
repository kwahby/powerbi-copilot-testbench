import { useEffect, useState, type ReactNode } from 'react';
import { Check, Database, FolderOpen, Info, LoaderCircle, RefreshCw, Search } from 'lucide-react';
import { clsx } from 'clsx';

import { ModelChip } from '@/components/bench-ui';
import {
  createProject,
  loadCatalog,
  loadLatestCatalogRequest,
  queueCatalogRefresh,
  updateProject,
  type ProjectInput,
} from '@/lib/bench-data';
import { dateValue, formatDate, fromPercentInput, toPercentInput } from '@/lib/format';
import type { RunnerState } from '@/lib/live';
import { isActiveRequest } from '@/lib/runs';
import { buttonClass, inputClass } from '@/lib/ui';
import type { CatalogModelRecord, ProjectRecord, RunRequestRecord } from '@rayfin-app/shared';
import { ChoiceCard, Field, Modal, QueuedHint } from './shared';

type Step = 1 | 2 | 3;

interface CatalogModel {
  modelId: string;
  modelName: string;
}

interface Workspace {
  id: string;
  name: string;
  models: CatalogModel[];
}

const steps: Array<{ step: Step; title: string }> = [
  { step: 1, title: 'Workspace' },
  { step: 2, title: 'Models' },
  { step: 3, title: 'Details' },
];

/** Groups the catalog by workspace. The project's own models are kept even if the catalog no longer lists them. */
function groupWorkspaces(catalog: CatalogModelRecord[], project: ProjectRecord | undefined): Workspace[] {
  const rows: Array<Pick<CatalogModelRecord, 'workspaceId' | 'workspaceName' | 'modelId' | 'modelName'>> = [...catalog];
  if (project) {
    rows.push(
      { workspaceId: project.workspaceId, workspaceName: project.workspaceName, modelId: project.baselineModelId, modelName: project.baselineModelName },
      { workspaceId: project.workspaceId, workspaceName: project.workspaceName, modelId: project.candidateModelId, modelName: project.candidateModelName },
    );
  }
  const byId = new Map<string, Workspace>();
  for (const row of rows) {
    if (!row.workspaceId || !row.modelId) continue;
    let workspace = byId.get(row.workspaceId);
    if (!workspace) {
      workspace = { id: row.workspaceId, name: row.workspaceName || row.workspaceId, models: [] };
      byId.set(row.workspaceId, workspace);
    }
    if (!workspace.models.some((model) => model.modelId === row.modelId)) {
      workspace.models.push({ modelId: row.modelId, modelName: row.modelName || row.modelId });
    }
  }
  const list = [...byId.values()];
  for (const workspace of list) workspace.models.sort((a, b) => a.modelName.localeCompare(b.modelName));
  return list.sort((a, b) => a.name.localeCompare(b.name));
}

function parseRuns(value: string): number {
  const number = Number(value);
  return Number.isInteger(number) ? number : Number.NaN;
}

/** Create a project (no `project`) or edit one. Three steps: workspace, models, details. */
export function ProjectWizard({
  project,
  runner,
  onClose,
  onSaved,
}: {
  project?: ProjectRecord;
  runner: RunnerState;
  onClose(): void;
  onSaved(projectId: string, schemaQueued: boolean): void;
}) {
  const editing = Boolean(project);
  const [step, setStep] = useState<Step>(1);
  const [showErrors, setShowErrors] = useState(false);

  const [catalog, setCatalog] = useState<CatalogModelRecord[] | null>(null);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [catalogRequest, setCatalogRequest] = useState<RunRequestRecord | null>(null);
  const [catalogReload, setCatalogReload] = useState(0);
  const [queueing, setQueueing] = useState(false);
  const [workspaceSearch, setWorkspaceSearch] = useState('');

  const [workspaceId, setWorkspaceId] = useState(project?.workspaceId ?? '');
  const [baselineId, setBaselineId] = useState(project?.baselineModelId ?? '');
  const [candidateId, setCandidateId] = useState(project?.candidateModelId ?? '');
  const [baselineLabel, setBaselineLabel] = useState(project?.baselineLabel ?? 'Baseline');
  const [candidateLabel, setCandidateLabel] = useState(project?.candidateLabel ?? 'Tuned');
  const [name, setName] = useState(project?.name ?? '');
  const [nameTouched, setNameTouched] = useState(editing);
  const [description, setDescription] = useState(project?.description ?? '');
  const [runs, setRuns] = useState(String(project?.defaultRuns ?? 3));
  const [tolerance, setTolerance] = useState(toPercentInput(project?.defaultTolerancePct ?? 0.01));
  const [threshold, setThreshold] = useState(toPercentInput(project?.defaultPassThreshold ?? 0.67));
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [models, request] = await Promise.all([loadCatalog(), loadLatestCatalogRequest()]);
        if (!active) return;
        setCatalog(models);
        setCatalogRequest(request);
        setCatalogError(null);
      } catch {
        if (!active) return;
        setCatalog((current) => current ?? []);
        setCatalogError('The workspace list could not be loaded. Check your sign-in, then retry.');
      }
    })();
    return () => {
      active = false;
    };
  }, [catalogReload]);

  const requestActive = catalogRequest ? isActiveRequest(catalogRequest) : false;
  const requestId = catalogRequest?.id ?? null;
  useEffect(() => {
    if (!requestActive || !requestId) return;
    let active = true;
    const timer = window.setInterval(() => {
      void (async () => {
        try {
          const latest = await loadLatestCatalogRequest();
          if (!active) return;
          if (latest && latest.id === requestId && !isActiveRequest(latest)) setCatalogReload((value) => value + 1);
          else setCatalogRequest(latest);
        } catch {
          // Keep polling; a later tick may succeed.
        }
      })();
    }, 4000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [requestActive, requestId]);

  async function refreshCatalog() {
    setQueueing(true);
    setCatalogError(null);
    try {
      await queueCatalogRefresh();
      const latest = await loadLatestCatalogRequest();
      setCatalogRequest(latest);
    } catch {
      setCatalogError('The request could not be queued. Check your app permissions, then retry.');
    } finally {
      setQueueing(false);
    }
  }

  const workspaces = groupWorkspaces(catalog ?? [], project);
  const workspace = workspaces.find((item) => item.id === workspaceId);
  const models = workspace?.models ?? [];
  const baselineModel = models.find((model) => model.modelId === baselineId);
  const candidateModel = models.find((model) => model.modelId === candidateId);
  const refreshedAt = (catalog ?? []).reduce<Date | string | null>(
    (latest, row) => (dateValue(row.refreshedAt) > dateValue(latest) ? row.refreshedAt : latest),
    null,
  );
  const effectiveName = nameTouched ? name : baselineModel ? `${baselineModel.modelName} test` : '';

  const runsValue = parseRuns(runs);
  const toleranceValue = fromPercentInput(tolerance);
  const thresholdValue = fromPercentInput(threshold);

  const errors = {
    workspace: workspace ? null : 'Choose a workspace.',
    baseline: baselineModel ? null : 'Choose the main model.',
    candidate: candidateModel
      ? candidateModel.modelId === baselineId
        ? 'Choose a different model to compare with.'
        : null
      : 'Choose the model to compare with.',
    baselineLabel: baselineLabel.trim() ? null : 'Give the main model a short label.',
    candidateLabel: candidateLabel.trim()
      ? candidateLabel.trim().toLowerCase() === baselineLabel.trim().toLowerCase()
        ? 'Use a different label from the main model.'
        : null
      : 'Give the comparison model a short label.',
    name: effectiveName.trim() ? null : 'Give the project a name.',
    runs: Number.isInteger(runsValue) && runsValue >= 1 && runsValue <= 20 ? null : 'Use a whole number from 1 to 20.',
    tolerance: Number.isFinite(toleranceValue) && toleranceValue >= 0 && toleranceValue <= 1 ? null : 'Use a percentage from 0 to 100.',
    threshold: Number.isFinite(thresholdValue) && thresholdValue > 0 && thresholdValue <= 1 ? null : 'Use a percentage above 0 and up to 100.',
  };
  const stepValid: Record<Step, boolean> = {
    1: !errors.workspace,
    2: !errors.baseline && !errors.candidate && !errors.baselineLabel && !errors.candidateLabel,
    3: !errors.name && !errors.runs && !errors.tolerance && !errors.threshold,
  };
  const shown = (message: string | null) => (showErrors ? message : null);

  function goTo(next: Step) {
    if (next > step) {
      for (let check = step; check < next; check += 1) {
        if (!stepValid[check as Step]) {
          setStep(check as Step);
          setShowErrors(true);
          return;
        }
      }
    }
    setShowErrors(false);
    setStep(next);
  }

  function chooseWorkspace(id: string) {
    setWorkspaceId(id);
    const next = workspaces.find((item) => item.id === id)?.models ?? [];
    if (!next.some((model) => model.modelId === baselineId)) setBaselineId('');
    if (!next.some((model) => model.modelId === candidateId)) setCandidateId('');
  }

  async function save() {
    if (!stepValid[1] || !stepValid[2] || !stepValid[3] || !workspace || !baselineModel || !candidateModel) {
      setShowErrors(true);
      setStep(!stepValid[1] ? 1 : !stepValid[2] ? 2 : 3);
      return;
    }
    const input: ProjectInput = {
      name: effectiveName.trim(),
      description: description.trim() || null,
      workspaceId: workspace.id,
      workspaceName: workspace.name,
      baselineModelId: baselineModel.modelId,
      baselineModelName: baselineModel.modelName,
      baselineLabel: baselineLabel.trim(),
      candidateModelId: candidateModel.modelId,
      candidateModelName: candidateModel.modelName,
      candidateLabel: candidateLabel.trim(),
      defaultRuns: runsValue,
      defaultTolerancePct: toleranceValue,
      defaultPassThreshold: thresholdValue,
    };
    setSaving(true);
    setSaveError(null);
    try {
      if (project) {
        const { schemaQueued } = await updateProject(project, input);
        onSaved(project.id, schemaQueued);
      } else {
        const created = await createProject(input);
        onSaved(created.id, true);
      }
    } catch (error) {
      setSaveError(error instanceof Error && error.message ? error.message : 'The project could not be saved. Retry in a moment.');
      setSaving(false);
    }
  }

  const filteredWorkspaces = workspaceSearch.trim()
    ? workspaces.filter((item) =>
      `${item.name} ${item.models.map((model) => model.modelName).join(' ')}`.toLowerCase().includes(workspaceSearch.trim().toLowerCase()))
    : workspaces;

  const footer = (
    <div className="flex flex-wrap items-center justify-between gap-300">
      <div className="min-w-0 flex-1 text-200 leading-300">
        {saveError ? (
          <p role="alert" className="font-semibold text-danger">
            {saveError}
          </p>
        ) : (
          <p className="text-muted-foreground">Step {step} of 3</p>
        )}
      </div>
      <div className="flex flex-wrap gap-200">
        {step > 1 ? (
          <button type="button" onClick={() => goTo((step - 1) as Step)} className={buttonClass('ghost')}>
            Back
          </button>
        ) : (
          <button type="button" onClick={onClose} className={buttonClass('ghost')}>
            Cancel
          </button>
        )}
        {editing && step < 3 ? (
          <button type="button" disabled={saving} onClick={() => void save()} className={buttonClass('secondary')}>
            Save
          </button>
        ) : null}
        {step < 3 ? (
          <button type="button" onClick={() => goTo((step + 1) as Step)} className={buttonClass('primary')}>
            Next
          </button>
        ) : (
          <button type="button" disabled={saving} onClick={() => void save()} className={buttonClass('primary')}>
            {saving ? <LoaderCircle className="icon-size-200 animate-spin" aria-hidden="true" /> : <Check className="icon-size-200" aria-hidden="true" />}
            {saving ? 'Saving…' : editing ? 'Save changes' : 'Create project'}
          </button>
        )}
      </div>
    </div>
  );

  return (
    <Modal
      title={editing ? 'Edit project' : 'New project'}
      description={
        editing
          ? 'Change the models, labels or defaults. Changing a model re-reads its tables and measures.'
          : 'Pick a workspace and two semantic models to compare. You add test cases next.'
      }
      onClose={onClose}
      footer={footer}
    >
      <ol className="mb-600 grid grid-cols-3 gap-200" aria-label="Steps">
        {steps.map((item) => {
          const done = item.step < step;
          const current = item.step === step;
          return (
            <li key={item.step}>
              <button
                type="button"
                aria-current={current ? 'step' : undefined}
                onClick={() => goTo(item.step)}
                className={clsx(
                  'flex w-full items-center gap-200 rounded-2xl border px-300 py-200 text-left text-300 leading-300 font-semibold transition-colors',
                  current ? 'border-primary bg-primary/5 text-foreground' : 'border-border text-muted-foreground hover:bg-accent/50',
                )}
              >
                <span
                  aria-hidden="true"
                  className={clsx(
                    'flex size-600 shrink-0 items-center justify-center rounded-full text-200 font-bold',
                    done ? 'bg-success text-success-foreground' : current ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground',
                  )}
                >
                  {done ? <Check className="icon-size-100" /> : item.step}
                </span>
                {item.title}
              </button>
            </li>
          );
        })}
      </ol>

      {step === 1 ? (
        <section aria-label="Workspace" className="space-y-400">
          <div className="flex flex-wrap items-end justify-between gap-300">
            <div>
              <h3 className="text-400 leading-400 font-bold">Which workspace holds the models?</h3>
              <p className="mt-100 text-200 leading-300 text-muted-foreground">
                {refreshedAt ? `Workspaces the runner can access · list updated ${formatDate(refreshedAt)}` : 'Workspaces the runner can access.'}
              </p>
            </div>
            <button type="button" disabled={queueing || requestActive} onClick={() => void refreshCatalog()} className={buttonClass('secondary', 'sm')}>
              <RefreshCw className={clsx('icon-size-100', (queueing || requestActive) && 'animate-spin')} aria-hidden="true" /> Refresh list
            </button>
          </div>
          <CatalogStatus request={catalogRequest} runner={runner} error={catalogError} />
          {catalog === null ? (
            <div role="status" className="flex items-center gap-200 rounded-2xl border border-border p-500 text-300 text-muted-foreground">
              <LoaderCircle className="icon-size-200 animate-spin" aria-hidden="true" /> Loading workspaces…
            </div>
          ) : workspaces.length === 0 ? (
            <div className="rounded-3xl border border-dashed border-border bg-muted/30 p-600 text-center">
              <FolderOpen className="mx-auto icon-size-400 text-muted-foreground" aria-hidden="true" />
              <p className="mt-300 text-400 leading-400 font-bold">No workspaces listed yet</p>
              <p className="mx-auto mt-100 max-w-xl text-300 leading-400 text-muted-foreground">
                The runner notebook lists the workspaces and semantic models its owner can open. Select Refresh list to ask it; the list
                appears here when it is done.
              </p>
            </div>
          ) : (
            <>
              {workspaces.length > 6 ? (
                <label className="relative block">
                  <span className="sr-only">Search workspaces</span>
                  <Search className="pointer-events-none absolute top-1/2 left-300 icon-size-200 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                  <input
                    type="search"
                    value={workspaceSearch}
                    onChange={(event) => setWorkspaceSearch(event.target.value)}
                    placeholder="Search workspaces or models"
                    className={clsx(inputClass, 'pl-1000')}
                  />
                </label>
              ) : null}
              <div role="radiogroup" aria-label="Workspace" className="grid max-h-[26rem] gap-200 overflow-y-auto p-100 sm:grid-cols-2">
                {filteredWorkspaces.map((item) => (
                  <ChoiceCard
                    key={item.id}
                    name="workspace"
                    checked={item.id === workspaceId}
                    onSelect={() => chooseWorkspace(item.id)}
                    title={item.name}
                    detail={`${item.models.length} semantic ${item.models.length === 1 ? 'model' : 'models'} · ${item.models
                      .slice(0, 3)
                      .map((model) => model.modelName)
                      .join(', ')}${item.models.length > 3 ? '…' : ''}`}
                  />
                ))}
                {filteredWorkspaces.length === 0 ? (
                  <p className="p-400 text-300 text-muted-foreground sm:col-span-2">No workspace matches “{workspaceSearch}”.</p>
                ) : null}
              </div>
            </>
          )}
          {shown(errors.workspace) ? (
            <p role="alert" className="text-200 leading-300 font-semibold text-danger">
              {errors.workspace}
            </p>
          ) : null}
        </section>
      ) : null}

      {step === 2 ? (
        <section aria-label="Models" className="space-y-400">
          <div>
            <h3 className="text-400 leading-400 font-bold">Which two models should be compared?</h3>
            <p className="mt-100 text-200 leading-300 text-muted-foreground">
              In <span className="font-semibold text-foreground">{workspace?.name}</span>. Typically the main model as it is today, and a copy
              with Prep data for AI applied. The labels are shown everywhere in the app.
            </p>
          </div>
          {models.length < 2 ? (
            <p role="alert" className="rounded-2xl border border-warning/40 bg-warning/10 p-400 text-300 leading-400">
              This workspace has {models.length === 1 ? 'only one semantic model' : 'no semantic models'}. Choose a workspace with at least two,
              or refresh the list if a model was added recently.
            </p>
          ) : null}
          <div className="grid gap-400 md:grid-cols-2">
            <ModelColumn
              side="baseline"
              heading="Main model"
              hint="The model as it is today."
              label={baselineLabel}
              onLabel={setBaselineLabel}
              labelError={shown(errors.baselineLabel)}
              models={models}
              selected={baselineId}
              other={candidateId}
              onSelect={setBaselineId}
              error={shown(errors.baseline)}
            />
            <ModelColumn
              side="candidate"
              heading="Comparison model"
              hint="For example the copy with Prep data for AI."
              label={candidateLabel}
              onLabel={setCandidateLabel}
              labelError={shown(errors.candidateLabel)}
              models={models}
              selected={candidateId}
              other={baselineId}
              onSelect={setCandidateId}
              error={shown(errors.candidate)}
            />
          </div>
        </section>
      ) : null}

      {step === 3 ? (
        <section aria-label="Details" className="space-y-500">
          <div className="flex flex-wrap items-center gap-200 rounded-2xl bg-muted/50 px-400 py-300 text-300 leading-300">
            <Database className="icon-size-200 text-muted-foreground" aria-hidden="true" />
            <span className="font-semibold">{workspace?.name}</span>
            <span className="text-muted-foreground">·</span>
            <ModelChip target="baseline" label={baselineLabel.trim() || 'Main'} />
            <span className="truncate">{baselineModel?.modelName}</span>
            <span className="text-muted-foreground">vs</span>
            <ModelChip target="candidate" label={candidateLabel.trim() || 'Comparison'} />
            <span className="truncate">{candidateModel?.modelName}</span>
          </div>
          <div className="grid gap-400 md:grid-cols-2">
            <Field label="Project name" error={shown(errors.name)} className="md:col-span-2">
              <input
                value={effectiveName}
                maxLength={200}
                onChange={(event) => {
                  setNameTouched(true);
                  setName(event.target.value);
                }}
                className={inputClass}
              />
            </Field>
            <Field label="Description (optional)" className="md:col-span-2">
              <textarea
                rows={2}
                maxLength={2000}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder="What are you testing, and for whom?"
                className={inputClass}
              />
            </Field>
          </div>
          <div>
            <h3 className="text-300 leading-300 font-bold">Defaults for new test cases</h3>
            <p className="mt-100 text-200 leading-300 text-muted-foreground">Each test case can override these.</p>
            <div className="mt-300 grid gap-400 sm:grid-cols-3">
              <Field label="Runs per wording" hint="How often Copilot is asked each wording." error={shown(errors.runs)}>
                <input type="number" min={1} max={20} step={1} value={runs} onChange={(event) => setRuns(event.target.value)} className={inputClass} />
              </Field>
              <PercentField
                label="Number tolerance"
                hint="How far a number may be off and still count as correct."
                value={tolerance}
                onChange={setTolerance}
                error={shown(errors.tolerance)}
              />
              <PercentField
                label="Pass threshold"
                hint="Share of answers that must be correct for the case to pass."
                value={threshold}
                onChange={setThreshold}
                error={shown(errors.threshold)}
              />
            </div>
          </div>
          <Note>
            Tests run as the runner notebook's owner. Anyone who can open this app can run DAX through that account on the models listed here.
          </Note>
        </section>
      ) : null}
    </Modal>
  );
}

function Note({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-start gap-200 rounded-2xl border border-border bg-muted/40 px-400 py-300 text-200 leading-300 text-muted-foreground">
      <Info className="mt-100-nudge icon-size-200 shrink-0" aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}

function PercentField({
  label,
  hint,
  value,
  onChange,
  error,
}: {
  label: string;
  hint: string;
  value: string;
  onChange(value: string): void;
  error: string | null;
}) {
  return (
    <Field label={label} hint={hint} error={error}>
      <span className="relative block">
        <input inputMode="decimal" value={value} onChange={(event) => onChange(event.target.value)} className={clsx(inputClass, 'pr-800')} />
        <span aria-hidden="true" className="pointer-events-none absolute top-1/2 right-300 -translate-y-1/2 text-300 text-muted-foreground">
          %
        </span>
      </span>
    </Field>
  );
}

function ModelColumn({
  side,
  heading,
  hint,
  label,
  onLabel,
  labelError,
  models,
  selected,
  other,
  onSelect,
  error,
}: {
  side: 'baseline' | 'candidate';
  heading: string;
  hint: string;
  label: string;
  onLabel(value: string): void;
  labelError: string | null;
  models: CatalogModel[];
  selected: string;
  other: string;
  onSelect(modelId: string): void;
  error: string | null;
}) {
  return (
    <div className={clsx('space-y-300 rounded-3xl border p-400', side === 'baseline' ? 'border-baseline/40' : 'border-candidate/40')}>
      <div className="flex items-center justify-between gap-200">
        <div>
          <p className="text-300 leading-300 font-bold">{heading}</p>
          <p className="text-200 leading-300 text-muted-foreground">{hint}</p>
        </div>
        <ModelChip target={side} label={label.trim() || '…'} />
      </div>
      <Field label="Short label" error={labelError}>
        <input value={label} maxLength={40} onChange={(event) => onLabel(event.target.value)} className={inputClass} />
      </Field>
      <div role="radiogroup" aria-label={heading} className="max-h-72 space-y-200 overflow-y-auto p-100">
        {models.map((model) => (
          <ChoiceCard
            key={model.modelId}
            name={`model-${side}`}
            checked={model.modelId === selected}
            disabled={model.modelId === other}
            onSelect={() => onSelect(model.modelId)}
            title={model.modelName}
            detail={model.modelId === other ? 'Already chosen on the other side' : undefined}
          />
        ))}
      </div>
      {error ? (
        <p role="alert" className="text-200 leading-300 font-semibold text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function CatalogStatus({ request, runner, error }: { request: RunRequestRecord | null; runner: RunnerState; error: string | null }) {
  if (error) {
    return (
      <p role="alert" className="rounded-2xl border border-danger/40 bg-danger/10 px-400 py-300 text-300 leading-400 text-danger">
        {error}
      </p>
    );
  }
  if (!request) return null;
  if (isActiveRequest(request)) {
    return (
      <div role="status" className="space-y-100 rounded-2xl border border-primary/30 bg-primary/5 px-400 py-300">
        <p className="flex items-center gap-200 text-300 leading-400 font-semibold">
          <LoaderCircle className="icon-size-200 animate-spin text-primary" aria-hidden="true" />
          {request.status === 'running' ? 'The runner is listing workspaces…' : 'Waiting for the runner to list workspaces…'}
        </p>
        {request.status === 'queued' ? <QueuedHint runner={runner} /> : null}
      </div>
    );
  }
  if (request.status === 'failed') {
    return (
      <p role="alert" className="rounded-2xl border border-danger/40 bg-danger/10 px-400 py-300 text-300 leading-400">
        <span className="font-semibold text-danger">The last refresh failed.</span>{' '}
        <span className="break-words text-muted-foreground">{request.message || 'The runner could not list the workspaces.'}</span>
      </p>
    );
  }
  return null;
}
