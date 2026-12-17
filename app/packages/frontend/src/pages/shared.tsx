import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  CircleCheck,
  CircleDashed,
  CircleX,
  Equal,
  LoaderCircle,
  RefreshCw,
  TriangleAlert,
  X,
  type LucideIcon,
} from 'lucide-react';
import { clsx } from 'clsx';
import { createPortal } from 'react-dom';

import { MiniTable } from '@/components/bench-ui';
import { queueSchemaRefresh, type ValidationResult, type ValidationSide } from '@/lib/bench-data';
import { formatDate, formatPoints, targetLabel, type ModelLabels } from '@/lib/format';
import type { RunnerState } from '@/lib/live';
import { buttonClass, focusRing, inputClass } from '@/lib/ui';
import { changeOf, type Change } from '@/lib/runs';
import { compareValidation, validationTable } from '@/lib/validation';
import type { ProjectRecord, Target, TestCaseRecord, TestRunRecord } from '@rayfin-app/shared';

/* ------------------------------------------------------------------ runner */

const runnerDot: Record<RunnerState['kind'], string> = {
  busy: 'animate-blink bg-live',
  awake: 'bg-success',
  asleep: 'bg-hero-muted/60',
};

/** "On air" style pill for the runner notebook (for dark surfaces). */
export function RunnerPill({ state, className }: { state: RunnerState; className?: string }) {
  return (
    <p
      role="status"
      title={state.hint}
      className={clsx(
        'inline-flex max-w-full items-center gap-200 rounded-full border px-300 py-100 text-200 leading-200 font-semibold',
        state.kind === 'busy' && 'border-live/50 bg-live/15 text-hero-foreground',
        state.kind === 'awake' && 'border-success/50 bg-success/15 text-hero-foreground',
        state.kind === 'asleep' && 'border-hero-line text-hero-muted',
        className,
      )}
    >
      <span aria-hidden="true" className={clsx('size-200 shrink-0 rounded-full', runnerDot[state.kind])} />
      <span className="truncate">{state.label}</span>
      <span className="sr-only">. {state.hint}</span>
    </p>
  );
}

/** One line under a queued request: when will it start? */
export function QueuedHint({ runner, className }: { runner: RunnerState; className?: string }) {
  const text =
    runner.kind === 'asleep'
      ? `The runner is asleep. ${runner.hint}`
      : runner.kind === 'awake'
        ? 'The runner is awake, so this starts within seconds.'
        : 'The runner is working and picks this up next.';
  return (
    <p className={clsx('flex items-start gap-200 text-200 leading-300 text-muted-foreground', className)}>
      <span
        aria-hidden="true"
        className={clsx(
          'mt-100 size-200 shrink-0 rounded-full',
          runner.kind === 'asleep' ? 'bg-muted-foreground/40' : runner.kind === 'awake' ? 'bg-success' : 'animate-blink bg-live',
        )}
      />
      {text}
    </p>
  );
}

/* ------------------------------------------------------------------ schema */

