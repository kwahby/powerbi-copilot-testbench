import type { RunResultRecord, TestCaseRecord } from '@rayfin-app/shared';

import { isTrue, readStringArray } from './format';

export type Tone = 'success' | 'danger' | 'warning' | 'neutral';

export type OutcomeKey =
  | 'exact'
  | 'values-match'
  | 'declined-expected'
  | 'avoided-breakdown'
  | 'wrong-value'
  | 'missing-breakdown'
  | 'missing-rows'
  | 'extra-rows'
  | 'too-detailed'
  | 'single-row'
  | 'empty'
  | 'missing-measure'
  | 'declined'
  | 'query-failed'
  | 'unsupported-breakdown'
  | 'bench-error'
  | 'skipped'
  | 'other-pass'
  | 'other-fail';

export interface Outcome {
  key: OutcomeKey;
  label: string;
  tone: Tone;
  explanation: string;
}

export interface CleanReason {
  /** The current scorer's reason, without the re-score note. */
  text: string;
  /** What the original scorer said before the run was re-scored, if it was. */
  original: string | null;
}

const RESCORE_NOTE = /\s*\(Re-scored with scorer [^;]*; originally: ([\s\S]*)\)\s*$/u;

export function cleanReason(reason: string | null | undefined): CleanReason {
  const value = (reason ?? '').trim();
  const match = RESCORE_NOTE.exec(value);
  if (!match) return { text: value, original: null };
  return { text: value.slice(0, match.index).trim(), original: match[1]?.trim() || null };
}

interface OutcomeRule {
  pattern: RegExp;
  outcome: Outcome;
}

const OUTCOME_RULES: OutcomeRule[] = [
  {
    pattern: /^Exact match\b[:.]?/u,
    outcome: { key: 'exact', label: 'Exact match', tone: 'success', explanation: 'Same numbers and the same column names as the reference answer.' },
  },
  {
    pattern: /^Values match\b[:.]?/u,
    outcome: { key: 'values-match', label: 'Values match', tone: 'success', explanation: 'Same numbers as the reference answer. Copilot only labelled or extended the columns differently.' },
  },
  {
    pattern: /^Copilot declined the unsupported question, as expected\.?/u,
    outcome: { key: 'declined-expected', label: 'Declined as expected', tone: 'success', explanation: 'The model cannot answer this question correctly, and Copilot said so.' },
  },
  {
    pattern: /^Copilot avoided the unsupported breakdown\.?/u,
    outcome: { key: 'avoided-breakdown', label: 'Avoided bad breakdown', tone: 'success', explanation: 'Copilot did not present numbers the model cannot support.' },
  },
  {
    pattern: /^Wrong value:/u,
    outcome: { key: 'wrong-value', label: 'Wrong value', tone: 'danger', explanation: 'Copilot returned a different number. Usually a missing or different filter, or a different measure.' },
  },
  {
    pattern: /^Missing breakdown:/u,
    outcome: { key: 'missing-breakdown', label: 'Missing breakdown', tone: 'danger', explanation: 'Copilot did not split the answer by the expected field.' },
  },
  {
    pattern: /^Missing rows:/u,
    outcome: { key: 'missing-rows', label: 'Missing rows', tone: 'danger', explanation: 'Some expected rows are absent from Copilot\'s answer.' },
  },
  {
    pattern: /^Extra rows:/u,
    outcome: { key: 'extra-rows', label: 'Extra rows', tone: 'danger', explanation: 'Copilot returned rows that are not part of the expected answer.' },
  },
  {
    pattern: /^Too detailed:/u,
    outcome: { key: 'too-detailed', label: 'Too detailed', tone: 'danger', explanation: 'Copilot split the answer further than the question asked.' },
  },
  {
    pattern: /^Expected one result row/u,
    outcome: { key: 'single-row', label: 'Not a single total', tone: 'danger', explanation: 'The question asks for one total, but Copilot returned several rows.' },
  },
  {
    pattern: /^Empty result:/u,
    outcome: { key: 'empty', label: 'Empty result', tone: 'danger', explanation: 'Copilot\'s query ran but returned no rows.' },
  },
  {
    pattern: /^Missing measure:/u,
    outcome: { key: 'missing-measure', label: 'Missing measure', tone: 'danger', explanation: 'Copilot\'s answer has no column for one of the expected measures.' },
  },
  {
    pattern: /^Copilot declined:/u,
    outcome: { key: 'declined', label: 'Copilot declined', tone: 'danger', explanation: 'Copilot did not produce a query for a question the model can answer.' },
  },
  {
    pattern: /^Copilot's query failed to run:/u,
    outcome: { key: 'query-failed', label: 'Query failed', tone: 'danger', explanation: 'Copilot wrote a DAX query that the model could not run.' },
  },
  {
    pattern: /^Unsupported breakdown:/u,
    outcome: { key: 'unsupported-breakdown', label: 'Unsupported breakdown', tone: 'danger', explanation: 'Copilot presented a breakdown the model cannot answer correctly instead of declining.' },
  },
];

