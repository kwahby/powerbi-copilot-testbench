import {
  authenticated,
  boolean,
  date,
  decimal,
  entity,
  int,
  set,
  text,
} from '@microsoft/rayfin-core';

/** A question for Copilot plus the DAX query whose result is the known-correct answer. */
@entity()
@authenticated('*')
export class TestCase {
  @text({ max: 64 }) projectId!: string;
  @text({ max: 120 }) caseKey!: string;
  @text({ max: 100 }) category!: string;
  @text({ max: 2000 }) prompt!: string;
  @text({ max: 4000 }) variantsJson!: string;
  @text({ max: 4000 }) referenceDax!: string;
  @boolean() reviewed!: boolean;
  @text({ max: 1000 }) expectedMeasureJson!: string;
  @decimal({ min: 0, max: 1 }) tolerancePct!: number;
  @int({ min: 1, max: 20 }) runs!: number;
  @decimal({ min: 0, max: 1 }) passThreshold!: number;
  @boolean() critical!: boolean;
  @boolean() negative!: boolean;
  @text({ optional: true, max: 256 }) excludedField?: string;
  @text({ optional: true, max: 2000 }) notes?: string;
  @set('unchecked', 'ok', 'failed') expectedStatus!: 'unchecked' | 'ok' | 'failed';
  @text({ optional: true, max: 4000 }) expectedPreview?: string;
  @date({ optional: true }) expectedCheckedAt?: Date;
  @date() updatedAt!: Date;
}
