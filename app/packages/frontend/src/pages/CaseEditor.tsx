import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  Columns3,
  LoaderCircle,
  Plus,
  ScanSearch,
  Search,
  Sigma,
  Sparkles,
  Table2,
  Wand2,
  X,
} from 'lucide-react';
import { clsx } from 'clsx';

import { StatusPill } from '@/components/bench-ui';
import {
  CaseFileError,
  createTestCase,
  loadRequest,
  parseValidation,
  parseValidationText,
  queueValidation,
  suggestMeasures,
  updateTestCase,
  type CaseInput,
  type ProjectData,
  type ValidationResult,
} from '@/lib/bench-data';
import { parseTextList } from '@/lib/case-file';
import { daxColumnRef, daxMeasureRef, fieldOfCaseError, insertAt, starterQuery, type CaseField } from '@/lib/dax';
import { formatDate, fromPercentInput, isTrue, targetLabel, toPercentInput } from '@/lib/format';
import type { RunnerState } from '@/lib/live';
import { buttonClass, focusRing, inputClass } from '@/lib/ui';
import { measureSuggestions } from '@/lib/validation';
import type { ModelFieldRecord, ProjectRecord, RunRequestRecord, Target, TestCaseRecord } from '@rayfin-app/shared';
import { Field, Modal, QueuedHint, SchemaBanner, Toggle, ValidationPreview } from './shared';

interface FormState {
  prompt: string;
  variants: string[];
  category: string;
  dax: string;
  measures: string[];
  measureDraft: string;
  runs: string;
  tolerance: string;
  threshold: string;
  critical: boolean;
  negative: boolean;
  excludedField: string;
  notes: string;
  reviewed: boolean;
}

interface CheckState {
  requestId: string;
  dax: string;
  status: RunRequestRecord['status'];
  result: ValidationResult | null;
  message: string | null;
  checkedAt: number | null;
  polls: number;
  /** The check updates the saved case, so the list must refresh when it finishes. */
  forCase: boolean;
}

type Errors = Partial<Record<CaseField | 'form', string>>;

function toForm(testCase: TestCaseRecord | null, project: ProjectRecord): FormState {
  return {
    prompt: testCase?.prompt ?? '',
    variants: testCase ? parseTextList(testCase.variantsJson) : [],
    category: testCase?.category ?? '',
    dax: testCase?.referenceDax ?? '',
    measures: testCase ? parseTextList(testCase.expectedMeasureJson) : [],
    measureDraft: '',
    runs: String(testCase?.runs ?? project.defaultRuns ?? 3),
    tolerance: toPercentInput(testCase?.tolerancePct ?? project.defaultTolerancePct ?? 0.01),
    threshold: toPercentInput(testCase?.passThreshold ?? project.defaultPassThreshold ?? 0.67),
    critical: testCase ? isTrue(testCase.critical) : false,
    negative: testCase ? isTrue(testCase.negative) : false,
    excludedField: testCase?.excludedField ?? '',
    notes: testCase?.notes ?? '',
    reviewed: testCase ? isTrue(testCase.reviewed) : true,
  };
}

function withDraftMeasure(form: FormState): string[] {
  const draft = form.measureDraft.trim();
  return draft && !form.measures.includes(draft) ? [...form.measures, draft] : form.measures;
}

function buildInput(form: FormState): { input: CaseInput } | { field: CaseField; error: string } {
  const runs = Number(form.runs);
  if (!Number.isInteger(runs) || runs < 1 || runs > 20) return { field: 'runs', error: 'Runs must be a whole number between 1 and 20.' };
  const tolerance = fromPercentInput(form.tolerance);
  if (!Number.isFinite(tolerance) || tolerance < 0 || tolerance > 1) return { field: 'tolerance', error: 'Tolerance must be between 0% and 100%.' };
  const threshold = fromPercentInput(form.threshold);
  if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1) return { field: 'threshold', error: 'Pass threshold must be between 0% and 100%.' };
  return {
    input: {
      category: form.category,
      prompt: form.prompt,
      variants: form.variants.map((item) => item.trim()).filter(Boolean),
      referenceDax: form.dax,
      expectedMeasures: withDraftMeasure(form),
      tolerancePct: tolerance,
      runs,
      passThreshold: threshold,
      critical: form.critical,
      negative: form.negative,
      reviewed: form.reviewed,
      excludedField: form.negative ? form.excludedField : null,
      notes: form.notes,
    },
  };
}