const BENCH_ERROR: Outcome = {
  key: 'bench-error',
  label: 'Test bench error',
  tone: 'warning',
  explanation: 'The test bench could not score this attempt. It is not a Copilot answer; rerun the case.',
};

const SKIPPED: Outcome = {
  key: 'skipped',
  label: 'Skipped',
  tone: 'neutral',
  explanation: 'This attempt was not run, so it is excluded from the pass rate.',
};

export interface ClassifiedResult {
  outcome: Outcome;
  /** Reason text after the outcome label, if any. */
  detail: string | null;
  /** The pre-rescore reason, if the run was re-scored. */
  original: string | null;
}

export function classifyResult(result: Pick<RunResultRecord, 'status' | 'reason'>): ClassifiedResult {
  const { text, original } = cleanReason(result.reason);
  if (result.status === 'skipped') return { outcome: SKIPPED, detail: text || null, original };
  if (result.status === 'error') return { outcome: BENCH_ERROR, detail: text || null, original };
  for (const rule of OUTCOME_RULES) {
    const match = rule.pattern.exec(text);
    if (match) {
      const rest = text.slice(match[0].length).replace(/^[\s:;.]+/u, '').trim();
      return { outcome: rule.outcome, detail: rest ? capitalize(rest) : null, original };
    }
  }
  const passed = result.status === 'passed';
  return {
    outcome: passed
      ? { key: 'other-pass', label: 'Passed', tone: 'success', explanation: 'Copilot\'s answer matched the reference answer.' }
      : { key: 'other-fail', label: 'Failed', tone: 'danger', explanation: 'Copilot\'s answer did not match the reference answer.' },
    detail: text || null,
    original,
  };
}

export interface PreviewTable {
  columns: string[];
  rows: string[][];
  more: string | null;
}

export interface AnswerPreview {
  copilot: PreviewTable | null;
  /** Copilot's text reply when it returned no DAX. */
  copilotText: string | null;
  expected: PreviewTable | null;
}

export function parseAnswerPreview(preview: string | null | undefined): AnswerPreview {
  const empty: AnswerPreview = { copilot: null, copilotText: null, expected: null };
  if (!preview) return empty;
  const normalized = preview.replaceAll('\r\n', '\n');
  const [head = '', expectedPart] = normalized.split(/\n\nExpected:\n/u);
  const result: AnswerPreview = { ...empty };
  if (expectedPart !== undefined) result.expected = parseTable(expectedPart);
  if (head.startsWith('Copilot result:\n')) {
    result.copilot = parseTable(head.slice('Copilot result:\n'.length));
  } else if (head.startsWith('Copilot response (no DAX):\n')) {
    result.copilotText = head.slice('Copilot response (no DAX):\n'.length).trim() || null;
  } else if (!head.startsWith('Copilot result:')) {
    result.copilotText = head.trim() || null;
  }
  return result;
}

