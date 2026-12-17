export type Target = 'baseline' | 'candidate';
export type TargetChoice = Target | 'both';
export type BoolValue = boolean | 'true' | 'false';

export interface ProjectRecord {
  id: string;
  name: string;
  description?: string | null;
  workspaceId: string;
  workspaceName: string;
  baselineModelId: string;
  baselineModelName: string;
  baselineLabel: string;
  candidateModelId: string;
  candidateModelName: string;
  candidateLabel: string;
  defaultRuns: number;
  defaultTolerancePct: number;
  defaultPassThreshold: number;
  schemaStatus: 'pending' | 'ready' | 'failed';
  schemaMessage?: string | null;
  schemaRefreshedAt?: Date | string | null;
  archived: BoolValue;
  createdAt: Date | string;
}

export interface TestCaseRecord {
  id: string;
  projectId: string;
  caseKey: string;
  category: string;
  prompt: string;
  variantsJson: string;
  referenceDax: string;
  reviewed: BoolValue;
  expectedMeasureJson: string;
  tolerancePct: number;
  runs: number;
  passThreshold: number;
  critical: BoolValue;
  negative: BoolValue;
  excludedField?: string | null;
  notes?: string | null;
  expectedStatus: 'unchecked' | 'ok' | 'failed';
  expectedPreview?: string | null;
  expectedCheckedAt?: Date | string | null;
  updatedAt: Date | string;
}

export interface TestRunRecord {
  id: string;
  projectId: string;
  runId: string;
  startedAt: Date | string;
  finishedAt?: Date | string | null;
  target: Target;
  modelId: string;
  modelName: string;
  note: string;
  status: 'running' | 'completed' | 'completed_with_errors' | 'no_reviewed_cases' | 'partial';
  totalCalls: number;
  passRate?: number | null;
  failedCriticalCases: number;
}

export interface RunResultRecord {
  id: string;
  projectId: string;
  runId: string;
  caseKey: string;
  target: Target;
  prompt: string;
  variantIndex: number;
  runNo: number;
  status: 'passed' | 'failed' | 'error' | 'skipped';
  passed?: BoolValue | null;
  reason: string;
  generatedDaxPreview?: string | null;
  answerPreview?: string | null;
  durationMs: number;
}

export interface PrepChangeRecord {
  id: string;
  projectId: string;
  changedAt: Date | string;
  area: 'schema' | 'verified answer' | 'instruction' | 'description' | 'model';
  description: string;
  runIdBefore?: string | null;
  runIdAfter?: string | null;
}

export type RequestKind = 'catalog' | 'schema' | 'validate' | 'run' | 'purge';
export type RequestStatus = 'queued' | 'running' | 'done' | 'failed' | 'cancelled';

export interface RunRequestRecord {
  id: string;
  projectId?: string | null;
  kind: RequestKind;
  target: TargetChoice;
  caseKeysJson?: string | null;
  runsOverride?: number | null;
  includeVariants: BoolValue;
  payloadJson?: string | null;
  note: string;
  status: RequestStatus;
  requestedAt: Date | string;
  startedAt?: Date | string | null;
  finishedAt?: Date | string | null;
  runIdsJson?: string | null;
  resultJson?: string | null;
  message?: string | null;
}

export interface ModelFieldRecord {
  id: string;
  projectId: string;
  side: Target;
  tableName: string;
  name: string;
  kind: 'column' | 'measure';
  dataType?: string | null;
}

export interface CatalogModelRecord {
  id: string;
  workspaceId: string;
  workspaceName: string;
  modelId: string;
  modelName: string;
  refreshedAt: Date | string;
}

export interface RunnerHeartbeatRecord {
  id: string;
  runnerKey: string;
  state: 'idle' | 'busy' | 'stopped';
  lastSeenAt: Date | string;
  startedAt?: Date | string | null;
  awakeUntil?: Date | string | null;
  currentRequestId?: string | null;
  message?: string | null;
}

export type UniversalAppSchema = {
  Project: ProjectRecord;
  TestCase: TestCaseRecord;
  TestRun: TestRunRecord;
  RunResult: RunResultRecord;
  PrepChange: PrepChangeRecord;
  RunRequest: RunRequestRecord;
  ModelField: ModelFieldRecord;
  CatalogModel: CatalogModelRecord;
  RunnerHeartbeat: RunnerHeartbeatRecord;
};
