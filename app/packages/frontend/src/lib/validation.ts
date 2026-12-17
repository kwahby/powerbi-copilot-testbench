import type { ValidationResult, ValidationSide } from './bench-data';
import type { PreviewTable } from './insights';

/** `Region[Region]` → "Region", `[Net Revenue]` → "Net Revenue", `'Sales'[Amount]` → "Amount". */
export function cleanColumnName(name: string): string {
  const match = /\[([^\]]+)\]\s*$/u.exec(name);
  return (match?.[1] ?? name).trim();
}

/** Renders a cell the way the model returned it: formatted strings stay as they are. */
export function cellText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export function validationTable(side: ValidationSide | undefined, maxRows = 10): PreviewTable | null {
  if (!side?.ok || !Array.isArray(side.columns)) return null;
  const rows = (Array.isArray(side.rows) ? side.rows : [])
    .slice(0, maxRows)
    .map((row) => (Array.isArray(row) ? row.map(cellText) : [cellText(row)]));
  const total = Math.max(Number(side.rowCount) || 0, Array.isArray(side.rows) ? side.rows.length : 0);
  const hidden = total - rows.length;
  return {
    columns: side.columns.map(cleanColumnName),
    rows,
    more: hidden > 0 ? `${hidden} more ${hidden === 1 ? 'row' : 'rows'}` : null,
  };
}

export type ValidationVerdict = 'same' | 'differ' | 'error' | 'incomplete';

function cellKey(value: unknown): string {
  if (typeof value === 'number') return Number.isFinite(value) ? String(Number(value.toPrecision(10))) : String(value);
  return cellText(value).trim();
}

function rowSignature(side: ValidationSide): string[] {
  return (side.rows ?? []).map((row) => (Array.isArray(row) ? row.map(cellKey).join('\u241f') : cellKey(row))).sort();
}

/**
 * Do both models return the same answer? Compares row counts and the captured rows by value
 * (row order and column names are ignored, like the scorer).
 */
export function compareValidation(result: ValidationResult | null): ValidationVerdict {
  if (!result) return 'incomplete';
  const { baseline, candidate } = result;
  if ((baseline && !baseline.ok) || (candidate && !candidate.ok)) return 'error';
  if (!baseline || !candidate) return 'incomplete';
  if (Number(baseline.rowCount) !== Number(candidate.rowCount)) return 'differ';
  const left = rowSignature(baseline);
  const right = rowSignature(candidate);
  if (left.length !== right.length) return 'differ';
  return left.every((value, index) => value === right[index]) ? 'same' : 'differ';
}

/** Distinct measure suggestions from both sides, without names already chosen. */
export function measureSuggestions(
  result: ValidationResult | null,
  chosen: string[],
  suggest: (side: ValidationSide | undefined) => string[],
): string[] {
  if (!result) return [];
  const taken = new Set(chosen.map((item) => item.toLowerCase()));
  const names = [...suggest(result.baseline), ...suggest(result.candidate)].map(cleanColumnName);
  return [...new Set(names)].filter((name) => name && !taken.has(name.toLowerCase()));
}
