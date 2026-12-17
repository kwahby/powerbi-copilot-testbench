import type { RunResultRecord, TestCaseRecord } from '@rayfin-app/shared';
import { describe, expect, it } from 'vitest';

import {
  answersNeeded,
  canonicalPrompt,
  classifyResult,
  cleanReason,
  describeCase,
  formatCell,
  parseAnswerPreview,
  suggestPromptFixes,
  summarizeRun,
} from './insights';

function testCase(overrides: Partial<TestCaseRecord>): TestCaseRecord {
  return {
    id: 'id',
    projectId: 'p',
    caseKey: 'case',
    category: 'simple',
    prompt: 'Prompt',
    variantsJson: '[]',
    referenceDax: 'EVALUATE ROW("x", 1)',
    reviewed: true,
    expectedMeasureJson: '["Net Revenue"]',
    expectedStatus: 'unchecked',
    updatedAt: '2026-01-01T00:00:00Z',
    tolerancePct: 0.01,
    runs: 3,
    passThreshold: 0.67,
    critical: false,
    negative: false,
    ...overrides,
  };
}

function result(overrides: Partial<RunResultRecord>): RunResultRecord {
  return {
    id: 'r',
    projectId: 'p',
    runId: 'run',
    caseKey: 'case',
    target: 'baseline',
    prompt: 'Prompt',
    variantIndex: 0,
    runNo: 1,
    status: 'passed',
    reason: 'Exact match: same values and columns.',
    durationMs: 1000,
    ...overrides,
  };
}

const peakSeason = testCase({
  caseKey: 'net-revenue-peak-season',
  category: 'business_term',
  prompt: 'What was net revenue during peak season by year?',
  referenceDax:
    "EVALUATE\n  CALCULATETABLE(\n    SUMMARIZECOLUMNS(\n      'Date'[Year],\n      \"Net Revenue\", [Net Revenue]\n    ),\n    'Date'[Quarter] = \"Q4\"\n  )\n  ORDER BY 'Date'[Year] ASC",
});

const streamsByYear = testCase({
  caseKey: 'streams-by-year',
  prompt: 'How many streams were there by year?',
  referenceDax: "EVALUATE\n  SUMMARIZECOLUMNS(\n    'Date'[Year],\n    \"Streams\", [Streams]\n  )",
  expectedMeasureJson: '["Streams"]',
});

describe('cleanReason', () => {
  it('separates the re-score note from the current reason', () => {
    expect(
      cleanReason(
        "Values match. Column names differ: Active Customers → 'Paying Customers'. (Re-scored with scorer v2; originally: different measure column: active customers)",
      ),
    ).toEqual({
      text: "Values match. Column names differ: Active Customers → 'Paying Customers'.",
      original: 'different measure column: active customers',
    });
  });

  it('keeps reasons without a note unchanged', () => {
    expect(cleanReason('Exact match: same values and columns.')).toEqual({
      text: 'Exact match: same values and columns.',
      original: null,
    });
  });
});

describe('classifyResult', () => {
  it('labels a wrong value as a failure with its detail', () => {
    const classified = classifyResult(
      result({
        status: 'failed',
        reason:
          "Wrong value: Net Revenue at 2026 is 270,360.79, expected $192,402 (40.5% off); Copilot's column 'Peak Season Net Revenue'. (Re-scored with scorer v2; originally: different measure column: net revenue)",
      }),
    );
    expect(classified.outcome.key).toBe('wrong-value');
    expect(classified.outcome.tone).toBe('danger');
    expect(classified.detail).toMatch(/^Net Revenue at 2026 is 270,360.79/u);
    expect(classified.original).toBe('different measure column: net revenue');
  });

  it('recognises value matches, expected declines and bench errors', () => {
    expect(classifyResult(result({ reason: 'Values match. Extra columns: Hours Watched.' })).outcome.key).toBe('values-match');
    expect(
      classifyResult(result({ reason: 'Copilot declined the unsupported question, as expected.' })).outcome.key,
    ).toBe('declined-expected');
    expect(
      classifyResult(result({ status: 'failed', reason: 'Copilot declined: it returned no DAX query for this question.' })).outcome.key,
    ).toBe('declined');
    expect(
      classifyResult(result({ status: 'error', reason: 'Reference query failed: timeout' })).outcome,
    ).toMatchObject({ key: 'bench-error', tone: 'warning' });
  });
});