export function SchemaBanner({ project, onRefresh }: { project: ProjectRecord; onRefresh(): Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (project.schemaStatus === 'ready') return null;

  async function retry() {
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

  if (project.schemaStatus !== 'failed') {
    return (
      <div role="status" className="flex items-start gap-300 rounded-2xl border border-primary/30 bg-primary/5 px-400 py-300">
        <LoaderCircle className="mt-100-nudge icon-size-200 shrink-0 animate-spin text-primary" aria-hidden="true" />
        <div className="text-300 leading-400">
          <p className="font-semibold">Reading tables and measures…</p>
          <p className="text-muted-foreground">Needed for the DAX helper. The runner does this as soon as it is awake.</p>
        </div>
      </div>
    );
  }

  return (
    <div role="alert" className="flex flex-wrap items-start gap-300 rounded-2xl border border-danger/40 bg-danger/10 px-400 py-300">
      <TriangleAlert className="mt-100-nudge icon-size-200 shrink-0 text-danger" aria-hidden="true" />
      <div className="min-w-0 flex-1 text-300 leading-400">
        <p className="font-semibold">The tables and measures could not be read</p>
        <p className="break-words text-muted-foreground">{project.schemaMessage || 'The runner could not open one of the models.'}</p>
        {error ? <p className="mt-100 text-danger">{error}</p> : null}
      </div>
      <button type="button" disabled={busy} onClick={() => void retry()} className={buttonClass('secondary', 'sm')}>
        <RefreshCw className={clsx('icon-size-100', busy && 'animate-spin')} aria-hidden="true" /> Try again
      </button>
    </div>
  );
}

/* ------------------------------------------------------------- form pieces */

export function ChoiceCard({
  name,
  checked,
  onSelect,
  title,
  detail,
  adornment,
  disabled = false,
}: {
  name: string;
  checked: boolean;
  onSelect(): void;
  title: ReactNode;
  detail?: ReactNode;
  adornment?: ReactNode;
  disabled?: boolean;
}) {
  return (
    <label
      className={clsx(
        'flex items-start gap-300 rounded-2xl border p-400 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring',
        disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer',
        checked ? 'border-primary bg-primary/5 shadow-2' : 'border-border hover:bg-accent/50',
      )}
    >
      <input type="radio" name={name} checked={checked} disabled={disabled} onChange={onSelect} className="mt-100 accent-primary" />
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-200 text-300 leading-300 font-semibold">
          {title}
          {adornment}
        </span>
        {detail ? <span className="mt-100 block text-200 leading-300 text-muted-foreground">{detail}</span> : null}
      </span>
    </label>
  );
}

export function Field({
  label,
  hint,
  error,
  children,
  className,
}: {
  label: ReactNode;
  hint?: ReactNode;
  error?: string | null;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={clsx('block space-y-100 text-200 leading-200 font-semibold', className)}>
      <span className="block">{label}</span>
      {children}
      {error ? <span className="block text-200 leading-300 font-semibold text-danger">{error}</span> : null}
      {hint ? <span className="block text-200 leading-300 font-normal text-muted-foreground">{hint}</span> : null}
    </label>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
  disabled = false,
  hideLabel = false,
}: {
  checked: boolean;
  onChange(value: boolean): void;
  label: string;
  disabled?: boolean;
  hideLabel?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={hideLabel ? label : undefined}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={clsx('inline-flex items-center gap-200 rounded-full text-200 leading-200 font-semibold disabled:opacity-60', focusRing)}
    >
      <span
        aria-hidden="true"
        className={clsx(
          'relative inline-flex h-500 w-1000 shrink-0 items-center rounded-full border transition-colors',
          checked ? 'border-primary bg-primary' : 'border-input bg-muted',
        )}
      >
        <span className={clsx('absolute size-400 rounded-full bg-card shadow-2 transition-all', checked ? 'left-500' : 'left-100-nudge')} />
      </span>
      {hideLabel ? null : <span>{label}</span>}
    </button>
  );
}

/* ------------------------------------------------------------------- modal */

export function Modal({
  title,
  description,
  onClose,
  children,
  footer,
  wide = false,
}: {
  title: ReactNode;
  description?: ReactNode;
  onClose(): void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panel.current?.focus();
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
      previousFocus?.focus();
    };
  }, []);

  // Portal to <body> so animated (transformed) page wrappers don't clip the fixed overlay.
  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-stretch justify-center bg-hero/70 backdrop-blur-sm sm:items-start sm:p-600"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby="modal-title"
        tabIndex={-1}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.stopPropagation();
            onClose();
          }
        }}
        className={clsx(
          'flex max-h-full w-full animate-rise flex-col overflow-hidden bg-card text-card-foreground shadow-16 outline-none sm:max-h-[calc(100vh-3rem)] sm:rounded-3xl sm:border sm:border-border',
          wide ? 'max-w-7xl' : 'max-w-3xl',
        )}
      >
        <header className="flex items-start justify-between gap-400 border-b border-border px-600 py-500">
          <div className="min-w-0">
            <h2 id="modal-title" className="text-500 leading-500 font-bold tracking-tight">
              {title}
            </h2>
            {description ? <div className="mt-100 text-300 leading-400 text-muted-foreground">{description}</div> : null}
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className={buttonClass('ghost', 'sm')}>
            <X className="icon-size-200" aria-hidden="true" />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-600 py-500">{children}</div>
        {footer ? <footer className="border-t border-border bg-muted/40 px-600 py-400">{footer}</footer> : null}
      </div>
    </div>,
    document.body,
  );
}

