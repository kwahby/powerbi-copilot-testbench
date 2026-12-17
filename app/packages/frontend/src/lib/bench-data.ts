import sample from '../data/sample-project.json';
import { getRayfinClient, type AppClient } from './rayfin-client';
import type { SampleTarget } from './sample';
import {
  CaseFileError,
  LIMITS,
  parseCaseFile,
  slugify,
  uniqueKey,
  type CaseFileEntry,
} from './case-file';
import type {
  CatalogModelRecord,
  ModelFieldRecord,
  PrepChangeRecord,
  ProjectRecord,
  RunnerHeartbeatRecord,
  RunRequestRecord,
  RunResultRecord,
  Target,
  TargetChoice,
  TestCaseRecord,
  TestRunRecord,
} from '@rayfin-app/shared';

/** Everything the project pages need. */
export interface ProjectData {
  project: ProjectRecord;
  cases: TestCaseRecord[];
  runs: TestRunRecord[];
  results: RunResultRecord[];
  changes: PrepChangeRecord[];
  requests: RunRequestRecord[];
  fields: ModelFieldRecord[];
}

/** The fast-changing part of a project, for polling while work is queued or running. */
export interface LiveState {
  project: ProjectRecord | null;
  runs: TestRunRecord[];
  requests: RunRequestRecord[];
  runner: RunnerHeartbeatRecord | null;
}

export interface ProjectInput {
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
}

export interface CaseInput {
  caseKey?: string;
  category: string;
  prompt: string;
  variants: string[];
  referenceDax: string;
  expectedMeasures: string[];
  tolerancePct: number;
  runs: number;
  passThreshold: number;
  critical: boolean;
  negative: boolean;
  reviewed: boolean;
  excludedField?: string | null;
  notes?: string | null;
}

/** A capped preview of one model's answer to an expected-answer DAX query. */
export interface ValidationSide {
  ok: boolean;
  columns: string[];
  rows: unknown[][];
  rowCount: number;
  /** Result columns the runner recognised as measures (not group-by columns). */
  measures?: string[];
  error?: string;
}

export interface ValidationResult {
  baseline?: ValidationSide;
  candidate?: ValidationSide;
}

/** Fields whose change means the runner must re-read the models' tables and measures. */
const MODEL_FIELDS = ['workspaceId', 'baselineModelId', 'candidateModelId'] as const;

// ---------------------------------------------------------------- loading

export async function loadProjects(): Promise<ProjectRecord[]> {
  const client = await getRayfinClient();
  const records = await paginate((cursor) => {
    let query = client.data.Project.select(PROJECT_COLUMNS)
      .where({ archived: { eq: false } })
      .orderBy({ createdAt: 'desc' })
      .first(100);
    if (cursor) query = query.after(cursor);
    return query.executePaginated();
  });
  return records.map(normalizeProject);
}

export async function loadProject(projectId: string): Promise<ProjectRecord | null> {
  const client = await getRayfinClient();
  const record = await client.data.Project.select(PROJECT_COLUMNS)
    .where({ id: { eq: projectId } })
    .findFirst();
  return record ? normalizeProject(record) : null;
}

export async function loadProjectData(projectId: string): Promise<ProjectData> {
  const client = await getRayfinClient();
  const [project, cases, runs, results, changes, requests, fields] = await Promise.all([
    loadProject(projectId),
    listCases(client, projectId),
    listRuns(client, projectId),
    listResults(client, projectId),
    listChanges(client, projectId),
    listRequests(client, projectId),
    listFields(client, projectId),
  ]);
  if (!project || isTrueValue(project.archived)) {
    throw new Error('This project no longer exists.');
  }
  return { project, cases, runs, results, changes, requests, fields };
}

export async function loadLiveState(projectId: string | null): Promise<LiveState> {
  const client = await getRayfinClient();
  const [project, runs, requests, runner] = await Promise.all([
    projectId ? loadProject(projectId) : Promise.resolve(null),
    projectId ? listRuns(client, projectId) : Promise.resolve([]),
    projectId ? listRequests(client, projectId) : listGlobalRequests(client),
    loadRunnerStatus(),
  ]);
  return { project, runs, requests, runner };
}

