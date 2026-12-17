//-----------------------------------------------------------------------
// <copyright company="Microsoft Corporation">
//        Copyright (c) Microsoft Corporation.  All rights reserved.
//        Licensed under the MIT license. See LICENSE file in the project root for full license information.
// </copyright>
//-----------------------------------------------------------------------

import { CatalogModel } from './CatalogModel.js';
import { ModelField } from './ModelField.js';
import { PrepChange } from './PrepChange.js';
import { Project } from './Project.js';
import { RunnerHeartbeat } from './RunnerHeartbeat.js';
import { RunRequest } from './RunRequest.js';
import { RunResult } from './RunResult.js';
import { TestCase } from './TestCase.js';
import { TestRun } from './TestRun.js';
import type { UniversalAppSchema } from '@rayfin-app/shared';

/**
 * The app's Rayfin data schema.
 *
 * Keep this list aligned with UniversalAppSchema in @rayfin-app/shared.
 */
export type { UniversalAppSchema };
export {
  CatalogModel,
  ModelField,
  PrepChange,
  Project,
  RunnerHeartbeat,
  RunRequest,
  RunResult,
  TestCase,
  TestRun,
};

export const schema = [
  Project,
  TestCase,
  TestRun,
  RunResult,
  PrepChange,
  RunRequest,
  ModelField,
  CatalogModel,
  RunnerHeartbeat,
];
