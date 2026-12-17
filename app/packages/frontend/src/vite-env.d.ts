/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Rayfin API base URL (e.g. http://localhost:5168). */
  readonly VITE_RAYFIN_API_URL?: string;
  /** Rayfin publishable key (pk-...). */
  readonly VITE_RAYFIN_PUBLISHABLE_KEY?: string;
  /** Fabric workspace ID — maps to FabricAuthOptions.workspaceId. */
  readonly VITE_FABRIC_WORKSPACE_ID?: string;
  /** Fabric/Rayfin item ID — maps to FabricAuthOptions.projectId. */
  readonly VITE_FABRIC_ITEM_ID?: string;
  /** Fabric portal base URL (e.g. https://app.fabric.microsoft.com/). */
  readonly VITE_FABRIC_PORTAL_URL?: string;

  /** Deployment settings written by deploy/deploy.py (see src/lib/runner.ts and src/lib/sample.ts). */
  readonly VITE_RUNNER_NOTEBOOK_NAME?: string;
  readonly VITE_RUNNER_NOTEBOOK_URL?: string;
  readonly VITE_RUNNER_SCHEDULE_HINT?: string;
  readonly VITE_SAMPLE_WORKSPACE_ID?: string;
  readonly VITE_SAMPLE_WORKSPACE_NAME?: string;
  readonly VITE_SAMPLE_BASELINE_MODEL_ID?: string;
  readonly VITE_SAMPLE_CANDIDATE_MODEL_ID?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
