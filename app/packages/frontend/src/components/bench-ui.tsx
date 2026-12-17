import { useState, type CSSProperties, type ReactNode } from 'react';
import {
  Check,
  CircleAlert,
  CircleCheck,
  CircleX,
  Clock,
  Copy,
  LoaderCircle,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react';
import { clsx } from 'clsx';

import { formatRate } from '@/lib/format';
import { formatCell, type GroupVerdict, type Outcome, type PreviewTable, type Tone } from '@/lib/insights';
import { buttonClass, focusRing, rateTone, statusTone, toneSoft, toneText, verdictTone } from '@/lib/ui';
import type { RunResultRecord } from '@rayfin-app/shared';

type Target = 'baseline' | 'candidate' | 'both';

export function Card({
  children,
  className,
  id,
}: {
  children: ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <section id={id} className={clsx('rounded-3xl border border-border bg-card text-card-foreground shadow-4', className)}>
      {children}
    </section>
  );
}

export function PageHeader({
  eyebrow,
  title,
  description,
  action,
}: {
  eyebrow: string;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <header className="flex animate-rise flex-wrap items-end justify-between gap-400">
      <div className="min-w-0">
        <p className="inline-flex items-center gap-200 text-200 leading-200 font-semibold uppercase tracking-widest text-primary">
          <span aria-hidden="true" className="h-100-nudge w-600 rounded-full bg-primary" />
          {eyebrow}
        </p>
        <h2 className="mt-200 text-hero-800 leading-hero-800 font-bold tracking-tight">{title}</h2>
        {description ? (
          <p className="mt-200 max-w-3xl text-400 leading-500 text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {action ? <div className="flex flex-wrap items-center gap-200">{action}</div> : null}
    </header>
  );
}

export function SectionHeading({
  title,
  hint,
  action,
  id,
}: {
  title: string;
  hint?: ReactNode;
  action?: ReactNode;
  id?: string;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-300">
      <div className="min-w-0">
        <h3 id={id} className="text-500 leading-500 font-bold tracking-tight">{title}</h3>
        {hint ? <p className="mt-100 text-300 leading-400 text-muted-foreground">{hint}</p> : null}
      </div>
      {action}
    </div>
  );
}

const RING_RADIUS = 42;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

const ringSize = { sm: 'size-ring-sm', md: 'size-ring-md', lg: 'size-ring-lg' } as const;
const ringText = {
  sm: 'text-300 leading-300',
  md: 'text-500 leading-500',
  lg: 'text-hero-800 leading-hero-800',
} as const;
const toneStroke: Record<Tone, string> = {
  success: 'stroke-success',
  danger: 'stroke-danger',
  warning: 'stroke-warning',
  neutral: 'stroke-muted-foreground',
};

export function ScoreRing({
  rate,
  label,
  size = 'md',
  accent = 'tone',
  onDark = false,
}: {
  rate: number | null;
  label: string;
  size?: keyof typeof ringSize;
  accent?: 'baseline' | 'candidate' | 'tone';
  onDark?: boolean;
}) {
  const value = rate === null ? 0 : Math.max(0, Math.min(1, rate));
  const stroke = accent === 'candidate'
    ? onDark ? 'stroke-hero-accent' : 'stroke-candidate'
    : accent === 'baseline'
      ? onDark ? 'stroke-hero-muted' : 'stroke-baseline'
      : toneStroke[rateTone(rate)];
  return (
    <div role="img" aria-label={`${label}: ${formatRate(rate)}`} className={clsx('relative shrink-0', ringSize[size])}>
      <svg viewBox="0 0 100 100" className="size-full -rotate-90" aria-hidden="true">
        <circle
          cx="50"
          cy="50"
          r={RING_RADIUS}
          fill="none"
          strokeWidth={size === 'sm' ? 10 : 8}
          className={onDark ? 'stroke-hero-line' : 'stroke-muted'}
        />
        {rate === null ? null : (
          <circle
            cx="50"
            cy="50"
            r={RING_RADIUS}
            fill="none"
            strokeWidth={size === 'sm' ? 10 : 8}
            strokeLinecap="round"
            strokeDasharray={RING_LENGTH}
            strokeDashoffset={RING_LENGTH * (1 - value)}
            className={clsx(stroke, 'animate-sweep')}
            style={{ '--ring-length': `${RING_LENGTH}` } as CSSProperties}
          />
        )}
      </svg>
      <span
        aria-hidden="true"
        className={clsx(
          'absolute inset-0 grid place-items-center font-numeric font-bold tabular-nums tracking-tight',
          ringText[size],
        )}
      >
        {formatRate(rate)}
      </span>
    </div>
  );
}

/** Coloured chip for a model side. `label` is the project's label for that side (or "A vs B" for both). */
export function ModelChip({ target, label, onDark = false }: { target: Target; label: string; onDark?: boolean }) {
  const style = onDark
    ? target === 'candidate' ? 'bg-hero-accent/15 text-hero-accent' : 'bg-hero-foreground/10 text-hero-muted'
    : target === 'candidate'
      ? 'bg-candidate/10 text-candidate'
      : target === 'baseline' ? 'bg-baseline/15 text-baseline' : 'bg-secondary text-secondary-foreground';
  return (
    <span className={clsx('inline-flex max-w-full items-center gap-100 rounded-full px-200 py-100-nudge text-200 leading-200 font-semibold', style)}>
      {target === 'both' ? (
        <span aria-hidden="true" className="flex shrink-0 gap-100-nudge">
          <span className="size-200 rounded-full bg-baseline" />
          <span className="size-200 rounded-full bg-candidate" />
        </span>
      ) : (
        <span aria-hidden="true" className={clsx('size-200 shrink-0 rounded-full', target === 'candidate' ? 'bg-candidate' : 'bg-baseline', onDark && target === 'candidate' && 'bg-hero-accent')} />
      )}
      <span className="truncate">{label}</span>
    </span>
  );
}
const verdictInfo: Record<GroupVerdict | 'no-data', { label: string; icon: LucideIcon }> = {
  passed: { label: 'Passed', icon: CircleCheck },
  failed: { label: 'Failed', icon: CircleX },
  mixed: { label: 'Partly passed', icon: CircleAlert },
  error: { label: 'Bench error', icon: TriangleAlert },
  skipped: { label: 'Skipped', icon: Clock },
  'no-data': { label: 'No data', icon: Clock },
};

export function VerdictBadge({ verdict, label }: { verdict: GroupVerdict | 'no-data'; label?: string }) {
  const info = verdictInfo[verdict];
  const Icon = info.icon;
  return (
    <span className={clsx('inline-flex shrink-0 items-center gap-100 rounded-full px-200 py-100-nudge text-200 leading-200 font-semibold', toneSoft[verdictTone(verdict)])}>
      <Icon className="icon-size-100" aria-hidden="true" />
      {label ?? info.label}
    </span>
  );
}

const statusInfo: Record<string, { label: string; tone: Tone | 'primary'; icon: LucideIcon; spin?: boolean }> = {
  queued: { label: 'Queued', tone: 'neutral', icon: Clock },
  running: { label: 'Running', tone: 'primary', icon: LoaderCircle, spin: true },
  done: { label: 'Done', tone: 'success', icon: CircleCheck },
  complete: { label: 'Complete', tone: 'success', icon: CircleCheck },
  completed: { label: 'Complete', tone: 'success', icon: CircleCheck },
  completed_with_errors: { label: 'Some errors', tone: 'warning', icon: TriangleAlert },
  partial: { label: 'Partial', tone: 'danger', icon: CircleX },
  failed: { label: 'Failed', tone: 'danger', icon: CircleX },
  cancelled: { label: 'Cancelled', tone: 'neutral', icon: CircleX },
};

export function StatusPill({ status }: { status: string }) {
  const info = statusInfo[status] ?? { label: status.replaceAll('_', ' '), tone: 'neutral' as const, icon: CircleAlert };
  const Icon = info.icon;
  return (
    <span
      className={clsx(
        'inline-flex shrink-0 items-center gap-100 rounded-full px-200 py-100-nudge text-200 leading-200 font-semibold',
        info.tone === 'primary' ? 'bg-primary/10 text-primary' : toneSoft[info.tone],
      )}
    >
      <Icon className={clsx('icon-size-100', info.spin && 'animate-spin')} aria-hidden="true" />
      {info.label}
    </span>
  );
}

export function OutcomeChip({
  outcome,
  count,
  active = false,
  onClick,
}: {
  outcome: Outcome;
  count?: number;
  active?: boolean;
  onClick?(): void;
}) {
  const content = (
    <>
      <span aria-hidden="true" className={clsx('size-200 rounded-full', toneDot[outcome.tone])} />
      {outcome.label}
      {count === undefined ? null : <span className="font-numeric tabular-nums opacity-70">{count}</span>}
    </>
  );
  const base = 'inline-flex items-center gap-200 rounded-full border px-300 py-100 text-200 leading-200 font-semibold';
  if (!onClick) {
    return <span className={clsx(base, 'border-transparent', toneSoft[outcome.tone])} title={outcome.explanation}>{content}</span>;
  }
  return (
    <button
      type="button"
      aria-pressed={active}
      title={outcome.explanation}
      onClick={onClick}
      className={clsx(
        base,
        focusRing,
        'transition-colors',
        active ? 'border-foreground bg-foreground text-background' : 'border-border bg-card text-foreground hover:bg-accent',
      )}
    >
      {content}
    </button>
  );
}

const toneDot: Record<Tone, string> = {
  success: 'bg-success',
  danger: 'bg-danger',
  warning: 'bg-warning',
  neutral: 'bg-muted-foreground/40',
};

const ledStyle: Record<Tone, string> = {
  success: 'bg-success shadow-led-success',
  danger: 'bg-danger shadow-led-danger',
  warning: 'bg-warning shadow-led-warning',
  neutral: 'border border-dashed border-muted-foreground/50 bg-transparent',
};

/** One Copilot answer, shown as a signal light. */
export function Led({
  status,
  label,
  selected = false,
  size = 'sm',
  onClick,
}: {
  status: RunResultRecord['status'];
  label: string;
  selected?: boolean;
  size?: 'sm' | 'lg';
  onClick?(): void;
}) {
  const className = clsx(
    'inline-block shrink-0 rounded-md',
    size === 'lg' ? 'size-led-lg' : 'size-led',
    ledStyle[statusTone(status)],
  );
  if (!onClick) return <span role="img" aria-label={label} title={label} className={className} />;
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={selected}
      title={label}
      onClick={onClick}
      className={clsx(
        className,
        focusRing,
        'transition-transform hover:scale-110',
        selected && 'ring-2 ring-foreground ring-offset-2 ring-offset-card',
      )}
    />
  );
}

export function SegmentedControl<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string; count?: number }>;
  onChange(value: T): void;
}) {
  return (
    <div role="group" aria-label={label} className="inline-flex flex-wrap rounded-xl bg-muted p-100">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
          className={clsx(
            'inline-flex items-center gap-200 rounded-lg px-300 py-100 text-300 leading-300 font-semibold transition-colors',
            focusRing,
            value === option.value ? 'bg-card text-foreground shadow-2' : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {option.label}
          {option.count === undefined ? null : (
            <span className="rounded-full bg-muted px-200 text-200 leading-200 font-numeric tabular-nums">{option.count}</span>
          )}
        </button>
      ))}
    </div>
  );
}

