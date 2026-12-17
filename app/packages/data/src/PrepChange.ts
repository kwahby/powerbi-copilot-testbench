import {
  authenticated,
  date,
  entity,
  set,
  text,
} from '@microsoft/rayfin-core';

/** A logged model change (for example a Prep data for AI edit), linked to before/after runs. */
@entity()
@authenticated('*')
export class PrepChange {
  @text({ max: 64 }) projectId!: string;
  @date() changedAt!: Date;
  @set('schema', 'verified answer', 'instruction', 'description', 'model')
  area!: 'schema' | 'verified answer' | 'instruction' | 'description' | 'model';
  @text({ max: 2000 }) description!: string;
  @text({ optional: true, max: 80 }) runIdBefore?: string;
  @text({ optional: true, max: 80 }) runIdAfter?: string;
}