/** What a project card on the home page needs: its cases, runs and recent requests (no results). */
export async function loadProjectSummary(projectId: string): Promise<{
  cases: TestCaseRecord[];
  runs: TestRunRecord[];
  requests: RunRequestRecord[];
}> {
  const client = await getRayfinClient();
  const [cases, runs, requests] = await Promise.all([
    listCases(client, projectId),
    listRuns(client, projectId),
    listRequests(client, projectId),
  ]);
  return { cases, runs, requests };
}

/** Results of specific runs (for example after a run finishes while the page is open). */
export async function loadRunResults(projectId: string, runId: string): Promise<RunResultRecord[]> {
  const client = await getRayfinClient();
  const records = await paginate((cursor) => {
    let query = client.data.RunResult.select(RESULT_COLUMNS)
      .where({ projectId: { eq: projectId }, runId: { eq: runId } })
      .orderBy({ caseKey: 'asc' })
      .first(100);
    if (cursor) query = query.after(cursor);
    return query.executePaginated();
  });
  return records.map(normalizeResult);
}

export async function loadCatalog(): Promise<CatalogModelRecord[]> {
  const client = await getRayfinClient();
  return paginate((cursor) => {
    let query = client.data.CatalogModel.select([
      'id', 'workspaceId', 'workspaceName', 'modelId', 'modelName', 'refreshedAt',
    ]).orderBy({ workspaceName: 'asc' }).first(100);
    if (cursor) query = query.after(cursor);
    return query.executePaginated();
  });
}

/** The most recently seen runner (one runner notebook serves each app). */
export async function loadRunnerStatus(): Promise<RunnerHeartbeatRecord | null> {
  const client = await getRayfinClient();
  const record = await client.data.RunnerHeartbeat.select([
    'id', 'runnerKey', 'state', 'lastSeenAt', 'startedAt', 'awakeUntil',
    'currentRequestId', 'message',
  ]).orderBy({ lastSeenAt: 'desc' }).findFirst();
  return record
    ? {
      ...record,
      startedAt: record.startedAt ?? null,
      awakeUntil: record.awakeUntil ?? null,
      currentRequestId: record.currentRequestId ?? null,
      message: record.message ?? null,
    }
    : null;
}

export async function loadRequest(id: string): Promise<RunRequestRecord | null> {
  const client = await getRayfinClient();
  const record = await client.data.RunRequest.select(REQUEST_COLUMNS)
    .where({ id: { eq: id } })
    .findFirst();
  return record ? normalizeRequest(record) : null;
}

/** Latest catalog request (projectId is empty for catalog requests). */
export async function loadLatestCatalogRequest(): Promise<RunRequestRecord | null> {
  const client = await getRayfinClient();
  const record = await client.data.RunRequest.select(REQUEST_COLUMNS)
    .where({ kind: { eq: 'catalog' } })
    .orderBy({ requestedAt: 'desc' })
    .findFirst();
  return record ? normalizeRequest(record) : null;
}

// ---------------------------------------------------------------- projects

export async function createProject(input: ProjectInput): Promise<ProjectRecord> {
  validateProject(input);
  const client = await getRayfinClient();
  const created = await client.data.Project.create({
    ...cleanProject(input),
    schemaStatus: 'pending',
    schemaMessage: null,
    schemaRefreshedAt: null,
    archived: false,
    createdAt: new Date(),
  });
  await queueRequest(client, { projectId: created.id, kind: 'schema', note: 'Read tables and measures' });
  return normalizeProject(created);
}

/** Saves project settings. Changing a model re-reads the schema. */
export async function updateProject(
  current: ProjectRecord,
  input: ProjectInput,
): Promise<{ schemaQueued: boolean }> {
  validateProject(input);
  const client = await getRayfinClient();
  const modelsChanged = MODEL_FIELDS.some((field) => current[field] !== input[field]);
  await client.data.Project.update({ id: current.id }, {
    ...cleanProject(input),
    ...(modelsChanged ? { schemaStatus: 'pending', schemaMessage: null } : {}),
  });
  if (modelsChanged) {
    await queueRequest(client, { projectId: current.id, kind: 'schema', note: 'Models changed' });
  }
  return { schemaQueued: modelsChanged };
}