/* --------------------------------------------------------- expected answer */

const expectedInfo: Record<string, { label: string; className: string; icon: LucideIcon; title: string }> = {
  ok: { label: 'Checked', className: 'bg-success/10 text-success', icon: CircleCheck, title: 'The expected-answer DAX ran on both models.' },
  unchecked: { label: 'Not checked', className: 'bg-muted text-muted-foreground', icon: CircleDashed, title: 'The expected-answer DAX has not been run yet.' },
  failed: { label: 'DAX failed', className: 'bg-danger/10 text-danger', icon: CircleX, title: 'The expected-answer DAX returned an error.' },
};

export function ExpectedStatusPill({ status }: { status: TestCaseRecord['expectedStatus'] | null | undefined }) {
  const info = expectedInfo[status ?? 'unchecked'] ?? expectedInfo.unchecked;
  const Icon = info.icon;
  return (
    <span
      title={info.title}
      className={clsx('inline-flex shrink-0 items-center gap-100 rounded-full px-200 py-100-nudge text-200 leading-200 font-semibold', info.className)}
    >
      <Icon className="icon-size-100" aria-hidden="true" /> {info.label}
    </span>
  );
}

function SidePreview({ side, label, target, maxRows }: { side: ValidationSide | undefined; label: string; target: Target; maxRows: number }) {
  const dot = target === 'baseline' ? 'bg-baseline' : 'bg-candidate';
  if (!side) {
    return (
      <div className="flex items-center gap-200 rounded-2xl border border-dashed border-border p-400 text-300 leading-400 text-muted-foreground">
        <span aria-hidden="true" className={clsx('size-200 rounded-full', dot)} />
        <span>
          <span className="font-semibold text-foreground">{label}</span>: no result.
        </span>
      </div>
    );
  }
  if (!side.ok) {
    return (
      <div className="min-w-0 rounded-2xl border border-danger/40 bg-danger/5 p-400">
        <p className="flex items-center gap-200 text-200 leading-200 font-semibold uppercase tracking-wider text-danger">
          <span aria-hidden="true" className={clsx('size-200 rounded-full', dot)} /> {label} · error
        </p>
        <pre className="mt-200 max-h-60 overflow-auto font-mono text-200 leading-300 break-words whitespace-pre-wrap">{side.error || 'The query failed.'}</pre>
      </div>
    );
  }
  const rowCount = Math.max(Number(side.rowCount) || 0, side.rows?.length ?? 0);
  return <MiniTable title={`${label} · ${rowCount} ${rowCount === 1 ? 'row' : 'rows'}`} table={validationTable(side, maxRows)} tone="neutral" />;
}

const verdictInfo = {
  same: {
    icon: CircleCheck,
    className: 'border-success/40 bg-success/10',
    iconClass: 'text-success',
    title: 'Both models return the same answer',
    text: 'This is the answer Copilot has to match.',
  },
  differ: {
    icon: TriangleAlert,
    className: 'border-warning/40 bg-warning/10',
    iconClass: 'text-warning',
    title: 'Results differ between models',
    text: 'Each model is scored against its own result. Fine if the models are meant to differ; otherwise check the DAX.',
  },
  error: {
    icon: CircleX,
    className: 'border-danger/40 bg-danger/10',
    iconClass: 'text-danger',
    title: 'The DAX query failed',
    text: 'Fix the query and check again. The error is shown below.',
  },
  incomplete: {
    icon: CircleDashed,
    className: 'border-border bg-muted/50',
    iconClass: 'text-muted-foreground',
    title: 'Partial result',
    text: 'Only one model returned a result.',
  },
} as const;

