import { describe, expect, it } from 'vitest';

import { CaseFileError, parseCaseFile, uniqueKey } from './case-file';

const dax = "EVALUATE ROW(\"Total\", [Net Revenue])";

describe('parseCaseFile', () => {
  it('accepts a bare list, fills defaults and derives the key from the prompt', () => {
    const [entry] = parseCaseFile(JSON.stringify([{ prompt: 'What is Net Revenue?', referenceDax: dax }]));
    expect(entry).toMatchObject({
      caseKey: 'what-is-net-revenue',
      category: 'general',
      variants: [],
      expectedMeasures: [],
      tolerancePct: 0.01,
      runs: 3,
      passThreshold: 0.67,
      critical: false,
      negative: false,
    });
  });

  it('reads a { cases } file with explicit settings', () => {
    const [entry] = parseCaseFile(JSON.stringify({
      cases: [{
        caseKey: 'Revenue Total',
        prompt: 'Revenue?',
        variants: [' Total revenue ', ''],
        referenceDax: dax,
        expectedMeasures: ['Net Revenue'],
        runs: 5,
        negative: true,
      }],
    }));
    expect(entry).toMatchObject({ caseKey: 'revenue-total', variants: ['Total revenue'], runs: 5, negative: true });
  });

  it.each([
    ['not json', 'The file is not valid JSON.'],
    ['{"items": []}', 'Expected a JSON object with a "cases" list.'],
    ['{"cases": []}', 'The file contains no test cases.'],
    [JSON.stringify([{ referenceDax: dax }]), 'Case 1: prompt is required.'],
    [JSON.stringify([{ prompt: 'Q' }]), 'Case 1: referenceDax is required.'],
    [JSON.stringify([{ prompt: 'Q', referenceDax: dax, runs: 50 }]), 'Case 1: runs must be a number between 1 and 20.'],
    [JSON.stringify([{ prompt: 'Q', referenceDax: dax, variants: 'Q2' }]), 'Case 1: variants must be a list of text values.'],
    [
      JSON.stringify([{ caseKey: 'a', prompt: 'Q', referenceDax: dax }, { caseKey: 'A', prompt: 'R', referenceDax: dax }]),
      'Case 2: the key "a" is used twice.',
    ],
  ])('rejects %s', (text, message) => {
    expect(() => parseCaseFile(text)).toThrow(new CaseFileError(message));
  });
});

describe('uniqueKey', () => {
  it('slugifies and adds the first free numeric suffix', () => {
    expect(uniqueKey('Net revenue by year', [])).toBe('net-revenue-by-year');
    expect(uniqueKey('Net revenue by year', ['net-revenue-by-year', 'net-revenue-by-year-2'])).toBe('net-revenue-by-year-3');
    expect(uniqueKey('!!!', ['case'])).toBe('case-2');
  });
});
