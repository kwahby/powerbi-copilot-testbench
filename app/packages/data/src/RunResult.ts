import {
  authenticated,
  boolean,
  entity,
  int,
  set,
  text,
} from '@microsoft/rayfin-core';

/** One Copilot attempt (one wording, one repetition) inside a test run. Written by the runner. */
@entity()
@authenticated(['read'])
export class RunResult {
  @text({ max: 64 }) projectId!: string;
  @text({ max: 80 }) runId!: string;
  @text({ max: 120 }) caseKey!: string;
  @set('baseline', 'candidate') target!: 'baseline' | 'candidate';
  @text({ max: 2000 }) prompt!: string;
  @int({ min: 0 }) variantIndex!: number;
  @int({ min: 1 }) runNo!: number;
  @set('passed', 'failed', 'error', 'skipped')
  status!: 'passed' | 'failed' | 'error' | 'skipped';
  @boolean({ optional: true }) passed?: boolean;
  @text({ max: 2000 }) reason!: string;
  @text({ optional: true, max: 3000 }) generatedDaxPreview?: string;
  @text({ optional: true, max: 1200 }) answerPreview?: string;
  @int({ min: 0 }) durationMs!: number;
}