/** Hides the project, removes its cases and change log, and asks the runner to purge runs. */
export async function deleteProject(projectId: string): Promise<void> {
  const client = await getRayfinClient();
  await client.data.Project.update({ id: projectId }, { archived: true });
  const [cases, changes] = await Promise.all([
    listCases(client, projectId),
    listChanges(client, projectId),
  ]);
  for (const testCase of cases) await client.data.TestCase.delete({ id: testCase.id });
  for (const change of changes) await client.data.PrepChange.delete({ id: change.id });
  await queueRequest(client, { projectId, kind: 'purge', note: 'Project deleted' });
}

export async function createSampleProject(target: SampleTarget): Promise<ProjectRecord> {
  const project = await createProject({ ...sample.project, ...target });
  const client = await getRayfinClient();
  const created: TestCaseRecord[] = [];
  for (const entry of sample.cases as CaseFileEntry[]) {
    created.push(await insertCase(client, project.id, { ...entryToInput(entry), reviewed: true }));
  }
  await queueRequest(client, {
    projectId: project.id,
    kind: 'validate',
    note: 'Check the sample expected answers',
    payloadJson: JSON.stringify({ testCaseIds: created.map((item) => item.id) }),
  });
  return project;
}

// ---------------------------------------------------------------- test cases

export async function createTestCase(
  projectId: string,
  input: CaseInput,
  existingKeys: Iterable<string>,
): Promise<TestCaseRecord> {
  const client = await getRayfinClient();
  const caseKey = uniqueKey(input.caseKey?.trim() || input.prompt, existingKeys);
  return insertCase(client, projectId, { ...input, caseKey });
}

/**
 * Saves a test case. Changing the expected-answer DAX resets its check status,
 * so the editor should queue a new check.
 */
export async function updateTestCase(current: TestCaseRecord, input: CaseInput): Promise<void> {
  validateCase(input);
  const daxChanged = current.referenceDax.trim() !== input.referenceDax.trim();
  await (await getRayfinClient()).data.TestCase.update({ id: current.id }, {
    ...caseFields(input),
    ...(daxChanged ? { expectedStatus: 'unchecked', expectedPreview: null, expectedCheckedAt: null } : {}),
    updatedAt: new Date(),
  });
}

/** Small targeted updates, for example "+ Add as wording" or toggling "include in runs". */
export async function patchTestCase(
  id: string,
  patch: Partial<Pick<TestCaseRecord, 'variantsJson' | 'reviewed' | 'critical' | 'notes'>>,
): Promise<void> {
  await (await getRayfinClient()).data.TestCase.update({ id }, { ...patch, updatedAt: new Date() });
}

export async function deleteTestCase(id: string): Promise<void> {
  await (await getRayfinClient()).data.TestCase.delete({ id });
}

/** Imports a JSON case file. Existing keys are updated, new keys are added. */
export async function importCases(
  projectId: string,
  fileText: string,
  existing: TestCaseRecord[],
): Promise<{ created: number; updated: number; caseIds: string[] }> {
  const entries = parseCaseFile(fileText);
  const client = await getRayfinClient();
  const byKey = new Map(existing.map((item) => [item.caseKey, item]));
  let created = 0;
  let updated = 0;
  const caseIds: string[] = [];
  for (const entry of entries) {
    const input = { ...entryToInput(entry), reviewed: true };
    const match = byKey.get(entry.caseKey);
    if (match) {
      await updateTestCase(match, input);
      caseIds.push(match.id);
      updated += 1;
    } else {
      const record = await insertCase(client, projectId, input);
      caseIds.push(record.id);
      created += 1;
    }
  }
  await queueRequest(client, {
    projectId,
    kind: 'validate',
    note: `Check ${caseIds.length} imported expected answers`,
    payloadJson: JSON.stringify({ testCaseIds: caseIds }),
  });
  return { created, updated, caseIds };
}

// ---------------------------------------------------------------- prep change log

export async function addPrepChange(input: {
  projectId: string;
  area: PrepChangeRecord['area'];
  description: string;
  runIdBefore: string | null;
  runIdAfter: string | null;
}): Promise<void> {
  await (await getRayfinClient()).data.PrepChange.create({
    projectId: input.projectId,
    changedAt: new Date(),
    area: input.area,
    description: input.description.trim().slice(0, 2000),
    runIdBefore: input.runIdBefore,
    runIdAfter: input.runIdAfter,
  });
}

export async function deletePrepChange(id: string): Promise<void> {
  await (await getRayfinClient()).data.PrepChange.delete({ id });
}

// ---------------------------------------------------------------- runner requests

