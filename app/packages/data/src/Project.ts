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

/**
 * A test project: one main ("baseline") semantic model compared with one comparison
 * ("candidate") model. Models are picked from the runner's catalog; the runner notebook
 * does all Power BI work, so it must be able to access both models.
 */
@entity()
@authenticated('*')
export class Project {
  @text({ max: 120 }) name!: string;
  @text({ optional: true, max: 1000 }) description?: string;
  @text({ max: 64 }) workspaceId!: string;
  @text({ max: 256 }) workspaceName!: string;
  @text({ max: 64 }) baselineModelId!: string;
  @text({ max: 256 }) baselineModelName!: string;
  @text({ max: 60 }) baselineLabel!: string;
  @text({ max: 64 }) candidateModelId!: string;
  @text({ max: 256 }) candidateModelName!: string;
  @text({ max: 60 }) candidateLabel!: string;
  @int({ min: 1, max: 20 }) defaultRuns!: number;
  @decimal({ min: 0, max: 1 }) defaultTolerancePct!: number;
  @decimal({ min: 0, max: 1 }) defaultPassThreshold!: number;
  @set('pending', 'ready', 'failed') schemaStatus!: 'pending' | 'ready' | 'failed';
  @text({ optional: true, max: 2000 }) schemaMessage?: string;
  @date({ optional: true }) schemaRefreshedAt?: Date;
  @boolean() archived!: boolean;
  @date() createdAt!: Date;
}
