import type { TestCaseRecord } from '@rayfin-app/shared';

/** One test case in an exported/imported JSON file (and in the bundled sample project). */
export interface CaseFileEntry {
  caseKey: string;
  category: string;
  prompt: string;
  variants: string[];
  referenceDax: string;
  expectedMeasures: string[];
  tolerancePct: number;
  runs: number;
  passThreshold: number;
  critical: boolean;
  negative: boolean;
  excludedField?: string | null;
  notes?: string | null;
}

export interface CaseFile {
  version: 2;
  cases: CaseFileEntry[];
}

export class CaseFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CaseFileError';
  }
}

export const LIMITS = {
  caseKey: 120,
  category: 100,
  prompt: 2000,
  variantsJson: 4000,
  referenceDax: 4000,
  expectedMeasureJson: 1000,
  excludedField: 256,
  notes: 2000,
} as const;

/** Turns any text into a lowercase, dash-separated key (max 120 characters). */
export function slugify(text: string): string {
  const slug = text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .slice(0, 60)
    .replace(/-+$/u, '');
  return slug || 'case';
}

/** Returns `base`, or `base-2`, `base-3`, … so the key is unique within `taken`. */
export function uniqueKey(base: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  const root = slugify(base);
  if (!used.has(root)) return root;
  for (let index = 2; ; index += 1) {
    const candidate = `${root}-${index}`;
    if (!used.has(candidate)) return candidate;
  }
}

export function caseToEntry(testCase: TestCaseRecord): CaseFileEntry {
  return {
    caseKey: testCase.caseKey,
    category: testCase.category,
    prompt: testCase.prompt,
    variants: parseTextList(testCase.variantsJson),
    referenceDax: testCase.referenceDax,
    expectedMeasures: parseTextList(testCase.expectedMeasureJson),
    tolerancePct: Number(testCase.tolerancePct),
    runs: Number(testCase.runs),
    passThreshold: Number(testCase.passThreshold),
    critical: testCase.critical === true || testCase.critical === 'true',
    negative: testCase.negative === true || testCase.negative === 'true',
    excludedField: testCase.excludedField ?? null,
    notes: testCase.notes ?? null,
  };
}

export function exportCaseFile(cases: TestCaseRecord[]): string {
  const file: CaseFile = { version: 2, cases: cases.map(caseToEntry) };
  return JSON.stringify(file, null, 2);
}

/** Parses and validates a test-case file. Accepts `{ cases: [...] }` or a bare array. */
export function parseCaseFile(text: string): CaseFileEntry[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new CaseFileError('The file is not valid JSON.');
  }
  const list = Array.isArray(parsed)
    ? parsed
    : isObject(parsed) && Array.isArray(parsed.cases)
      ? parsed.cases
      : null;
  if (!list) throw new CaseFileError('Expected a JSON object with a "cases" list.');
  if (list.length === 0) throw new CaseFileError('The file contains no test cases.');
  if (list.length > 200) throw new CaseFileError('A file can contain at most 200 test cases.');

  const seen = new Set<string>();
  return list.map((raw, index) => {
    const where = `Case ${index + 1}`;
    if (!isObject(raw)) throw new CaseFileError(`${where} is not an object.`);
    const prompt = requireText(raw.prompt, `${where}: prompt`, LIMITS.prompt);
    const caseKey = typeof raw.caseKey === 'string' && raw.caseKey.trim()
      ? slugify(raw.caseKey)
      : typeof raw.id === 'string' && raw.id.trim()
        ? slugify(raw.id)
        : slugify(prompt);
    if (seen.has(caseKey)) throw new CaseFileError(`${where}: the key "${caseKey}" is used twice.`);
    seen.add(caseKey);
    const variants = optionalTextList(raw.variants, `${where}: variants`);
    const expectedMeasures = optionalTextList(raw.expectedMeasures ?? raw.expectedMeasure, `${where}: expectedMeasures`);
    const entry: CaseFileEntry = {
      caseKey,
      category: optionalText(raw.category, LIMITS.category) ?? 'general',
      prompt,
      variants,
      referenceDax: requireText(raw.referenceDax, `${where}: referenceDax`, LIMITS.referenceDax),
      expectedMeasures,
      tolerancePct: numberIn(raw.tolerancePct, 0.01, 0, 1, `${where}: tolerancePct`),
      runs: Math.round(numberIn(raw.runs, 3, 1, 20, `${where}: runs`)),
      passThreshold: numberIn(raw.passThreshold, 0.67, 0, 1, `${where}: passThreshold`),
      critical: raw.critical === true,
      negative: raw.negative === true,
      excludedField: optionalText(raw.excludedField, LIMITS.excludedField),
      notes: optionalText(raw.notes ?? raw.negativeExpectation, LIMITS.notes),
    };
    if (JSON.stringify(entry.variants).length > LIMITS.variantsJson) {
      throw new CaseFileError(`${where}: the alternative wordings are too long.`);
    }
    return entry;
  });
}

export function parseTextList(value: string | null | undefined): string[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireText(value: unknown, label: string, max: number): string {
  if (typeof value !== 'string' || !value.trim()) throw new CaseFileError(`${label} is required.`);
  if (value.length > max) throw new CaseFileError(`${label} is longer than ${max} characters.`);
  return value.trim();
}

function optionalText(value: unknown, max: number): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  return value.trim().slice(0, max);
}

function optionalTextList(value: unknown, label: string): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new CaseFileError(`${label} must be a list of text values.`);
  }
  return value.map((item: string) => item.trim()).filter(Boolean);
}

function numberIn(value: unknown, fallback: number, min: number, max: number, label: string): number {
  if (value === undefined || value === null) return fallback;
  const number = typeof value === 'string' ? Number(value) : value;
  if (typeof number !== 'number' || !Number.isFinite(number) || number < min || number > max) {
    throw new CaseFileError(`${label} must be a number between ${min} and ${max}.`);
  }
  return number;
}
