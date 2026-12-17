import {
  authenticated,
  boolean,
  date,
  entity,
  int,
  set,
  text,
} from '@microsoft/rayfin-core';

/**
 * Work queued by the app for the runner notebook.
 * - catalog: list the workspaces and semantic models the runner can use.
 * - schema: read the tables, columns and measures of a project's two models.
 * - validate: run an expected-answer DAX query (payloadJson) on the project's models.
 * - run: ask Copilot the project's test cases and score the answers.
 * - purge: delete a removed project's runs and results.
 */
@entity()
@authenticated(['read', 'create', 'update'])
export class RunRequest {
  @text({ optional: true, max: 64 }) projectId?: string;
  @set('catalog', 'schema', 'validate', 'run', 'purge')
  kind!: 'catalog' | 'schema' | 'validate' | 'run' | 'purge';
  @set('baseline', 'candidate', 'both') target!: 'baseline' | 'candidate' | 'both';
  @text({ optional: true, max: 2000 }) caseKeysJson?: string;
  @int({ optional: true, min: 1, max: 20 }) runsOverride?: number;
  @boolean() includeVariants!: boolean;
  @text({ optional: true, max: 4000 }) payloadJson?: string;
  @text({ max: 1000 }) note!: string;
  @set('queued', 'running', 'done', 'failed', 'cancelled')
  status!: 'queued' | 'running' | 'done' | 'failed' | 'cancelled';
  @date() requestedAt!: Date;
  @date({ optional: true }) startedAt?: Date;
  @date({ optional: true }) finishedAt?: Date;
  @text({ optional: true, max: 400 }) runIdsJson?: string;
  @text({ optional: true, max: 4000 }) resultJson?: string;
  @text({ optional: true, max: 2000 }) message?: string;
}
