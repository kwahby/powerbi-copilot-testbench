import {
  authenticated,
  entity,
  set,
  text,
} from '@microsoft/rayfin-core';

/** A table column or measure of one of a project's models, for the DAX editor. Written by the runner. */
@entity()
@authenticated(['read'])
export class ModelField {
  @text({ max: 64 }) projectId!: string;
  @set('baseline', 'candidate') side!: 'baseline' | 'candidate';
  @text({ max: 256 }) tableName!: string;
  @text({ max: 256 }) name!: string;
  @set('column', 'measure') kind!: 'column' | 'measure';
  @text({ optional: true, max: 60 }) dataType?: string;
}