const barFill = {
  baseline: 'bg-baseline',
  candidate: 'bg-candidate',
  success: 'bg-success',
  danger: 'bg-danger',
  warning: 'bg-warning',
  neutral: 'bg-muted-foreground/40',
} as const;

export function RateBar({
  rate,
  label,
  threshold,
  accent,
  thick = false,
}: {
  rate: number | null;
  label: string;
  threshold?: number;
  accent?: 'baseline' | 'candidate';
  thick?: boolean;
}) {
  const percent = rate === null ? 0 : Math.max(0, Math.min(1, rate)) * 100;
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(percent)}
      aria-valuetext={formatRate(rate)}
      className={clsx('relative w-full rounded-full bg-muted', thick ? 'h-300' : 'h-200')}
    >
      <div
        className={clsx('h-full rounded-full transition-[width] duration-700', barFill[accent ?? rateTone(rate)])}
        style={{ width: `${percent}%` }}
      />
      {threshold === undefined ? null : (
        <span
          aria-hidden="true"
          title={`Pass mark ${formatRate(threshold)}`}
          className="absolute -top-100 -bottom-100 w-100-nudge rounded-full bg-foreground/70"
          style={{ left: `calc(${Math.max(0, Math.min(1, threshold)) * 100}% - 1px)` }}
        />
      )}
    </div>
  );
}