/** Side-by-side preview of an expected-answer check, with a clear verdict. */
export function ValidationPreview({
  result,
  labels,
  checkedAt,
  maxRows = 10,
}: {
  result: ValidationResult;
  labels: ModelLabels;
  checkedAt?: Date | string | null;
  maxRows?: number;
}) {
  const verdict = compareValidation(result);
  const info = verdictInfo[verdict];
  const Icon = info.icon;
  return (
    <div className="space-y-300">
      <div className={clsx('flex items-start gap-300 rounded-2xl border px-400 py-300', info.className)}>
        <Icon className={clsx('mt-100-nudge icon-size-300 shrink-0', info.iconClass)} aria-hidden="true" />
        <div className="text-300 leading-400">
          <p className="font-semibold">{info.title}</p>
          <p className="text-muted-foreground">
            {info.text}
            {checkedAt ? ` Checked ${formatDate(checkedAt)}.` : ''}
          </p>
        </div>
      </div>
      <div className="grid gap-300 lg:grid-cols-2">
        <SidePreview side={result.baseline} label={targetLabel(labels, 'baseline')} target="baseline" maxRows={maxRows} />
        <SidePreview side={result.candidate} label={targetLabel(labels, 'candidate')} target="candidate" maxRows={maxRows} />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ change */

const changeInfo: Record<Change, { label: string; className: string; icon: LucideIcon }> = {
  better: { label: 'Better', className: 'bg-success/10 text-success', icon: ArrowUpRight },
  worse: { label: 'Worse', className: 'bg-danger/10 text-danger', icon: ArrowDownRight },
  same: { label: 'Unchanged', className: 'bg-muted text-muted-foreground', icon: Equal },
  none: { label: 'Not compared', className: 'bg-muted text-muted-foreground', icon: Equal },
};

export function ChangeBadge({ before, after }: { before: number | null; after: number | null }) {
  const change = changeOf(before, after);
  const info = changeInfo[change];
  const Icon = info.icon;
  return (
    <span className={clsx('inline-flex shrink-0 items-center gap-100 rounded-full px-200 py-100-nudge text-200 leading-200 font-semibold', info.className)}>
      <Icon className="icon-size-100" aria-hidden="true" />
      {info.label}
      {change === 'better' || change === 'worse' ? (
        <span className="font-numeric tabular-nums">{formatPoints((after ?? 0) - (before ?? 0))}</span>
      ) : null}
    </span>
  );
}

export function RunSelect({
  label,
  runs,
  labels,
  value,
  onChange,
  emptyLabel,
}: {
  label: string;
  runs: TestRunRecord[];
  labels: ModelLabels;
  value: string;
  onChange(value: string): void;
  emptyLabel?: string;
}) {
  return (
    <Field label={label}>
      <select value={value} onChange={(event) => onChange(event.target.value)} className={inputClass}>
        {emptyLabel !== undefined ? <option value="">{emptyLabel}</option> : null}
        {runs.map((run) => (
          <option key={run.id} value={run.runId}>
            {targetLabel(labels, run.target)} · {run.note || 'Test run'} · {formatDate(run.startedAt)}
          </option>
        ))}
      </select>
    </Field>
  );
}

/** Coloured model label text. */
export function TargetName({ target, labels, className }: { target: Target; labels: ModelLabels; className?: string }) {
  return (
    <span className={clsx('font-semibold', target === 'candidate' ? 'text-candidate' : 'text-baseline', className)}>
      {targetLabel(labels, target)}
    </span>
  );
}