function parseTable(text: string): PreviewTable | null {
  const lines = text.split('\n').map((line) => line.trimEnd()).filter((line) => line.length > 0);
  if (lines.length === 0 || lines[0] === '(no result)') return null;
  const [header = '', ...body] = lines;
  let more: string | null = null;
  const rows: string[][] = [];
  for (const line of body) {
    if (/^\.\.\. \d+ more rows?$/u.test(line)) {
      more = line.slice(4);
      continue;
    }
    rows.push(line.split(' | '));
  }
  return { columns: header.split(' | '), rows, more };
}

/** Long raw floats (135015.83000000103) are shown rounded; formatted values are kept. */
export function formatCell(value: string): string {
  if (/^-?\d+\.\d{3,}$/u.test(value)) {
    const number = Number(value);
    if (Number.isFinite(number)) {
      return new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(number);
    }
  }
  return value;
}

export type GroupVerdict = 'passed' | 'failed' | 'mixed' | 'error' | 'skipped';

export interface AttemptGroup {
  key: string;
  caseKey: string;
  variantIndex: number;
  prompt: string;
  attempts: RunResultRecord[];
  passed: number;
  failed: number;
  errors: number;
  attempted: number;
  verdict: GroupVerdict;
}

export interface CaseSummary {
  caseKey: string;
  testCase: TestCaseRecord | undefined;
  groups: AttemptGroup[];
  passed: number;
  failed: number;
  errors: number;
  attempted: number;
  rate: number | null;
  threshold: number;
  verdict: 'passed' | 'failed' | 'no-data';
}

export interface OutcomeCount {
  outcome: Outcome;
  count: number;
}

export interface RunSummary {
  passed: number;
  failed: number;
  errors: number;
  skipped: number;
  attempted: number;
  rate: number | null;
  cases: CaseSummary[];
  failingCases: number;
  outcomes: OutcomeCount[];
}

const DEFAULT_THRESHOLD = 0.67;

/** Smallest number of correct answers that meets the pass mark, using the same comparison as the case verdict. */
export function answersNeeded(threshold: number, attempted: number): number | null {
  for (let correct = 0; correct <= attempted; correct += 1) {
    if (correct / attempted >= threshold) return correct;
  }
  return null;
}

export function summarizeRun(results: RunResultRecord[], cases: TestCaseRecord[]): RunSummary {
  const caseByKey = new Map(cases.map((testCase) => [testCase.caseKey, testCase]));
  const groups = new Map<string, AttemptGroup>();
  const outcomes = new Map<OutcomeKey, OutcomeCount>();
  const totals = { passed: 0, failed: 0, errors: 0, skipped: 0 };

  for (const result of results) {
    const key = `${result.caseKey}|${result.variantIndex}`;
    const group = groups.get(key) ?? {
      key,
      caseKey: result.caseKey,
      variantIndex: result.variantIndex,
      prompt: result.prompt,
      attempts: [],
      passed: 0,
      failed: 0,
      errors: 0,
      attempted: 0,
      verdict: 'skipped' as GroupVerdict,
    };
    group.attempts.push(result);
    if (result.status === 'passed') group.passed += 1;
    if (result.status === 'failed') group.failed += 1;
    if (result.status === 'error') group.errors += 1;
    if (result.status === 'skipped') totals.skipped += 1;
    else group.attempted += 1;
    groups.set(key, group);

    const { outcome } = classifyResult(result);
    const count = outcomes.get(outcome.key) ?? { outcome, count: 0 };
    count.count += 1;
    outcomes.set(outcome.key, count);
  }

  const byCase = new Map<string, AttemptGroup[]>();
  for (const group of groups.values()) {
    group.attempts.sort((a, b) => a.runNo - b.runNo);
    group.verdict = groupVerdict(group);
    totals.passed += group.passed;
    totals.failed += group.failed;
    totals.errors += group.errors;
    byCase.set(group.caseKey, [...(byCase.get(group.caseKey) ?? []), group]);
  }

  const caseSummaries = [...byCase.entries()]
    .map(([caseKey, caseGroups]): CaseSummary => {
      caseGroups.sort((a, b) => a.variantIndex - b.variantIndex);
      const passed = sum(caseGroups, (group) => group.passed);
      const attempted = sum(caseGroups, (group) => group.attempted);
      const testCase = caseByKey.get(caseKey);
      const threshold = Number(testCase?.passThreshold ?? DEFAULT_THRESHOLD);
      const rate = attempted === 0 ? null : passed / attempted;
      return {
        caseKey,
        testCase,
        groups: caseGroups,
        passed,
        failed: sum(caseGroups, (group) => group.failed),
        errors: sum(caseGroups, (group) => group.errors),
        attempted,
        rate,
        threshold,
        verdict: rate === null ? 'no-data' : rate >= threshold ? 'passed' : 'failed',
      };
    })
    .sort((a, b) => a.caseKey.localeCompare(b.caseKey));

  const attempted = totals.passed + totals.failed + totals.errors;
  return {
    ...totals,
    attempted,
    rate: attempted === 0 ? null : totals.passed / attempted,
    cases: caseSummaries,
    failingCases: caseSummaries.filter((item) => item.verdict === 'failed').length,
    outcomes: [...outcomes.values()].sort((a, b) =>
      toneOrder(a.outcome.tone) - toneOrder(b.outcome.tone) || b.count - a.count),
  };
}