export async function queueCatalogRefresh(): Promise<string> {
  return queueRequest(await getRayfinClient(), {
    projectId: null,
    kind: 'catalog',
    note: 'Refresh workspaces and semantic models',
  });
}

export async function queueSchemaRefresh(projectId: string): Promise<string> {
  const client = await getRayfinClient();
  await client.data.Project.update({ id: projectId }, { schemaStatus: 'pending', schemaMessage: null });
  return queueRequest(client, { projectId, kind: 'schema', note: 'Refresh tables and measures' });
}

/** Runs DAX on both models and returns the request id; poll it with `loadRequest`. */
export async function queueValidation(input: {
  projectId: string;
  dax: string;
  testCaseId?: string | null;
}): Promise<string> {
  const dax = input.dax.trim();
  if (!dax) throw new Error('Write a DAX query first.');
  if (dax.length > 3500) throw new Error('The DAX query is too long to check (3,500 characters max).');
  return queueRequest(await getRayfinClient(), {
    projectId: input.projectId,
    kind: 'validate',
    note: 'Check expected answer',
    payloadJson: JSON.stringify({ dax, testCaseId: input.testCaseId ?? null }),
  });
}

export async function queueRun(input: {
  projectId: string;
  target: TargetChoice;
  quick: boolean;
  note: string;
  caseKeys?: string[] | null;
}): Promise<string> {
  return queueRequest(await getRayfinClient(), {
    projectId: input.projectId,
    kind: 'run',
    target: input.target,
    caseKeysJson: input.caseKeys?.length ? JSON.stringify(input.caseKeys) : null,
    runsOverride: input.quick ? 1 : null,
    includeVariants: !input.quick,
    note: input.note,
  });
}

/** Re-checks the stored expected answers of existing test cases (one request for all of them). */
export async function queueCaseValidation(
  projectId: string,
  testCaseIds: string[],
  note = `Check ${testCaseIds.length} expected answers`,
): Promise<string> {
  if (testCaseIds.length === 0) throw new Error('There are no test cases to check.');
  return queueRequest(await getRayfinClient(), {
    projectId,
    kind: 'validate',
    note,
    payloadJson: JSON.stringify({ testCaseIds }),
  });
}

export async function cancelRequest(id: string): Promise<void> {
  await (await getRayfinClient()).data.RunRequest.update({ id }, {
    status: 'cancelled',
    finishedAt: new Date(),
    message: 'Cancelled in the app before the runner picked it up.',
  });
}

/** Hides a failed request from the list. The table allows no deletes, so it is marked cancelled. */
export async function dismissRequest(id: string): Promise<void> {
  await (await getRayfinClient()).data.RunRequest.update({ id }, { status: 'cancelled', message: DISMISSED_MESSAGE });
}

export const DISMISSED_MESSAGE = 'Dismissed.';

export function parseValidation(request: Pick<RunRequestRecord, 'resultJson'>): ValidationResult | null {
  return parseValidationText(request.resultJson);
}

/** Parses a validation result: `RunRequest.resultJson` or `TestCase.expectedPreview` (same shape). */
export function parseValidationText(text: string | null | undefined): ValidationResult | null {
  if (!text) return null;
  try {
    const parsed = JSON.parse(text) as ValidationResult;
    return typeof parsed === 'object' && parsed !== null ? parsed : null;
  } catch {
    return null;
  }
}

/** Measure columns of a validation preview — good defaults for "expected measures". */
export function suggestMeasures(side: ValidationSide | undefined): string[] {
  if (!side?.ok) return [];
  if (side.measures?.length) return side.measures;
  return side.columns
    .map((column, index) => ({ column, index }))
    .filter(({ index }) => side.rows.some((row) => typeof row[index] === 'number'))
    .map(({ column }) => column.replace(/^.*\[|\]$/gu, ''));
}

export function isTrueValue(value: boolean | 'true' | 'false' | null | undefined): boolean {
  return value === true || value === 'true';
}

export { CaseFileError, slugify };

// ---------------------------------------------------------------- internals

const PROJECT_COLUMNS = [
  'id', 'name', 'description', 'workspaceId', 'workspaceName',
  'baselineModelId', 'baselineModelName', 'baselineLabel',
  'candidateModelId', 'candidateModelName', 'candidateLabel',
  'defaultRuns', 'defaultTolerancePct', 'defaultPassThreshold',
  'schemaStatus', 'schemaMessage', 'schemaRefreshedAt', 'archived', 'createdAt',
] as const;

