import { describe, expect, it } from 'vitest';

import { readSampleTarget } from './sample';

describe('readSampleTarget', () => {
  it('is null until the sample models are deployed', () => {
    expect(readSampleTarget({})).toBeNull();
    expect(readSampleTarget({ VITE_SAMPLE_WORKSPACE_ID: 'ws', VITE_SAMPLE_BASELINE_MODEL_ID: 'b', VITE_SAMPLE_CANDIDATE_MODEL_ID: ' ' })).toBeNull();
  });

  it('reads the deployed models and falls back to the workspace ID for its name', () => {
    expect(
      readSampleTarget({ VITE_SAMPLE_WORKSPACE_ID: ' ws ', VITE_SAMPLE_BASELINE_MODEL_ID: 'b', VITE_SAMPLE_CANDIDATE_MODEL_ID: 'c' }),
    ).toEqual({ workspaceId: 'ws', workspaceName: 'ws', baselineModelId: 'b', candidateModelId: 'c' });
  });
});