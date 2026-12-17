import type { TestRunRecord } from '@rayfin-app/shared';

export function formatRate(rate: number | null | undefined): string {
  return rate === null || rate === undefined
    ? '—'
    : new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 0 }).format(rate);
}

export function formatPoints(delta: number): string {
  const points = Math.round(delta * 100);
  return `${points > 0 ? '+' : points < 0 ? '−' : '±'}${Math.abs(points)} pts`;
}

export type ModelLabels = { baselineLabel: string; candidateLabel: string };

/** Display name for a target. Internal targets are 'baseline'/'candidate'; users see the project's labels. */
export function targetLabel(labels: ModelLabels, target: TestRunRecord['target'] | 'both'): string {
  if (target === 'both') return `${labels.baselineLabel} vs ${labels.candidateLabel}`;
  return target === 'baseline' ? labels.baselineLabel : labels.candidateLabel;
}

/** Semantic model name for a target. */
export function modelName(
  project: { baselineModelName: string; candidateModelName: string },
  target: TestRunRecord['target'],
): string {
  return target === 'baseline' ? project.baselineModelName : project.candidateModelName;
}

export function formatTime(value: Date | string | null | undefined): string {
  if (value === null || value === undefined) return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(date);
}

/** 0.01 → "1", 0.675 → "67.5" (for percentage inputs that store 0–1). */
export function toPercentInput(value: number): string {
  return String(Math.round(value * 1000) / 10);
}

export function fromPercentInput(value: string): number {
  const number = Number(value.replace(',', '.').replace('%', '').trim());
  return Number.isFinite(number) ? number / 100 : Number.NaN;
}

export function formatDate(value: Date | string | null | undefined): string {
  if (value === null || value === undefined) return 'Date unavailable';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return 'Date unavailable';
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

export function dateValue(value: Date | string | null | undefined): number {
  if (value === null || value === undefined) return 0;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? 0 : date.getTime();
}

export function readStringArray(value: string | null | undefined): string[] {
  if (!value) return [];
  const parsed: unknown = JSON.parse(value);
  if (!Array.isArray(parsed) || parsed.some((item) => typeof item !== 'string')) {
    throw new Error('The stored record contains an invalid text list.');
  }
  return parsed;
}

export function isTrue(value: boolean | 'true' | 'false' | null | undefined): boolean {
  return value === true || value === 'true';
}

export function humanizeCaseKey(caseKey: string): string {
  const text = caseKey.replaceAll('-', ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function humanizeCategory(category: string | null | undefined): string {
  if (!category) return 'Uncategorised';
  const text = category.replaceAll(/[_-]+/g, ' ').trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** A test case is shown by its question; the key is the fallback when the case was deleted. */
export function caseTitle(caseKey: string, testCase?: { prompt?: string | null } | null): string {
  return testCase?.prompt?.trim() || humanizeCaseKey(caseKey);
}