const CASE_COLUMNS = [
  'id', 'projectId', 'caseKey', 'category', 'prompt', 'variantsJson',
  'referenceDax', 'reviewed', 'expectedMeasureJson', 'tolerancePct', 'runs',
  'passThreshold', 'critical', 'negative', 'excludedField', 'notes',
  'expectedStatus', 'expectedPreview', 'expectedCheckedAt', 'updatedAt',
] as const;

const RUN_COLUMNS = [
  'id', 'projectId', 'runId', 'startedAt', 'finishedAt', 'target', 'modelId',
  'modelName', 'note', 'status', 'totalCalls', 'passRate', 'failedCriticalCases',
] as const;

const RESULT_COLUMNS = [
  'id', 'projectId', 'runId', 'caseKey', 'target', 'prompt', 'variantIndex',
  'runNo', 'status', 'passed', 'reason', 'generatedDaxPreview', 'answerPreview',
  'durationMs',
] as const;

const REQUEST_COLUMNS = [
  'id', 'projectId', 'kind', 'target', 'caseKeysJson', 'runsOverride',
  'includeVariants', 'payloadJson', 'note', 'status', 'requestedAt', 'startedAt',
  'finishedAt', 'runIdsJson', 'resultJson', 'message',
] as const;

interface Page<T> {
  items: T[];
  hasNextPage: boolean;
  endCursor?: string | null;
}

async function paginate<T>(fetchPage: (cursor: string | null) => Promise<Page<T>>): Promise<T[]> {
  const records: T[] = [];
  let cursor: string | null = null;
  do {
    const page = await fetchPage(cursor);
    records.push(...page.items);
    cursor = nextCursor(page.hasNextPage, page.endCursor);
  } while (cursor);
  return records;
}

async function queueRequest(
  client: AppClient,
  input: {
    projectId: string | null;
    kind: RunRequestRecord['kind'];
    note: string;
    target?: TargetChoice;
    caseKeysJson?: string | null;
    runsOverride?: number | null;
    includeVariants?: boolean;
    payloadJson?: string | null;
  },
): Promise<string> {
  const created = await client.data.RunRequest.create({
    projectId: input.projectId,
    kind: input.kind,
    target: input.target ?? 'both',
    caseKeysJson: input.caseKeysJson ?? null,
    runsOverride: input.runsOverride ?? null,
    includeVariants: input.includeVariants ?? true,
    payloadJson: input.payloadJson ?? null,
    note: input.note.trim().slice(0, 1000),
    status: 'queued',
    requestedAt: new Date(),
  });
  return created.id;
}

async function insertCase(client: AppClient, projectId: string, input: CaseInput): Promise<TestCaseRecord> {
  validateCase(input);
  const created = await client.data.TestCase.create({
    projectId,
    caseKey: slugify(input.caseKey ?? input.prompt).slice(0, LIMITS.caseKey),
    ...caseFields(input),
    expectedStatus: 'unchecked',
    expectedPreview: null,
    expectedCheckedAt: null,
    updatedAt: new Date(),
  });
  return normalizeCase(created);
}

function caseFields(input: CaseInput) {
  return {
    category: (input.category.trim() || 'general').slice(0, LIMITS.category),
    prompt: input.prompt.trim(),
    variantsJson: JSON.stringify(input.variants.map((item) => item.trim()).filter(Boolean)),
    referenceDax: input.referenceDax.trim(),
    reviewed: input.reviewed,
    expectedMeasureJson: JSON.stringify(input.expectedMeasures.map((item) => item.trim()).filter(Boolean)),
    tolerancePct: input.tolerancePct,
    runs: input.runs,
    passThreshold: input.passThreshold,
    critical: input.critical,
    negative: input.negative,
    excludedField: input.excludedField?.trim() || null,
    notes: input.notes?.trim() || null,
  };
}

function entryToInput(entry: CaseFileEntry): CaseInput {
  return {
    caseKey: entry.caseKey,
    category: entry.category,
    prompt: entry.prompt,
    variants: entry.variants,
    referenceDax: entry.referenceDax,
    expectedMeasures: entry.expectedMeasures,
    tolerancePct: entry.tolerancePct,
    runs: entry.runs,
    passThreshold: entry.passThreshold,
    critical: entry.critical,
    negative: entry.negative,
    reviewed: true,
    excludedField: entry.excludedField ?? null,
    notes: entry.notes ?? null,
  };
}