function sameForm(a: FormState, b: FormState): boolean {
  return JSON.stringify({ ...a, measureDraft: '' }) === JSON.stringify({ ...b, measureDraft: '' }) && !a.measureDraft.trim();
}

/** Create or edit one test case: question, wordings, expected-answer DAX with a schema helper, and scoring. */
export function CaseEditor({
  data,
  caseId: initialId,
  runner,
  onClose,
  onRefresh,
}: {
  data: ProjectData;
  caseId: string | null;
  runner: RunnerState;
  onClose(): void;
  onRefresh(): Promise<void>;
}) {
  const { project } = data;
  const [caseId, setCaseId] = useState<string | null>(initialId);
  const [created, setCreated] = useState<TestCaseRecord | null>(null);
  const current = (caseId ? data.cases.find((item) => item.id === caseId) : undefined) ?? (created?.id === caseId ? created : null);

  const [form, setForm] = useState<FormState>(() => toForm(data.cases.find((item) => item.id === initialId) ?? null, project));
  const [savedForm, setSavedForm] = useState<FormState>(form);
  const [errors, setErrors] = useState<Errors>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [check, setCheck] = useState<CheckState | null>(null);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [queueing, setQueueing] = useState(false);
  const [lastColumn, setLastColumn] = useState<{ table: string; name: string } | null>(null);
  const [lastMeasure, setLastMeasure] = useState<string | null>(null);
  const daxRef = useRef<HTMLTextAreaElement>(null);
  const caret = useRef<{ start: number; end: number } | null>(null);

  const categories = useMemo(() => [...new Set(data.cases.map((item) => item.category).filter(Boolean))].sort(), [data.cases]);
  const dirty = !sameForm(form, savedForm);

  function update<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((previous) => ({ ...previous, [key]: value }));
    setNotice(null);
    setConfirmClose(false);
  }

  useEffect(() => {
    if (!check || (check.status !== 'queued' && check.status !== 'running')) return;
    let cancelled = false;
    const { requestId, forCase } = check;
    const timer = window.setTimeout(async () => {
      try {
        const request = await loadRequest(requestId);
        if (cancelled) return;
        const finished = !request || (request.status !== 'queued' && request.status !== 'running');
        setCheck((previous) =>
          previous?.requestId !== requestId
            ? previous
            : request
              ? {
                  ...previous,
                  status: request.status,
                  result: parseValidation(request),
                  message: request.message ?? null,
                  checkedAt: Date.now(),
                  polls: previous.polls + 1,
                }
              : { ...previous, status: 'failed', message: 'The request no longer exists.', polls: previous.polls + 1 },
        );
        if (finished && forCase) await onRefresh();
      } catch {
        if (!cancelled) setCheck((previous) => (previous?.requestId === requestId ? { ...previous, polls: previous.polls + 1 } : previous));
      }
    }, 4000);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [check, onRefresh]);

  function requestClose() {
    if (dirty && !confirmClose) {
      setConfirmClose(true);
      return;
    }
    onClose();
  }

  function insertDax(text: string) {
    const element = daxRef.current;
    const selection = caret.current ?? { start: form.dax.length, end: form.dax.length };
    const next = insertAt(form.dax, text, selection.start, selection.end);
    caret.current = { start: next.caret, end: next.caret };
    update('dax', next.text);
    window.requestAnimationFrame(() => {
      element?.focus();
      element?.setSelectionRange(next.caret, next.caret);
    });
  }

  function pickField(field: ModelFieldRecord) {
    if (field.kind === 'measure') {
      setLastMeasure(field.name);
      insertDax(daxMeasureRef(field.name));
    } else {
      setLastColumn({ table: field.tableName, name: field.name });
      insertDax(daxColumnRef(field.tableName, field.name));
    }
  }

  function addStarter() {
    const template = starterQuery(lastColumn, lastMeasure);
    if (!form.dax.trim()) {
      caret.current = { start: template.length, end: template.length };
      update('dax', template);
      return;
    }
    insertDax(`\n${template}`);
  }

  function addMeasure(name: string) {
    const value = name.trim();
    if (!value) return;
    setForm((previous) => ({
      ...previous,
      measures: previous.measures.some((item) => item.toLowerCase() === value.toLowerCase()) ? previous.measures : [...previous.measures, value],
      measureDraft: '',
    }));
    setNotice(null);
  }

  function onMeasureKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter' || event.key === ',') {
      event.preventDefault();
      addMeasure(form.measureDraft);
    } else if (event.key === 'Backspace' && !form.measureDraft && form.measures.length > 0) {
      update('measures', form.measures.slice(0, -1));
    }
  }

  async function startCheck() {
    setCheckError(null);
    setQueueing(true);
    try {
      const dax = form.dax.trim();
      const forCase = current !== null && current.referenceDax.trim() === dax;
      const requestId = await queueValidation({ projectId: project.id, dax, testCaseId: forCase ? current.id : null });
      setCheck({ requestId, dax, status: 'queued', result: null, message: null, checkedAt: null, polls: 0, forCase });
    } catch (error) {
      setCheckError(error instanceof Error ? error.message : 'The check could not be queued.');
    } finally {
      setQueueing(false);
    }
  }

  async function save() {
    const parsed = buildInput(form);
    if ('error' in parsed) {
      setErrors({ [parsed.field]: parsed.error });
      return;
    }
    setSaving(true);
    setErrors({});
    setNotice(null);
    setConfirmClose(false);
    const formAtSave: FormState = { ...form, measures: parsed.input.expectedMeasures, measureDraft: '' };
    let saved: TestCaseRecord | null = current;
    let daxChanged = false;
    try {
      if (current) {
        daxChanged = current.referenceDax.trim() !== parsed.input.referenceDax.trim();
        await updateTestCase(current, parsed.input);
      } else {
        saved = await createTestCase(project.id, parsed.input, data.cases.map((item) => item.caseKey));
        setCreated(saved);
        setCaseId(saved.id);
      }
    } catch (error) {
      const message =
        error instanceof CaseFileError
          ? error.message
          : 'The test case could not be saved. Check your sign-in and data permissions, then retry.';
      const field = error instanceof CaseFileError ? fieldOfCaseError(message) : null;
      setErrors({ [field ?? 'form']: message });
      setSaving(false);
      return;
    }
    setForm(formAtSave);
    setSavedForm(formAtSave);
    let message = current ? 'Saved.' : 'Test case created.';
    if (saved && (!current || daxChanged)) {
      try {
        const dax = parsed.input.referenceDax.trim();
        const requestId = await queueValidation({ projectId: project.id, dax, testCaseId: saved.id });
        setCheck({ requestId, dax, status: 'queued', result: null, message: null, checkedAt: null, polls: 0, forCase: true });
        message += ' The expected answer is being checked on both models.';
      } catch (error) {
        message += ` The expected answer could not be checked: ${error instanceof Error ? error.message : 'unknown error'}`;
      }
    }
    setNotice(message);
    await onRefresh();
    setSaving(false);
  }

  const daxTrim = form.dax.trim();
  const stored = current && current.referenceDax.trim() === daxTrim ? parseValidationText(current.expectedPreview) : null;
  const shownResult = check?.status === 'done' ? check.result : !check ? stored : null;
  const suggestions = measureSuggestions(shownResult, form.measures, suggestMeasures);

  return (
    <Modal
      wide
      title={current ? 'Edit test case' : 'New test case'}
      description={
        current ? (
          <span>
            ID <span className="font-mono">{current.caseKey}</span>
          </span>
        ) : (
          'A business question, other ways people ask it, and the DAX query that returns the right answer.'
        )
      }
      onClose={requestClose}
      footer={
        <div className="flex flex-wrap items-center justify-end gap-300">
          {errors.form ? (
            <p role="alert" className="mr-auto text-300 leading-400 font-semibold text-danger">
              {errors.form}
            </p>
          ) : notice ? (
            <p role="status" className="mr-auto text-300 leading-400 font-semibold text-success">
              {notice}
            </p>
          ) : Object.keys(errors).length > 0 ? (
            <p role="alert" className="mr-auto text-300 leading-400 font-semibold text-danger">
              Fix the highlighted field, then save again.
            </p>
          ) : null}
          {confirmClose ? (
            <>
              <span className="text-300 leading-400 font-semibold">Discard unsaved changes?</span>
              <button type="button" onClick={() => setConfirmClose(false)} className={buttonClass('secondary')}>
                Keep editing
              </button>
              <button type="button" onClick={onClose} className={buttonClass('danger')}>
                Discard
              </button>
            </>
          ) : (
            <>
              <button type="button" onClick={requestClose} className={buttonClass('secondary')}>
                {dirty ? 'Cancel' : 'Close'}
              </button>
              <button type="button" disabled={saving} onClick={() => void save()} className={buttonClass('primary')}>
                {saving ? <LoaderCircle className="icon-size-200 animate-spin" aria-hidden="true" /> : null}
                {saving ? 'Saving…' : current ? 'Save changes' : 'Create test case'}
              </button>
            </>
          )}
        </div>
      }
    >
      <div className="space-y-800">
        <section aria-labelledby="case-question" className="space-y-400">
          <h3 id="case-question" className="text-400 leading-400 font-bold">
            Question
          </h3>
          <Field label="What a business user asks Copilot" error={errors.prompt}>
            <textarea
              value={form.prompt}
              maxLength={2000}
              rows={2}
              placeholder="e.g. What was net revenue by region last year?"
              onChange={(event) => update('prompt', event.target.value)}
              className={clsx(inputClass, 'text-400 leading-500', errors.prompt && 'border-danger')}
            />
          </Field>
          <VariantList variants={form.variants} error={errors.variants} onChange={(value) => update('variants', value)} />
          <div className="grid gap-400 md:grid-cols-2">
            <Field label="Category" hint="Groups similar questions, e.g. revenue, customers, time.">
              <input
                value={form.category}
                maxLength={100}
                list="case-categories"
                placeholder="general"
                onChange={(event) => update('category', event.target.value)}
                className={inputClass}
              />
              <datalist id="case-categories">
                {categories.map((category) => (
                  <option key={category} value={category} />
                ))}
              </datalist>
            </Field>
            <div className="space-y-100 text-200 leading-200 font-semibold">
              <span className="block">Include in runs</span>
              <div className="flex min-h-1000 items-center">
                <Toggle checked={form.reviewed} onChange={(value) => update('reviewed', value)} label={form.reviewed ? 'Included' : 'Left out'} />
              </div>
              <span className="block text-200 leading-300 font-normal text-muted-foreground">Turn off to keep the case without running it.</span>
            </div>
          </div>
        </section>

        <section aria-labelledby="case-answer" className="space-y-400">
          <div>
            <h3 id="case-answer" className="text-400 leading-400 font-bold">
              Expected answer
            </h3>
            <p className="mt-100 text-300 leading-400 text-muted-foreground">
              A DAX query that returns the correct numbers. Copilot's answer is compared with its result by value. Pick tables, columns
              and measures on the right to insert them.
            </p>
          </div>
          <div className="grid gap-400 lg:grid-cols-[minmax(0,1fr)_20rem]">
            <div className="min-w-0 space-y-300">
              <Field label="Expected-answer DAX" error={errors.dax}>
                <textarea
                  ref={daxRef}
                  value={form.dax}
                  rows={12}
                  maxLength={4000}
                  spellCheck={false}
                  placeholder={"EVALUATE\n  SUMMARIZECOLUMNS(\n    'Table'[Column],\n    \"Measure\", [Measure]\n  )"}
                  onChange={(event) => {
                    caret.current = { start: event.target.selectionStart, end: event.target.selectionEnd };
                    update('dax', event.target.value);
                  }}
                  onSelect={(event) => {
                    caret.current = { start: event.currentTarget.selectionStart, end: event.currentTarget.selectionEnd };
                  }}
                  className={clsx(inputClass, 'min-h-60 font-mono text-300 leading-400', errors.dax && 'border-danger')}
                />
              </Field>
              <div className="flex flex-wrap items-center gap-300">
                <button type="button" onClick={addStarter} className={buttonClass('secondary', 'sm')}>
                  <Wand2 className="icon-size-100" aria-hidden="true" /> Starter query
                </button>
                <button
                  type="button"
                  disabled={!daxTrim || queueing || check?.status === 'queued' || check?.status === 'running'}
                  onClick={() => void startCheck()}
                  className={buttonClass('primary', 'sm')}
                >
                  <ScanSearch className="icon-size-100" aria-hidden="true" /> Check expected answer
                </button>
                <span className="ml-auto font-numeric text-200 text-muted-foreground tabular-nums">{form.dax.length} / 3,500</span>
              </div>
              {checkError ? (
                <p role="alert" className="text-300 leading-400 font-semibold text-danger">
                  {checkError}
                </p>
              ) : null}
              <CheckPanel project={project} runner={runner} check={check} stored={stored} storedAt={current?.expectedCheckedAt ?? null} dax={daxTrim} />
            </div>
            <SchemaExplorer data={data} onPick={pickField} onRefresh={onRefresh} />
          </div>

          <div className="space-y-200">
            <p className="text-200 leading-200 font-semibold">Expected measures</p>
            <div
              className={clsx(
                'flex flex-wrap items-center gap-200 rounded-lg border border-input bg-background px-200 py-200 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring',
                errors.measures && 'border-danger',
              )}
            >
              {form.measures.map((measure) => (
                <span key={measure} className="inline-flex items-center gap-100 rounded-full bg-primary/10 py-100-nudge pr-100 pl-300 text-200 leading-200 font-semibold text-primary">
                  {measure}
                  <button
                    type="button"
                    aria-label={`Remove ${measure}`}
                    onClick={() => update('measures', form.measures.filter((item) => item !== measure))}
                    className={clsx('grid size-500 place-items-center rounded-full hover:bg-primary/20', focusRing)}
                  >
                    <X className="icon-size-100" aria-hidden="true" />
                  </button>
                </span>
              ))}
              <input
                aria-label="Add an expected measure"
                value={form.measureDraft}
                maxLength={200}
                placeholder={form.measures.length ? 'Add another…' : 'Type a result column name and press Enter'}
                onChange={(event) => update('measureDraft', event.target.value)}
                onKeyDown={onMeasureKey}
                onBlur={() => addMeasure(form.measureDraft)}
                className="min-w-40 flex-1 bg-transparent px-100 py-100 text-300 outline-none"
              />
            </div>
            {errors.measures ? <p className="text-200 font-semibold text-danger">{errors.measures}</p> : null}
            <p className="text-200 leading-300 text-muted-foreground">
              Names of the result columns whose values must match (usually the measures). If empty, the last column is compared.
            </p>
            {suggestions.length > 0 ? (
              <div className="flex flex-wrap items-center gap-200">
                <span className="inline-flex items-center gap-100 text-200 leading-200 font-semibold text-muted-foreground">
                  <Sparkles className="icon-size-100" aria-hidden="true" /> Suggested from the check:
                </span>
                {suggestions.map((name) => (
                  <button key={name} type="button" onClick={() => addMeasure(name)} className={buttonClass('secondary', 'sm')}>
                    <Plus className="icon-size-100" aria-hidden="true" /> {name}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        </section>

        <section aria-labelledby="case-scoring" className="space-y-400">
          <h3 id="case-scoring" className="text-400 leading-400 font-bold">
            Scoring
          </h3>
          <div className="grid gap-400 sm:grid-cols-3">
            <Field label="Runs per wording" hint="How many times each wording is asked (1–20)." error={errors.runs}>
              <input
                type="number"
                min={1}
                max={20}
                value={form.runs}
                onChange={(event) => update('runs', event.target.value)}
                className={clsx(inputClass, errors.runs && 'border-danger')}
              />
            </Field>
            <Field label="Tolerance (%)" hint="How far a number may be off and still count as correct." error={errors.tolerance}>
              <input
                inputMode="decimal"
                value={form.tolerance}
                onChange={(event) => update('tolerance', event.target.value)}
                className={clsx(inputClass, errors.tolerance && 'border-danger')}
              />
            </Field>
            <Field label="Pass threshold (%)" hint="Share of correct answers the case needs to pass." error={errors.threshold}>
              <input
                inputMode="decimal"
                value={form.threshold}
                onChange={(event) => update('threshold', event.target.value)}
                className={clsx(inputClass, errors.threshold && 'border-danger')}
              />
            </Field>
          </div>
          <div className="grid gap-400 md:grid-cols-2">
            <div className="space-y-100 rounded-2xl border border-border p-400">
              <Toggle checked={form.critical} onChange={(value) => update('critical', value)} label="Critical" />
              <p className="text-200 leading-300 text-muted-foreground">A must-pass question. Failures are flagged in every run.</p>
            </div>
            <div className="space-y-100 rounded-2xl border border-border p-400">
              <Toggle checked={form.negative} onChange={(value) => update('negative', value)} label="Copilot should decline" />
              <p className="text-200 leading-300 text-muted-foreground">
                For questions the model can't answer. The case passes when Copilot declines instead of making up a number.
              </p>
              {form.negative ? (
                <Field label="Missing field (optional)" hint="The field the question asks for that the model doesn't have." className="pt-200">
                  <input
                    value={form.excludedField}
                    maxLength={256}
                    onChange={(event) => update('excludedField', event.target.value)}
                    className={inputClass}
                  />
                </Field>
              ) : null}
            </div>
          </div>
          <Field label="Notes" hint="Anything reviewers should know, for example why this answer is right.">
            <textarea value={form.notes} rows={2} maxLength={2000} onChange={(event) => update('notes', event.target.value)} className={inputClass} />
          </Field>
        </section>
      </div>
    </Modal>
  );
}

function VariantList({ variants, error, onChange }: { variants: string[]; error?: string; onChange(value: string[]): void }) {
  return (
    <fieldset className="space-y-200">
      <legend className="text-200 leading-200 font-semibold">Alternative wordings</legend>
      <p className="text-200 leading-300 text-muted-foreground">
        Copilot is asked each wording too. This tests how robust the answer is to phrasing.
      </p>
      {variants.length > 0 ? (
        <ol className="space-y-200">
          {variants.map((variant, index) => (
            <li key={index} className="flex items-center gap-200">
              <span aria-hidden="true" className="w-600 shrink-0 text-right font-numeric text-200 text-muted-foreground tabular-nums">
                {index + 2}.
              </span>
              <input
                aria-label={`Wording ${index + 2}`}
                value={variant}
                maxLength={2000}
                onChange={(event) => onChange(variants.map((item, position) => (position === index ? event.target.value : item)))}
                className={clsx(inputClass, error && 'border-danger')}
              />
              <button
                type="button"
                aria-label={`Remove wording ${index + 2}`}
                onClick={() => onChange(variants.filter((_, position) => position !== index))}
                className={buttonClass('ghost', 'sm')}
              >
                <X className="icon-size-200" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ol>
      ) : null}
      {error ? <p className="text-200 font-semibold text-danger">{error}</p> : null}
      <button type="button" onClick={() => onChange([...variants, ''])} className={buttonClass('secondary', 'sm')}>
        <Plus className="icon-size-100" aria-hidden="true" /> Add wording
      </button>
    </fieldset>
  );
}

function CheckPanel({
  project,
  runner,
  check,
  stored,
  storedAt,
  dax,
}: {
  project: ProjectRecord;
  runner: RunnerState;
  check: CheckState | null;
  stored: ValidationResult | null;
  storedAt: Date | string | null;
  dax: string;
}) {
  if (check && (check.status === 'queued' || check.status === 'running')) {
    return (
      <div role="status" className="space-y-200 rounded-2xl border border-primary/30 bg-primary/5 p-400">
        <p className="flex flex-wrap items-center gap-200 text-300 leading-400 font-semibold">
          <LoaderCircle className="icon-size-200 animate-spin text-primary" aria-hidden="true" />
          Checking the expected answer on {project.baselineLabel} and {project.candidateLabel}…
          <StatusPill status={check.status} />
        </p>
        {check.status === 'queued' ? <QueuedHint runner={runner} /> : null}
      </div>
    );
  }
  if (check && check.status !== 'done') {
    return (
      <div role="alert" className="rounded-2xl border border-danger/40 bg-danger/10 p-400 text-300 leading-400">
        <p className="font-semibold">{check.status === 'cancelled' ? 'The check was cancelled.' : 'The check failed.'}</p>
        {check.message ? <p className="mt-100 break-words text-muted-foreground">{check.message}</p> : null}
      </div>
    );
  }
  const result = check ? check.result : stored;
  if (!result) {
    if (check) {
      return (
        <p className="rounded-2xl border border-border p-400 text-300 leading-400 text-muted-foreground">
          The runner finished but returned no preview. {check.message ?? ''}
        </p>
      );
    }
    return null;
  }
  return (
    <div className="space-y-200" aria-live="polite">
      <p className="text-200 leading-200 font-semibold uppercase tracking-wider text-muted-foreground">
        {check ? 'Check result' : 'Last check'}
        {check && check.dax !== dax ? ' · the query changed since this check' : ''}
      </p>
      <ValidationPreview result={result} labels={project} checkedAt={check?.checkedAt ? new Date(check.checkedAt) : storedAt} />
    </div>
  );
}

function SchemaExplorer({
  data,
  onPick,
  onRefresh,
}: {
  data: ProjectData;
  onPick(field: ModelFieldRecord): void;
  onRefresh(): Promise<void>;
}) {
  const { project, fields } = data;
  const [side, setSide] = useState<Target>('baseline');
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<Set<string>>(() => new Set());

  const keyOf = (field: ModelFieldRecord) => `${field.kind}|${field.tableName}|${field.name}`.toLowerCase();
  const other = new Set(fields.filter((field) => field.side !== side).map(keyOf));
  const query = search.trim().toLowerCase();
  const tables = new Map<string, ModelFieldRecord[]>();
  for (const field of fields) {
    if (field.side !== side) continue;
    if (query && !field.name.toLowerCase().includes(query) && !field.tableName.toLowerCase().includes(query)) continue;
    const list = tables.get(field.tableName);
    if (list) list.push(field);
    else tables.set(field.tableName, [field]);
  }
  const sorted = [...tables.entries()].sort(([a], [b]) => a.localeCompare(b));
  const otherLabel = targetLabel(project, side === 'baseline' ? 'candidate' : 'baseline');
  const hasOther = fields.some((field) => field.side !== side);

  function toggle(table: string) {
    setOpen((previous) => {
      const next = new Set(previous);
      if (next.has(table)) next.delete(table);
      else next.add(table);
      return next;
    });
  }

  return (
    <aside aria-label="Tables, columns and measures" className="flex max-h-[36rem] min-w-0 flex-col overflow-hidden rounded-2xl border border-border bg-muted/30">
      <div className="space-y-200 border-b border-border p-300">
        <div role="radiogroup" aria-label="Model" className="grid grid-cols-2 gap-100 rounded-lg bg-muted p-100">
          {(['baseline', 'candidate'] as const).map((target) => (
            <button
              key={target}
              type="button"
              role="radio"
              aria-checked={side === target}
              onClick={() => setSide(target)}
              className={clsx(
                'truncate rounded-md px-200 py-100 text-200 leading-200 font-semibold transition-colors',
                focusRing,
                side === target ? 'bg-card shadow-2' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <span aria-hidden="true" className={clsx('mr-100 inline-block size-200 rounded-full', target === 'baseline' ? 'bg-baseline' : 'bg-candidate')} />
              {targetLabel(project, target)}
            </button>
          ))}
        </div>
        <label className="relative block">
          <span className="sr-only">Search tables, columns and measures</span>
          <Search className="pointer-events-none absolute top-1/2 left-300 icon-size-100 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search fields" className={clsx(inputClass, 'pl-800')} />
        </label>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-200">
        {project.schemaStatus !== 'ready' && fields.length === 0 ? (
          <SchemaBanner project={project} onRefresh={onRefresh} />
        ) : sorted.length === 0 ? (
          <p className="p-300 text-300 leading-400 text-muted-foreground">{query ? 'No matching fields.' : 'No tables found for this model.'}</p>
        ) : (
          <ul className="space-y-100">
            {sorted.map(([table, items]) => {
              const expanded = Boolean(query) || open.has(table);
              const ordered = [...items].sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'measure' ? -1 : 1));
              return (
                <li key={table}>
                  <button
                    type="button"
                    aria-expanded={expanded}
                    onClick={() => toggle(table)}
                    className={clsx('flex w-full items-center gap-200 rounded-md px-200 py-100 text-left text-300 leading-300 font-semibold hover:bg-accent', focusRing)}
                  >
                    <Table2 className="icon-size-100 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate">{table}</span>
                    <span className="font-numeric text-200 font-normal text-muted-foreground tabular-nums">{items.length}</span>
                  </button>
                  {expanded ? (
                    <ul className="mb-200 ml-300 border-l border-border pl-200">
                      {ordered.map((field) => {
                        const onlyHere = hasOther && !other.has(keyOf(field));
                        const Icon = field.kind === 'measure' ? Sigma : Columns3;
                        return (
                          <li key={field.id}>
                            <button
                              type="button"
                              onClick={() => onPick(field)}
                              title={`Insert ${field.kind === 'measure' ? daxMeasureRef(field.name) : daxColumnRef(field.tableName, field.name)}${field.dataType ? ` (${field.dataType})` : ''}`}
                              className={clsx('flex w-full items-center gap-200 rounded-md px-200 py-100 text-left text-300 leading-300 hover:bg-accent', focusRing)}
                            >
                              <Icon className={clsx('icon-size-100 shrink-0', field.kind === 'measure' ? 'text-primary' : 'text-muted-foreground')} aria-hidden="true" />
                              <span className="min-w-0 flex-1 truncate">{field.name}</span>
                              {onlyHere ? (
                                <span
                                  title={`Not in ${otherLabel}`}
                                  className="shrink-0 rounded-full bg-warning/10 px-100 text-100 leading-200 font-semibold text-warning"
                                >
                                  only here
                                </span>
                              ) : null}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {project.schemaRefreshedAt ? (
        <p className="border-t border-border px-300 py-200 text-100 leading-200 text-muted-foreground">Read {formatDate(project.schemaRefreshedAt)}</p>
      ) : null}
    </aside>
  );
}