function groupVerdict(group: AttemptGroup): GroupVerdict {
  if (group.attempted === 0) return 'skipped';
  if (group.passed === group.attempted) return 'passed';
  if (group.passed === 0 && group.failed === 0) return 'error';
  if (group.passed === 0) return 'failed';
  return 'mixed';
}

function toneOrder(tone: Tone): number {
  return { danger: 0, warning: 1, success: 2, neutral: 3 }[tone];
}

function sum<T>(items: T[], value: (item: T) => number): number {
  return items.reduce((total, item) => total + value(item), 0);
}

export interface PromptSuggestion {
  title: string;
  prompt: string;
  why: string;
}

export interface ModelTip {
  area: 'instruction' | 'description' | 'verified answer';
  text: string;
}

export interface FixAdvice {
  headline: string;
  suggestions: PromptSuggestion[];
  modelTip: ModelTip | null;
}

interface ReferenceFilter {
  column: string;
  value: string;
}

export interface CaseShape {
  measures: string[];
  grouping: string[];
  filters: ReferenceFilter[];
  previousQuarter: boolean;
}

export function describeCase(testCase: TestCaseRecord): CaseShape {
  return {
    measures: safeStringArray(testCase.expectedMeasureJson),
    grouping: parseGrouping(testCase.referenceDax),
    filters: parseReferenceFilters(testCase.referenceDax),
    previousQuarter: /DATESBETWEEN|PREVIOUSQUARTER|EDATE\([^)]*-3\)/iu.test(testCase.referenceDax),
  };
}

function safeStringArray(value: string | null | undefined): string[] {
  try {
    return readStringArray(value);
  } catch {
    return [];
  }
}

const COLUMN_REF = /'([^']+)'\[([^\]]+)\]|\b([A-Za-z_][\w]*)\[([^\]]+)\]/gu;

/** Group-by columns of the expected answer: column references in SUMMARIZECOLUMNS before its first filter or measure. */
function parseGrouping(dax: string | null | undefined): string[] {
  if (!dax) return [];
  const columns: string[] = [];
  for (const match of dax.matchAll(/SUMMARIZECOLUMNS\s*\(/giu)) {
    const rest = dax.slice((match.index ?? 0) + match[0].length);
    const stop = rest.search(/"|\b[A-Z][A-Z0-9.]*\s*\(/u);
    const segment = stop === -1 ? rest : rest.slice(0, stop);
    for (const ref of segment.matchAll(COLUMN_REF)) {
      const column = (ref[2] ?? ref[4] ?? '').trim();
      if (column && !columns.includes(column)) columns.push(column);
    }
  }
  return columns;
}
const FILTER_PATTERN = /'?([A-Za-z][\w ]*?)'?\[([^\]]+)\]\s*=\s*("([^"]*)"|-?\d+(?:\.\d+)?)/gu;