function validateCase(input: CaseInput): void {
  if (!input.prompt.trim()) throw new CaseFileError('Write the question to ask Copilot.');
  if (input.prompt.length > LIMITS.prompt) throw new CaseFileError('The question is too long.');
  if (!input.referenceDax.trim()) throw new CaseFileError('Write the DAX query that returns the correct answer.');
  if (input.referenceDax.length > LIMITS.referenceDax) throw new CaseFileError('The DAX query is too long (4,000 characters max).');
  const variants = JSON.stringify(input.variants);
  if (variants.length > LIMITS.variantsJson) throw new CaseFileError('The alternative wordings are too long.');
  if (JSON.stringify(input.expectedMeasures).length > LIMITS.expectedMeasureJson) {
    throw new CaseFileError('The expected measure list is too long.');
  }
  if (!(input.runs >= 1 && input.runs <= 20)) throw new CaseFileError('Runs must be between 1 and 20.');
  if (!(input.tolerancePct >= 0 && input.tolerancePct <= 1)) throw new CaseFileError('Tolerance must be between 0% and 100%.');
  if (!(input.passThreshold >= 0 && input.passThreshold <= 1)) throw new CaseFileError('Pass threshold must be between 0% and 100%.');
}

function validateProject(input: ProjectInput): void {
  if (!input.name.trim()) throw new Error('Give the project a name.');
  if (!input.workspaceId || !input.baselineModelId || !input.candidateModelId) {
    throw new Error('Choose a workspace and both semantic models.');
  }
  if (!input.baselineLabel.trim() || !input.candidateLabel.trim()) {
    throw new Error('Give both models a short label.');
  }
  if (input.baselineLabel.trim().toLowerCase() === input.candidateLabel.trim().toLowerCase()) {
    throw new Error('Use different labels for the two models.');
  }
}

function cleanProject(input: ProjectInput) {
  return {
    name: input.name.trim().slice(0, 200),
    description: input.description?.trim().slice(0, 2000) || null,
    workspaceId: input.workspaceId,
    workspaceName: input.workspaceName.slice(0, 256),
    baselineModelId: input.baselineModelId,
    baselineModelName: input.baselineModelName.slice(0, 256),
    baselineLabel: input.baselineLabel.trim().slice(0, 40),
    candidateModelId: input.candidateModelId,
    candidateModelName: input.candidateModelName.slice(0, 256),
    candidateLabel: input.candidateLabel.trim().slice(0, 40),
    defaultRuns: Math.min(20, Math.max(1, Math.round(input.defaultRuns))),
    defaultTolerancePct: input.defaultTolerancePct,
    defaultPassThreshold: input.defaultPassThreshold,
  };
}

async function listCases(client: AppClient, projectId: string): Promise<TestCaseRecord[]> {
  const records = await paginate((cursor) => {
    let query = client.data.TestCase.select(CASE_COLUMNS)
      .where({ projectId: { eq: projectId } })
      .orderBy({ caseKey: 'asc' })
      .first(100);
    if (cursor) query = query.after(cursor);
    return query.executePaginated();
  });
  return records.map(normalizeCase);
}

async function listRuns(client: AppClient, projectId: string): Promise<TestRunRecord[]> {
  const records = await paginate((cursor) => {
    let query = client.data.TestRun.select(RUN_COLUMNS)
      .where({ projectId: { eq: projectId } })
      .orderBy({ startedAt: 'desc' })
      .first(100);
    if (cursor) query = query.after(cursor);
    return query.executePaginated();
  });
  return records.map((item) => ({
    ...item,
    finishedAt: item.finishedAt ?? null,
    passRate: item.passRate === null || item.passRate === undefined ? null : Number(item.passRate),
  }));
}

async function listResults(client: AppClient, projectId: string): Promise<RunResultRecord[]> {
  const records = await paginate((cursor) => {
    let query = client.data.RunResult.select(RESULT_COLUMNS)
      .where({ projectId: { eq: projectId } })
      .orderBy({ runId: 'desc' })
      .first(100);
    if (cursor) query = query.after(cursor);
    return query.executePaginated();
  });
  return records.map(normalizeResult);
}

