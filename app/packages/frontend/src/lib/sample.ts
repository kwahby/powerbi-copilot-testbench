/**
 * Where the Contoso Media sample models live. deploy/deploy.py --with-sample creates them and
 * writes their IDs to packages/frontend/.env.production.local, so the build knows them.
 * Without these settings the app hides the sample project.
 */
export interface SampleTarget {
  workspaceId: string;
  workspaceName: string;
  baselineModelId: string;
  candidateModelId: string;
}

type SampleEnv = Pick<
  ImportMetaEnv,
  'VITE_SAMPLE_WORKSPACE_ID' | 'VITE_SAMPLE_WORKSPACE_NAME' | 'VITE_SAMPLE_BASELINE_MODEL_ID' | 'VITE_SAMPLE_CANDIDATE_MODEL_ID'
>;

export function readSampleTarget(env: SampleEnv): SampleTarget | null {
  const target = {
    workspaceId: env.VITE_SAMPLE_WORKSPACE_ID?.trim() ?? '',
    workspaceName: env.VITE_SAMPLE_WORKSPACE_NAME?.trim() ?? '',
    baselineModelId: env.VITE_SAMPLE_BASELINE_MODEL_ID?.trim() ?? '',
    candidateModelId: env.VITE_SAMPLE_CANDIDATE_MODEL_ID?.trim() ?? '',
  };
  if (!target.workspaceId || !target.baselineModelId || !target.candidateModelId) return null;
  return { ...target, workspaceName: target.workspaceName || target.workspaceId };
}

export const SAMPLE_TARGET = readSampleTarget(import.meta.env);