describe('parseAnswerPreview', () => {
  it('splits Copilot and expected tables', () => {
    const preview = parseAnswerPreview(
      'Copilot result:\nYear | Peak Season Net Revenue\n2024 | 135015.83000000103\n2026 | 270360.79\n\nExpected:\nYear | Net Revenue\n2024 | $135,016\n... 2 more rows',
    );
    expect(preview.copilot).toEqual({
      columns: ['Year', 'Peak Season Net Revenue'],
      rows: [
        ['2024', '135015.83000000103'],
        ['2026', '270360.79'],
      ],
      more: null,
    });
    expect(preview.expected).toEqual({ columns: ['Year', 'Net Revenue'], rows: [['2024', '$135,016']], more: '2 more rows' });
  });

  it('reads text replies without DAX', () => {
    expect(parseAnswerPreview('Copilot response (no DAX):\nI cannot break streams down by plan.')).toEqual({
      copilot: null,
      copilotText: 'I cannot break streams down by plan.',
      expected: null,
    });
  });
});

describe('formatCell', () => {
  it('rounds raw floats but keeps formatted values', () => {
    expect(formatCell('135015.83000000103')).toBe('135,015.83');
    expect(formatCell('$135,016')).toBe('$135,016');
    expect(formatCell('2024')).toBe('2024');
  });
});

describe('summarizeRun', () => {
  it('groups attempts per prompt and applies the case threshold', () => {
    const results = [
      result({ caseKey: 'a', variantIndex: 0, runNo: 2 }),
      result({ caseKey: 'a', variantIndex: 0, runNo: 1 }),
      result({ caseKey: 'a', variantIndex: 1, runNo: 1, status: 'failed', reason: 'Empty result: none' }),
      result({ caseKey: 'b', variantIndex: 0, runNo: 1, status: 'failed', reason: 'Wrong value: x' }),
      result({ caseKey: 'b', variantIndex: 0, runNo: 2, status: 'error', reason: 'Reference query failed: x' }),
      result({ caseKey: 'b', variantIndex: 0, runNo: 3, status: 'skipped', reason: '' }),
    ];
    const summary = summarizeRun(results, [testCase({ caseKey: 'a' }), testCase({ caseKey: 'b' })]);

    expect(summary).toMatchObject({ passed: 2, failed: 2, errors: 1, skipped: 1, attempted: 5, failingCases: 2 });
    expect(summary.rate).toBeCloseTo(0.4);
    const [caseA, caseB] = summary.cases;
    expect(caseA).toMatchObject({ caseKey: 'a', verdict: 'failed', passed: 2, attempted: 3 });
    expect(caseA?.groups.map((group) => group.verdict)).toEqual(['passed', 'failed']);
    expect(caseA?.groups[0]?.attempts.map((attempt) => attempt.runNo)).toEqual([1, 2]);
    expect(caseB).toMatchObject({ verdict: 'failed', rate: 0 });
    expect(caseB?.groups[0]?.verdict).toBe('failed');
    expect(summary.outcomes[0]?.outcome.tone).toBe('danger');
  });

  it('uses the same threshold comparison as the runner', () => {
    const results = [1, 2, 3].map((runNo) =>
      result({ runNo, status: runNo === 3 ? 'failed' : 'passed', reason: runNo === 3 ? 'Wrong value: x' : 'Exact match.' }),
    );
    const summary = summarizeRun(results, [testCase({})]);
    expect(summary.cases[0]).toMatchObject({ verdict: 'failed' });
    expect(summary.cases[0]?.groups[0]?.verdict).toBe('mixed');
    expect(summarizeRun(results, [testCase({ passThreshold: 0.6 })]).cases[0]?.verdict).toBe('passed');
  });
});

describe('answersNeeded', () => {
  it('matches the verdict at the pass-mark boundary', () => {
    expect(answersNeeded(0.67, 9)).toBe(7);
    expect(answersNeeded(0.67, 3)).toBe(3);
    expect(answersNeeded(0.7, 10)).toBe(7);
    expect(answersNeeded(0.67, 0)).toBeNull();
  });
});