async function listChanges(client: AppClient, projectId: string): Promise<PrepChangeRecord[]> {
  const records = await paginate((cursor) => {
    let query = client.data.PrepChange.select([
      'id', 'projectId', 'changedAt', 'area', 'description', 'runIdBefore', 'runIdAfter',
    ]).where({ projectId: { eq: projectId } }).orderBy({ changedAt: 'desc' }).first(100);
    if (cursor) query = query.after(cursor);
    return query.executePaginated();
  });
  return records.map((item) => ({
    ...item,
    runIdBefore: item.runIdBefore ?? null,
    runIdAfter: item.runIdAfter ?? null,
  }));
}

async function listRequests(client: AppClient, projectId: string): Promise<RunRequestRecord[]> {
  const page = await client.data.RunRequest.select(REQUEST_COLUMNS)
    .where({ projectId: { eq: projectId } })
    .orderBy({ requestedAt: 'desc' })
    .first(25)
    .executePaginated();
  return page.items.map(normalizeRequest);
}

async function listGlobalRequests(client: AppClient): Promise<RunRequestRecord[]> {
  const page = await client.data.RunRequest.select(REQUEST_COLUMNS)
    .orderBy({ requestedAt: 'desc' })
    .first(10)
    .executePaginated();
  return page.items.map(normalizeRequest);
}

async function listFields(client: AppClient, projectId: string): Promise<ModelFieldRecord[]> {
  const records = await paginate((cursor) => {
    let query = client.data.ModelField.select([
      'id', 'projectId', 'side', 'tableName', 'name', 'kind', 'dataType',
    ]).where({ projectId: { eq: projectId } }).orderBy({ tableName: 'asc' }).first(100);
    if (cursor) query = query.after(cursor);
    return query.executePaginated();
  });
  return records.map((item) => ({ ...item, dataType: item.dataType ?? null }));
}

function normalizeProject(item: ProjectRecord): ProjectRecord {
  return {
    ...item,
    description: item.description ?? null,
    defaultRuns: Number(item.defaultRuns),
    defaultTolerancePct: Number(item.defaultTolerancePct),
    defaultPassThreshold: Number(item.defaultPassThreshold),
    schemaMessage: item.schemaMessage ?? null,
    schemaRefreshedAt: item.schemaRefreshedAt ?? null,
    archived: readBoolean(item.archived, 'Project.archived'),
  };
}

function normalizeCase(item: TestCaseRecord): TestCaseRecord {
  return {
    ...item,
    reviewed: readBoolean(item.reviewed, 'TestCase.reviewed'),
    critical: readBoolean(item.critical, 'TestCase.critical'),
    negative: readBoolean(item.negative, 'TestCase.negative'),
    tolerancePct: Number(item.tolerancePct),
    runs: Number(item.runs),
    passThreshold: Number(item.passThreshold),
    excludedField: item.excludedField ?? null,
    notes: item.notes ?? null,
    expectedPreview: item.expectedPreview ?? null,
    expectedCheckedAt: item.expectedCheckedAt ?? null,
  };
}

function normalizeResult(item: RunResultRecord): RunResultRecord {
  return {
    ...item,
    passed: item.passed === null || item.passed === undefined ? null : readBoolean(item.passed, 'RunResult.passed'),
    generatedDaxPreview: item.generatedDaxPreview ?? null,
    answerPreview: item.answerPreview ?? null,
  };
}

function normalizeRequest(item: RunRequestRecord): RunRequestRecord {
  return {
    ...item,
    projectId: item.projectId ?? null,
    caseKeysJson: item.caseKeysJson ?? null,
    runsOverride: item.runsOverride ?? null,
    includeVariants: readBoolean(item.includeVariants, 'RunRequest.includeVariants'),
    payloadJson: item.payloadJson ?? null,
    startedAt: item.startedAt ?? null,
    finishedAt: item.finishedAt ?? null,
    runIdsJson: item.runIdsJson ?? null,
    resultJson: item.resultJson ?? null,
    message: item.message ?? null,
  };
}

function nextCursor(hasNextPage: boolean, endCursor: string | null | undefined): string | null {
  if (!hasNextPage) return null;
  if (!endCursor) throw new Error('The data service reported another page without a cursor.');
  return endCursor;
}

function readBoolean(value: boolean | 'true' | 'false', field: string): boolean {
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  throw new Error(`Invalid boolean value in ${field}.`);
}

export type { Target };
