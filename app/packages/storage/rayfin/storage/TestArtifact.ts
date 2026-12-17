//-----------------------------------------------------------------------
// <copyright company="Microsoft Corporation">
//        Copyright (c) Microsoft Corporation.  All rights reserved.
//        Licensed under the MIT license. See LICENSE file in the project root for full license information.
// </copyright>
//-----------------------------------------------------------------------

import { blob, mb, role, StorageObject } from '@microsoft/rayfin-core';

/**
 * Artifacts are shared with signed-in app users so collaborators can review
 * imported results. Unique object paths prevent accidental replacement.
 */
@blob({ maxSize: mb(10) })
@role('authenticated', ['create', 'read'])
export class TestArtifact extends StorageObject {}
