import type { RunResultRecord } from '@rayfin-app/shared';

import type { GroupVerdict, Tone } from './insights';

export const focusRing =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background';

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'hero' | 'heroGhost';

const buttonVariants: Record<ButtonVariant, string> = {
  primary: 'bg-primary text-primary-foreground shadow-2 hover:bg-primary/90',
  secondary: 'border border-border bg-card text-foreground shadow-2 hover:bg-accent',
  ghost: 'text-foreground hover:bg-accent',
  danger: 'border border-danger/40 bg-card text-danger hover:bg-danger/10',
  hero: 'bg-hero-accent text-hero shadow-4 hover:bg-hero-accent/90',
  heroGhost: 'border border-hero-line bg-hero-foreground/5 text-hero-foreground hover:bg-hero-foreground/10',
};

export function buttonClass(variant: ButtonVariant = 'secondary', size: 'sm' | 'md' = 'md'): string {
  return [
    'inline-flex shrink-0 items-center justify-center gap-200 rounded-lg font-semibold transition-colors',
    'disabled:cursor-not-allowed disabled:opacity-60',
    focusRing,
    size === 'sm' ? 'px-300 py-100 text-200 leading-200' : 'px-400 py-200 text-300 leading-300',
    buttonVariants[variant],
  ].join(' ');
}

export const inputClass = [
  'w-full rounded-lg border border-input bg-background px-300 py-200 text-300 font-normal text-foreground',
  focusRing,
].join(' ');

export const toneText: Record<Tone, string> = {
  success: 'text-success',
  danger: 'text-danger',
  warning: 'text-warning',
  neutral: 'text-muted-foreground',
};

export const toneSoft: Record<Tone, string> = {
  success: 'bg-success/10 text-success',
  danger: 'bg-danger/10 text-danger',
  warning: 'bg-warning/10 text-warning',
  neutral: 'bg-muted text-muted-foreground',
};

export const toneSolid: Record<Tone, string> = {
  success: 'bg-success',
  danger: 'bg-danger',
  warning: 'bg-warning',
  neutral: 'bg-muted-foreground/30',
};

export const toneBorder: Record<Tone, string> = {
  success: 'border-success/40',
  danger: 'border-danger/50',
  warning: 'border-warning/50',
  neutral: 'border-border',
};

export function statusTone(status: RunResultRecord['status']): Tone {
  if (status === 'passed') return 'success';
  if (status === 'failed') return 'danger';
  if (status === 'error') return 'warning';
  return 'neutral';
}

export function verdictTone(verdict: GroupVerdict | 'no-data'): Tone {
  if (verdict === 'passed') return 'success';
  if (verdict === 'failed') return 'danger';
  if (verdict === 'mixed' || verdict === 'error') return 'warning';
  return 'neutral';
}

/** Rate colour: green at 90%+, amber from 67%, red below. */
export function rateTone(rate: number | null): Tone {
  if (rate === null) return 'neutral';
  if (rate >= 0.9) return 'success';
  if (rate >= 0.67) return 'warning';
  return 'danger';
}

export function variantLabel(variantIndex: number): string {
  return variantIndex === 0 ? 'Main prompt' : `Wording ${variantIndex + 1}`;
}
