import {
  authenticated,
  date,
  decimal,
  entity,
  int,
  set,
  text,
} from '@microsoft/rayfin-core';

/** One test run of a project's cases against one of its two models. Written by the runner. */
@entity()
@authenticated(['read', 'update'])
export class TestRun {
  @text({ max: 64 }) projectId!: string;
  @text({ max: 80, unique: true }) runId!: string;
  @date() startedAt!: Date;
  @date({ optional: true }) finishedAt?: Date;
  @set('baseline', 'candidate') target!: 'baseline' | 'candidate';
  @text({ max: 64 }) modelId!: string;
  @text({ max: 256 }) modelName!: string;
  @text({ max: 1000 }) note!: string;
  @set('running', 'completed', 'completed_with_errors', 'no_reviewed_cases', 'partial')
  status!: 'running' | 'completed' | 'completed_with_errors' | 'no_reviewed_cases' | 'partial';
  @int({ min: 0 }) totalCalls!: number;
  @decimal({ optional: true, min: 0, max: 1 }) passRate?: number;
  @int({ min: 0 }) failedCriticalCases!: number;
}