describe('describeCase and canonicalPrompt', () => {
  it('reads measure, grouping (from the DAX) and filter from the case', () => {
    expect(describeCase(peakSeason)).toEqual({
      measures: ['Net Revenue'],
      grouping: ['Year'],
      filters: [{ column: 'Quarter', value: 'Q4' }],
      previousQuarter: false,
    });
    expect(canonicalPrompt(describeCase(peakSeason))).toBe('Show Net Revenue by Year, Q4 (October to December) only.');
  });

  it('phrases single totals and the previous quarter', () => {
    const lastQuarter = testCase({
      referenceDax: "VAR PreviousQuarterStart = EDATE(CurrentQuarterStart, -3)\nDATESBETWEEN('Date'[Date], PreviousQuarterStart, PreviousQuarterEnd)",
    });
    expect(canonicalPrompt(describeCase(lastQuarter))).toBe('Show total Net Revenue for the last complete quarter.');
  });
});

describe('suggestPromptFixes', () => {
  it('spells out an undefined business term and proposes an instruction', () => {
    const advice = suggestPromptFixes(
      peakSeason,
      result({
        status: 'failed',
        prompt: 'What was net revenue during peak season by year?',
        reason: "Wrong value: Net Revenue at 2026 is 270,360.79, expected $192,402 (40.5% off); Copilot's column 'Peak Season Net Revenue'.",
      }),
    );
    expect(advice.suggestions[0]).toMatchObject({
      title: 'Spell out the filter',
      prompt: 'What was net revenue during Q4 (October to December) by year?',
    });
    expect(advice.suggestions.map((item) => item.prompt)).toContain('Show Net Revenue by Year, Q4 (October to December) only.');
    expect(advice.modelTip).toEqual({
      area: 'instruction',
      text: '"Peak season" means Q4 (October to December). Filter on the Quarter column when users ask about it.',
    });
  });

  it('names the expected measure when Copilot used a different one', () => {
    const advice = suggestPromptFixes(
      streamsByYear,
      result({
        status: 'failed',
        prompt: 'Give me yearly viewing volume.',
        reason: "Wrong value: Streams at 2024 is 3,152,417, expected 1,997,506 (57.8% off); Copilot's column 'Viewing Volume'.",
      }),
    );
    expect(advice.headline).toContain("'Viewing Volume'");
    expect(advice.suggestions).toEqual([expect.objectContaining({ title: 'Name the measure', prompt: 'Show Streams by Year.' })]);
    expect(advice.modelTip?.area).toBe('description');
  });

  it('asks for the missing breakdown', () => {
    const advice = suggestPromptFixes(
      streamsByYear,
      result({ status: 'failed', prompt: 'How many streams were there?', reason: 'Missing breakdown: Copilot\'s result is not broken down by Year.' }),
    );
    expect(advice.suggestions[0]?.prompt).toBe('How many streams were there, broken down by Year?');
  });

  it('suggests exact names when Copilot declined', () => {
    const advice = suggestPromptFixes(
      streamsByYear,
      result({ status: 'failed', prompt: 'Viewing please', reason: 'Copilot declined: it returned no DAX query for this question.' }),
    );
    expect(advice.suggestions.map((item) => item.prompt)).toEqual(['Show Streams by Year.']);
  });

  it('fixes the model, not the prompt, for negative cases', () => {
    const advice = suggestPromptFixes(
      testCase({ negative: 'true', excludedField: 'Plan[Plan Name]', expectedMeasureJson: '["Streams"]' }),
      result({
        status: 'failed',
        prompt: 'Break down streams by subscription plan.',
        reason: 'Unsupported breakdown: Copilot broke the answer down by Plan[Plan Name], which this model cannot answer correctly.',
      }),
    );
    expect(advice.suggestions).toEqual([]);
    expect(advice.modelTip?.text).toMatch(/^Streams cannot be broken down by Plan Name\./u);
  });

  it('gives no advice for passing attempts and asks for a re-test on bench errors', () => {
    expect(suggestPromptFixes(streamsByYear, result({})).suggestions).toEqual([]);
    const advice = suggestPromptFixes(streamsByYear, result({ status: 'error', reason: 'Reference query failed: x' }));
    expect(advice.suggestions).toEqual([]);
    expect(advice.headline).toMatch(/Re-test/u);
  });
});