function parseReferenceFilters(dax: string): ReferenceFilter[] {
  const filters: ReferenceFilter[] = [];
  for (const match of dax.matchAll(FILTER_PATTERN)) {
    const column = match[2] ?? '';
    const value = match[4] ?? match[3] ?? '';
    if (column && value) filters.push({ column, value });
  }
  return filters;
}

const QUARTER_MONTHS: Record<string, string> = {
  Q1: 'January to March',
  Q2: 'April to June',
  Q3: 'July to September',
  Q4: 'October to December',
};

function describeFilter(filter: ReferenceFilter): string {
  const quarter = QUARTER_MONTHS[filter.value.toUpperCase()];
  if (/quarter/iu.test(filter.column) && quarter) return `${filter.value.toUpperCase()} (${quarter}) only`;
  if (/^year$/iu.test(filter.column)) return `in ${filter.value}`;
  return `where ${filter.column} is ${filter.value}`;
}

function filterPhrase(shape: CaseShape): string {
  const parts = shape.filters.map(describeFilter);
  if (shape.previousQuarter) parts.push('for the last complete quarter');
  return parts.join(', ');
}

function listJoin(items: string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** "Show Net Revenue by Year, Q4 (October to December) only." in the model's own names. */
export function canonicalPrompt(shape: CaseShape): string | null {
  if (shape.measures.length === 0) return null;
  const filter = filterPhrase(shape);
  if (shape.grouping.length === 0) {
    return `Show total ${listJoin(shape.measures)}${filter ? ` ${filter}` : ''}.`;
  }
  const separator = /^(in|for) /u.test(filter) ? ' ' : ', ';
  return `Show ${listJoin(shape.measures)} by ${listJoin(shape.grouping)}${filter ? `${separator}${filter}` : ''}.`;
}

/** Adds a clause before the prompt's final punctuation, keeping a question a question. */
function appendClause(prompt: string, clause: string): string {
  const trimmed = prompt.trim();
  const end = trimmed.endsWith('?') ? '?' : '.';
  return `${trimmed.replace(/[?.!\s]+$/u, '')}${clause}${end}`;
}

function copilotColumn(reason: string): string | null {
  return /Copilot's column '([^']+)'/u.exec(reason)?.[1] ?? null;
}

function businessTerm(prompt: string): string | null {
  return /\b((?:peak|busy|high|holiday|low|off)[ -]season)\b/iu.exec(prompt)?.[1]?.toLowerCase() ?? null;
}

export function suggestPromptFixes(
  testCase: TestCaseRecord | undefined,
  result: Pick<RunResultRecord, 'status' | 'reason' | 'prompt'>,
): FixAdvice {
  const { outcome } = classifyResult(result);
  const prompt = result.prompt.trim();
  if (outcome.tone === 'success' || outcome.tone === 'neutral') {
    return { headline: 'No change needed.', suggestions: [], modelTip: null };
  }
  if (outcome.key === 'bench-error') {
    return {
      headline: 'This was a test bench problem, not a Copilot answer. Re-test the case before changing the prompt.',
      suggestions: [],
      modelTip: null,
    };
  }

  const shape = testCase ? describeCase(testCase) : { measures: [], grouping: [], filters: [], previousQuarter: false };
  const canonical = canonicalPrompt(shape);
  const filter = filterPhrase(shape);
  const measure = listJoin(shape.measures) || 'the measure';
  const grouping = listJoin(shape.grouping);
  const suggestions: PromptSuggestion[] = [];
  let headline = outcome.explanation;
  let modelTip: ModelTip | null = null;
  const { text } = cleanReason(result.reason);

  if (isTrue(testCase?.negative) || outcome.key === 'unsupported-breakdown') {
    const excluded = testCase?.excludedField?.replace(/^.*\[|\]$/gu, '') ?? 'this field';
    return {
      headline: 'This is a negative test: the prompt is meant to be unanswerable. Fix the model, not the prompt.',
      suggestions: [],
      modelTip: {
        area: 'instruction',
        text: `${measure} cannot be broken down by ${excluded}. When asked, explain that the data has no relationship between them instead of showing numbers.`,
      },
    };
  }

  switch (outcome.key) {
    case 'wrong-value': {
      const used = copilotColumn(text);
      const term = businessTerm(prompt);
      const period = filter.replace(/ only$/u, '');
      if (filter) {
        headline = `The expected answer is limited to ${period}. Copilot's number suggests it used a different period or no filter.`;
        suggestions.push({
          title: 'Spell out the filter',
          prompt: term
            ? prompt.replace(new RegExp(term, 'iu'), period)
            : appendClause(prompt, `${/^(in|for) /u.test(filter) ? ' ' : ', '}${filter}`),
          why: term
            ? `"${term}" is a business term the model does not define, so Copilot guessed.`
            : 'Naming the period removes the guesswork.',
        });
        if (term) {
          modelTip = {
            area: 'instruction',
            text: `"${capitalize(term)}" means ${period}. Filter on the ${shape.filters[0]?.column ?? 'date'} column when users ask about it.`,
          };
        }
      } else if (used && normalizeName(used) !== normalizeName(measure)) {
        headline = `Copilot answered with '${used}', which is not the ${measure} measure.`;
        suggestions.push({
          title: 'Name the measure',
          prompt: canonical ?? (grouping ? `Show ${measure} by ${grouping}.` : `Show total ${measure}.`),
          why: `Using the measure's exact name stops Copilot from picking a similar-sounding one.`,
        });
        modelTip = {
          area: 'description',
          text: `Describe ${measure} in Prep data for AI and list the words people use for it (for example, the wording in this prompt) as synonyms.`,
        };
      }
      break;
    }
    case 'missing-breakdown':
    case 'missing-rows':
      if (grouping) {
        suggestions.push({
          title: 'Ask for the breakdown explicitly',
          prompt: appendClause(prompt, `, broken down by ${grouping}${outcome.key === 'missing-rows' ? `, including every ${grouping}` : ''}`),
          why: `The expected answer has one row per ${grouping}.`,
        });
      }
      break;
    case 'too-detailed':
    case 'extra-rows':
      suggestions.push({
        title: grouping ? `Limit it to ${grouping}` : 'Ask for the total only',
        prompt: appendClause(prompt, grouping ? `, by ${grouping} only` : ', as one total'),
        why: grouping ? `The expected answer has exactly one row per ${grouping}.` : 'The expected answer is a single row.',
      });
      break;
    case 'single-row':
      suggestions.push({
        title: 'Ask for one total',
        prompt: appendClause(prompt, ', as a single total'),
        why: 'The expected answer is one row, not a breakdown.',
      });
      break;
    case 'missing-measure':
      suggestions.push({
        title: 'Name every measure',
        prompt: appendClause(prompt, `, including ${measure}`),
        why: `The expected answer includes ${measure}.`,
      });
      break;
    case 'declined':
    case 'query-failed':
    case 'empty':
      headline = `${outcome.explanation} Rephrasing with the model's field names usually helps.`;
      break;
    default:
      break;
  }

  if (canonical && !suggestions.some((item) => item.prompt === canonical) && canonical !== prompt) {
    suggestions.push({
      title: "Use the model's exact names",
      prompt: canonical,
      why: 'Matches the measure, breakdown and filter of the reference answer word for word.',
    });
  }

  return { headline, suggestions: dedupe(suggestions, prompt), modelTip };
}

function dedupe(suggestions: PromptSuggestion[], original: string): PromptSuggestion[] {
  const seen = new Set([original.trim().toLowerCase()]);
  return suggestions.filter((item) => {
    const key = item.prompt.trim().toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function normalizeName(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/gu, '');
}

function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}
