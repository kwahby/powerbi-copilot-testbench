import {
  authenticated,
  date,
  entity,
  text,
} from '@microsoft/rayfin-core';

/** A semantic model the runner notebook can test. Written by the runner's catalog request. */
@entity()
@authenticated(['read'])
export class CatalogModel {
  @text({ max: 64 }) workspaceId!: string;
  @text({ max: 256 }) workspaceName!: string;
  @text({ max: 64 }) modelId!: string;
  @text({ max: 256 }) modelName!: string;
  @date() refreshedAt!: Date;
}
