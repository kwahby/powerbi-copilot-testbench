import { useRef, useState, type ChangeEvent } from 'react';
import {
  ChevronDown,
  Download,
  FileJson,
  ListChecks,
  MessageSquareText,
  Pencil,
  Play,
  Plus,
  ScanSearch,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { clsx } from 'clsx';

import { PageHeader, SegmentedControl } from '@/components/bench-ui';
import { ConfirmDelete, EmptyState } from '@/components/states';
import {
  CaseFileError,
  deleteTestCase,
  importCases,
  parseValidationText,
  patchTestCase,
  queueCaseValidation,
  queueRun,
  slugify,
  type ProjectData,
} from '@/lib/bench-data';
import { exportCaseFile, parseTextList } from '@/lib/case-file';
import { formatRate, humanizeCategory, isTrue, targetLabel } from '@/lib/format';
import type { RunnerState } from '@/lib/live';
import type { OpenRun } from '@/lib/routes';
import { buildRunFacts, hasPendingRetest, isActiveRequest, latestCaseResult, type RunFacts } from '@/lib/runs';
import { buttonClass, focusRing, inputClass } from '@/lib/ui';
import type { ProjectRecord, Target, TestCaseRecord } from '@rayfin-app/shared';
import { CaseEditor } from './CaseEditor';
import { ExpectedStatusPill, Field, QueuedHint, Toggle, ValidationPreview } from './shared';

type Included = 'all' | 'in' | 'out';
type Expected = 'all' | TestCaseRecord['expectedStatus'];

const FORMAT_SAMPLE = `{
  "version": 2,
  "cases": [
    {
      "caseKey": "revenue-by-region",
      "category": "revenue",
      "prompt": "What was net revenue by region?",
      "variants": ["Show revenue per region"],
      "referenceDax": "EVALUATE SUMMARIZECOLUMNS('Region'[Region], \\"Net Revenue\\", [Net Revenue])",
      "expectedMeasures": ["Net Revenue"],
      "tolerancePct": 0.01,
      "runs": 3,
      "passThreshold": 0.67,
      "critical": false,
      "negative": false,
      "notes": ""
    }
  ]
}`;

export function TestCasesPage({
  data,
  runner,
  onRefresh,
  onOpenRun,
}: {
  data: ProjectData;
  runner: RunnerState;
  onRefresh(): Promise<void>;
  onOpenRun: OpenRun;
}) {
  const { project, cases } = data;
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');
  const [included, setIncluded] = useState<Included>('all');
  const [expected, setExpected] = useState<Expected>('all');
  const [editor, setEditor] = useState<{ session: number; caseId: string | null } | null>(null);
  const [message, setMessage] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  const [busy, setBusy] = useState<'import' | 'check' | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const facts = buildRunFacts(data);
  const categories = [...new Set(cases.map((item) => item.category).filter(Boolean))].sort();
  const includedCount = cases.filter((item) => isTrue(item.reviewed)).length;
  const checkedCount = cases.filter((item) => item.expectedStatus === 'ok').length;
  const failedCount = cases.filter((item) => item.expectedStatus === 'failed').length;
  const wordings = cases.reduce((total, item) => total + 1 + parseTextList(item.variantsJson).length, 0);
  const activeCheck = data.requests.find((request) => request.kind === 'validate' && isActiveRequest(request));

  const query = search.trim().toLowerCase();
  const shown = cases.filter((item) => {
    if (category !== 'all' && item.category !== category) return false;
    if (included === 'in' && !isTrue(item.reviewed)) return false;
    if (included === 'out' && isTrue(item.reviewed)) return false;
    if (expected !== 'all' && (item.expectedStatus ?? 'unchecked') !== expected) return false;
    if (!query) return true;
    return [item.prompt, item.caseKey, item.category, ...parseTextList(item.variantsJson)].some((text) => text.toLowerCase().includes(query));
  });

  function openEditor(caseId: string | null) {
    setEditor((previous) => ({ session: (previous?.session ?? 0) + 1, caseId }));
  }

  async function onImport(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setBusy('import');
    setMessage(null);
    try {
      const result = await importCases(project.id, await file.text(), cases);
      await onRefresh();
      setMessage({
        tone: 'success',
        text: `Imported ${file.name}: ${result.created} new, ${result.updated} updated. The expected answers are being checked.`,
      });
    } catch (error) {
      setMessage({
        tone: 'danger',
        text:
          error instanceof CaseFileError
            ? error.message
            : 'The file could not be imported. Check your sign-in and data permissions, then retry.',
      });
    } finally {
      setBusy(null);
    }
  }

  function onExport() {
    const blob = new Blob([exportCaseFile(cases)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${slugify(project.name)}-test-cases.json`;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function checkAll() {
    setBusy('check');
    setMessage(null);
    try {
      await queueCaseValidation(project.id, cases.map((item) => item.id), `Check ${cases.length} expected answers`);
      await onRefresh();
      setMessage({ tone: 'success', text: `Checking ${cases.length} expected ${cases.length === 1 ? 'answer' : 'answers'} on both models.` });
    } catch (error) {
      setMessage({ tone: 'danger', text: error instanceof Error ? error.message : 'The check could not be queued.' });
    } finally {
      setBusy(null);
    }
  }

  const importButton = (variant: 'primary' | 'secondary') => (
    <button type="button" disabled={busy === 'import'} onClick={() => fileInput.current?.click()} className={buttonClass(variant)}>
      <Upload className="icon-size-200" aria-hidden="true" /> {busy === 'import' ? 'Importing…' : 'Import JSON'}
    </button>
  );

  return (
    <div className="space-y-600">
      <PageHeader
        eyebrow="Test library"
        title="Test cases"
        description="Each case is a business question with the DAX query that returns the right answer. Runs ask Copilot every included case on both models."
        action={
          <>
            <button type="button" onClick={() => openEditor(null)} className={buttonClass('primary')}>
              <Plus className="icon-size-200" aria-hidden="true" /> New test case
            </button>
            {importButton('secondary')}
            {cases.length > 0 ? (
              <button type="button" onClick={onExport} className={buttonClass('secondary')}>
                <Download className="icon-size-200" aria-hidden="true" /> Export JSON
              </button>
            ) : null}
          </>
        }
      />
      <input ref={fileInput} type="file" accept=".json,application/json" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(event) => void onImport(event)} />

      {message ? (
        <p
          role={message.tone === 'danger' ? 'alert' : 'status'}
          className={clsx(
            'rounded-2xl border px-400 py-300 text-300 leading-400 font-semibold',
            message.tone === 'danger' ? 'border-danger/40 bg-danger/10 text-danger' : 'border-success/40 bg-success/10 text-success',
          )}
        >
          {message.text}
        </p>
      ) : null}

      {cases.length === 0 ? (
        <>
          <EmptyState
            title="No test cases yet"
            hint="Write your first business question with its expected-answer DAX, or import a JSON file exported from another project."
            action={
              <div className="flex flex-wrap justify-center gap-200">
                <button type="button" onClick={() => openEditor(null)} className={buttonClass('primary')}>
                  <Plus className="icon-size-200" aria-hidden="true" /> New test case
                </button>
                {importButton('secondary')}
              </div>
            }
          />
          <FormatHint />
        </>
      ) : (
        <>
          <div className="grid gap-300 sm:grid-cols-2 xl:grid-cols-4">
            <LibraryStat label="Test cases" value={String(cases.length)} />
            <LibraryStat label="Included in runs" value={String(includedCount)} />
            <LibraryStat label="Wordings to ask" value={String(wordings)} />
            <LibraryStat
              label="Expected answers checked"
              value={`${checkedCount}/${cases.length}`}
              tone={failedCount > 0 ? 'danger' : checkedCount === cases.length ? 'success' : 'neutral'}
              detail={failedCount > 0 ? `${failedCount} DAX ${failedCount === 1 ? 'query' : 'queries'} failed` : undefined}
            />
          </div>

          <div className="flex flex-wrap items-center gap-300 rounded-2xl border border-border bg-card p-400 shadow-2">
            <div className="min-w-0 flex-1 basis-60">
              <p className="flex items-center gap-200 text-300 leading-400 font-semibold">
                <ScanSearch className="icon-size-200 text-primary" aria-hidden="true" /> Expected answers
              </p>
              <p className="text-200 leading-300 text-muted-foreground">
                {activeCheck
                  ? 'A check is in progress. Results appear here when the runner finishes.'
                  : 'Checked automatically whenever you add, edit or import a test case. Re-check only if something looks off.'}
              </p>
              {activeCheck?.status === 'queued' ? <QueuedHint runner={runner} className="mt-100" /> : null}
            </div>
            <button
              type="button"
              disabled={busy === 'check' || Boolean(activeCheck)}
              onClick={() => void checkAll()}
              className={buttonClass('secondary')}
            >
              <ListChecks className="icon-size-200" aria-hidden="true" />
              {activeCheck ? 'Checking…' : busy === 'check' ? 'Queuing…' : 'Re-check all'}
            </button>
          </div>

          <div className="flex flex-wrap items-end gap-300">
            <label className="relative min-w-60 flex-1">
              <span className="sr-only">Search test cases</span>
              <Search className="pointer-events-none absolute top-1/2 left-300 icon-size-200 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search questions" className={clsx(inputClass, 'pl-1000')} />
            </label>
            <Field label="Category" className="w-48">
              <select value={category} onChange={(event) => setCategory(event.target.value)} className={inputClass}>
                <option value="all">All categories</option>
                {categories.map((item) => (
                  <option key={item} value={item}>
                    {humanizeCategory(item)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Expected answer" className="w-48">
              <select value={expected} onChange={(event) => setExpected(event.target.value as Expected)} className={inputClass}>
                <option value="all">Any status</option>
                <option value="ok">Checked</option>
                <option value="unchecked">Not checked</option>
                <option value="failed">DAX failed</option>
              </select>
            </Field>
            <SegmentedControl
              label="Included in runs"
              value={included}
              onChange={(value) => setIncluded(value as Included)}
              options={[
                { value: 'all', label: 'All', count: cases.length },
                { value: 'in', label: 'In runs', count: includedCount },
                { value: 'out', label: 'Left out', count: cases.length - includedCount },
              ]}
            />
          </div>

          {shown.length === 0 ? (
            <EmptyState title="No matching test cases" hint="Change the search or filters to see more cases." />
          ) : (
            <ul className="space-y-300">
              {shown.map((testCase) => (
                <CaseCard
                  key={testCase.id}
                  testCase={testCase}
                  data={data}
                  facts={facts}
                  onEdit={() => openEditor(testCase.id)}
                  onRefresh={onRefresh}
                  onOpenRun={onOpenRun}
                />
              ))}
            </ul>
          )}
          <FormatHint />
        </>
      )}

      {editor ? (
        <CaseEditor
          key={editor.session}
          data={data}
          caseId={editor.caseId}
          runner={runner}
          onClose={() => setEditor(null)}
          onRefresh={onRefresh}
        />
      ) : null}
    </div>
  );
}

function LibraryStat({
  label,
  value,
  detail,
  tone = 'neutral',
}: {
  label: string;
  value: string;
  detail?: string;
  tone?: 'neutral' | 'success' | 'danger';
}) {
  return (
    <div className="rounded-2xl border border-border bg-card px-400 py-300 shadow-2">
      <p
        className={clsx(
          'font-numeric text-hero-700 leading-hero-700 font-bold tabular-nums',
          tone === 'success' && 'text-success',
          tone === 'danger' && 'text-danger',
        )}
      >
        {value}
      </p>
      <p className="text-200 leading-200 font-semibold uppercase tracking-wider text-muted-foreground">{label}</p>
      {detail ? <p className="mt-100 text-200 leading-200 text-danger">{detail}</p> : null}
    </div>
  );
}

function FormatHint() {
  return (
    <details className="group rounded-2xl border border-border bg-card shadow-2">
      <summary className={clsx('flex cursor-pointer list-none items-center gap-300 px-400 py-300 [&::-webkit-details-marker]:hidden', focusRing)}>
        <FileJson className="icon-size-200 text-primary" aria-hidden="true" />
        <span className="flex-1 text-300 leading-400 font-semibold">JSON file format for import</span>
        <ChevronDown className="icon-size-200 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden="true" />
      </summary>
      <div className="space-y-300 border-t border-border px-400 py-400 text-300 leading-400">
        <p className="text-muted-foreground">
          Fields per case: <code className="font-mono">caseKey</code>, <code className="font-mono">category</code>,{' '}
          <code className="font-mono">prompt</code>, <code className="font-mono">variants[]</code>,{' '}
          <code className="font-mono">referenceDax</code>, <code className="font-mono">expectedMeasures[]</code>,{' '}
          <code className="font-mono">tolerancePct</code>, <code className="font-mono">runs</code>,{' '}
          <code className="font-mono">passThreshold</code>, <code className="font-mono">critical</code>,{' '}
          <code className="font-mono">negative</code>, <code className="font-mono">notes</code>. Percentages are 0–1. Cases with an existing{' '}
          <code className="font-mono">caseKey</code> are updated; new keys are added. Export a project to get a complete example.
        </p>
        <pre className="overflow-x-auto rounded-xl bg-muted p-400 font-mono text-200 leading-300">{FORMAT_SAMPLE}</pre>
      </div>
    </details>
  );
}

function LatestChip({
  project,
  target,
  facts,
  caseKey,
  onOpenRun,
}: {
  project: ProjectRecord;
  target: Target;
  facts: RunFacts[];
  caseKey: string;
  onOpenRun: OpenRun;
}) {
  const latest = latestCaseResult(facts, target, caseKey);
  if (!latest) return null;
  const { item } = latest;
  const label = targetLabel(project, target);
  return (
    <button
      type="button"
      onClick={() => onOpenRun(latest.facts.run.runId, caseKey)}
      title={`Latest ${label} result: ${item.passed} of ${item.attempted} correct. Open answers.`}
      className={clsx(
        'inline-flex items-center gap-100 rounded-full border px-200 py-100-nudge text-200 leading-200 font-semibold transition-colors hover:bg-accent',
        focusRing,
        item.verdict === 'failed' ? 'border-danger/40 bg-danger/10 text-danger' : item.verdict === 'passed' ? 'border-success/30 text-success' : 'border-border text-muted-foreground',
      )}
    >
      <span aria-hidden="true" className={clsx('size-200 rounded-full', target === 'candidate' ? 'bg-candidate' : 'bg-baseline')} />
      {label} {formatRate(item.rate)}
    </button>
  );
}

function CaseCard({
  testCase,
  data,
  facts,
  onEdit,
  onRefresh,
  onOpenRun,
}: {
  testCase: TestCaseRecord;
  data: ProjectData;
  facts: RunFacts[];
  onEdit(): void;
  onRefresh(): Promise<void>;
  onOpenRun: OpenRun;
}) {
  const { project } = data;
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState<'delete' | 'run' | 'toggle' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showAnswer, setShowAnswer] = useState(false);
  const included = isTrue(testCase.reviewed);
  const wordings = 1 + parseTextList(testCase.variantsJson).length;
  const queued = hasPendingRetest(data.requests, testCase.caseKey, 'baseline') || hasPendingRetest(data.requests, testCase.caseKey, 'candidate');
  const preview = parseValidationText(testCase.expectedPreview);

  async function act(kind: 'delete' | 'run' | 'toggle', action: () => Promise<void>, failure: string) {
    setPending(kind);
    setError(null);
    try {
      await action();
      await onRefresh();
    } catch {
      setError(failure);
    } finally {
      setPending(null);
    }
  }

  return (
    <li className={clsx('rounded-3xl border bg-card shadow-2 transition-shadow hover:shadow-8', included ? 'border-border' : 'border-dashed border-border opacity-80')}>
      <div className="flex flex-wrap items-start gap-400 p-500">
        <span
          aria-hidden="true"
          className={clsx('grid size-1000 shrink-0 place-items-center rounded-xl', included ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground')}
        >
          <MessageSquareText className="icon-size-300" />
        </span>
        <div className="min-w-0 flex-1 basis-80">
          <p className="text-400 leading-500 font-semibold">“{testCase.prompt}”</p>
          <div className="mt-200 flex flex-wrap items-center gap-200">
            <span className="rounded-full bg-muted px-200 py-100-nudge text-200 leading-200 font-semibold text-muted-foreground">
              {humanizeCategory(testCase.category)}
            </span>
            <ExpectedStatusPill status={testCase.expectedStatus} />
            {isTrue(testCase.critical) ? (
              <span className="rounded-full bg-danger/10 px-200 py-100-nudge text-200 leading-200 font-semibold text-danger">Critical</span>
            ) : null}
            {isTrue(testCase.negative) ? (
              <span title="Copilot should decline to answer" className="rounded-full bg-warning/10 px-200 py-100-nudge text-200 leading-200 font-semibold text-warning">
                Should decline
              </span>
            ) : null}
            <span className="text-200 leading-200 text-muted-foreground">
              {wordings} {wordings === 1 ? 'wording' : 'wordings'} · {testCase.runs}× each
            </span>
          </div>
          <div className="mt-200 flex flex-wrap items-center gap-200">
            <LatestChip project={project} target="baseline" facts={facts} caseKey={testCase.caseKey} onOpenRun={onOpenRun} />
            <LatestChip project={project} target="candidate" facts={facts} caseKey={testCase.caseKey} onOpenRun={onOpenRun} />
            {preview ? (
              <button
                type="button"
                aria-expanded={showAnswer}
                onClick={() => setShowAnswer((value) => !value)}
                className={clsx('inline-flex items-center gap-100 rounded-md text-200 leading-200 font-semibold text-primary hover:underline', focusRing)}
              >
                {showAnswer ? 'Hide expected answer' : 'Show expected answer'}
                <ChevronDown className={clsx('icon-size-100 transition-transform', showAnswer && 'rotate-180')} aria-hidden="true" />
              </button>
            ) : null}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-200">
          <Toggle
            checked={included}
            disabled={pending === 'toggle'}
            label="Include in runs"
            onChange={(value) =>
              void act('toggle', () => patchTestCase(testCase.id, { reviewed: value }), 'The change could not be saved. Retry in a moment.')
            }
          />
          <button
            type="button"
            disabled={!included || queued || pending === 'run'}
            title={
              !included
                ? 'Include this case in runs first.'
                : queued
                  ? 'A run for this case is already queued.'
                  : 'Ask Copilot this case on both models'
            }
            onClick={() =>
              void act(
                'run',
                async () => {
                  await queueRun({
                    projectId: project.id,
                    target: 'both',
                    quick: false,
                    note: `Case: ${testCase.prompt.slice(0, 80)}`,
                    caseKeys: [testCase.caseKey],
                  });
                },
                'The run could not be queued. Retry in a moment.',
              )
            }
            className={buttonClass('secondary', 'sm')}
          >
            <Play className="icon-size-100" aria-hidden="true" /> {queued ? 'Run queued' : 'Run this case'}
          </button>
          <button type="button" onClick={onEdit} className={buttonClass('secondary', 'sm')}>
            <Pencil className="icon-size-100" aria-hidden="true" /> Edit
          </button>
          <button type="button" aria-label="Delete test case" title="Delete" onClick={() => setConfirming(true)} className={buttonClass('ghost', 'sm')}>
            <Trash2 className="icon-size-200 text-danger" aria-hidden="true" />
          </button>
        </div>
      </div>
      {confirming ? (
        <div className="px-500 pb-500">
          <ConfirmDelete
            label="this test case"
            pending={pending === 'delete'}
            onCancel={() => setConfirming(false)}
            onConfirm={() => void act('delete', () => deleteTestCase(testCase.id), 'The test case could not be deleted. Retry in a moment.')}
          />
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="px-500 pb-400 text-300 font-semibold text-danger">
          {error}
        </p>
      ) : null}
      {showAnswer && preview ? (
        <div className="border-t border-border bg-muted/30 p-500">
          <ValidationPreview result={preview} labels={project} checkedAt={testCase.expectedCheckedAt} maxRows={5} />
        </div>
      ) : null}
    </li>
  );
}