const NUMERIC = /^[-−]?[$€£]?[\d.,]+%?$/u;

function isNumericColumn(table: PreviewTable, index: number): boolean {
  let seen = false;
  for (const row of table.rows) {
    const value = formatCell(row[index] ?? '');
    if (value === '') continue;
    if (!NUMERIC.test(value)) return false;
    seen = true;
  }
  return seen;
}

export function MiniTable({
  title,
  table,
  tone = 'neutral',
}: {
  title: string;
  table: PreviewTable | null;
  tone?: Tone;
}) {
  return (
    <figure className="min-w-0 overflow-hidden rounded-2xl border border-border bg-background">
      <figcaption className={clsx('flex items-center gap-200 border-b border-border px-300 py-200 text-200 leading-200 font-semibold uppercase tracking-wider', toneText[tone])}>
        <span aria-hidden="true" className={clsx('size-200 rounded-full', toneDot[tone])} />
        {title}
      </figcaption>
      {table ? (
        <div className="max-h-80 overflow-auto">
          <table className="w-full border-collapse text-left text-300 leading-300">
            <thead className="sticky top-0 bg-muted text-muted-foreground">
              <tr>
                {table.columns.map((column, index) => (
                  <th
                    key={`${column}-${index}`}
                    scope="col"
                    className={clsx('px-300 py-200 text-200 leading-200 font-semibold', isNumericColumn(table, index) && 'text-right')}
                  >
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {table.rows.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {row.map((cell, cellIndex) => (
                    <td
                      key={cellIndex}
                      className={clsx('px-300 py-200', isNumericColumn(table, cellIndex) && 'text-right font-numeric tabular-nums')}
                    >
                      {formatCell(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {table.more ? <p className="px-300 py-200 text-200 text-muted-foreground">…and {table.more}</p> : null}
        </div>
      ) : (
        <p className="px-300 py-400 text-300 text-muted-foreground">No table captured.</p>
      )}
    </figure>
  );
}

export function Kpi({
  label,
  value,
  detail,
  tone = 'neutral',
  icon: Icon,
}: {
  label: string;
  value: string;
  detail?: string;
  tone?: Tone;
  icon?: LucideIcon;
}) {
  return (
    <div className="min-w-0 rounded-2xl border border-border bg-card p-400">
      <p className="flex items-center gap-200 text-200 leading-200 font-semibold uppercase tracking-wider text-muted-foreground">
        {Icon ? <Icon className={clsx('icon-size-200', toneText[tone])} aria-hidden="true" /> : null}
        {label}
      </p>
      <p className={clsx('mt-200 font-numeric text-hero-700 leading-hero-700 font-bold tabular-nums', tone === 'neutral' ? 'text-foreground' : toneText[tone])}>
        {value}
      </p>
      {detail ? <p className="mt-100 truncate text-200 leading-200 text-muted-foreground" title={detail}>{detail}</p> : null}
    </div>
  );
}

export function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setState('copied');
    } catch {
      setState('failed');
    }
    window.setTimeout(() => setState('idle'), 1800);
  }
  return (
    <button type="button" onClick={() => void copy()} className={buttonClass('secondary', 'sm')}>
      {state === 'copied' ? <Check className="icon-size-100" aria-hidden="true" /> : <Copy className="icon-size-100" aria-hidden="true" />}
      {state === 'copied' ? 'Copied' : state === 'failed' ? 'Copy failed' : label}
    </button>
  );
}

/** Broadcast-style mark: a signal light with rings. */
export function BrandMark() {
  return (
    <span aria-hidden="true" className="relative grid size-1000 shrink-0 place-items-center rounded-2xl bg-linear-to-br from-primary to-live shadow-glow">
      <span className="absolute inset-100-nudge rounded-xl border border-hero-foreground/30" />
      <span className="size-300 rounded-full bg-hero-foreground shadow-glow" />
    </span>
  );
}
