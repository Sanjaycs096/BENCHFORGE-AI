import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { SAFE_TASK_ID_REGEX } from '../../shared/constants/index.ts';
import {
  assertValidContract,
  deriveOfficialTaskLifecycleState,
  deriveTaskCertificationState,
  validateContract,
} from '../../shared/schemas/index.ts';
import type {
  GenerationRunManifest,
  NoveltyEvidence,
  RequirementTraceability,
  StaticValidationReport,
  TaskArtifact,
  TaskWithDerivedCertification,
} from '../../shared/types/index.ts';
import { FactoryConfigService } from '../config/FactoryConfigService.ts';
import {
  buildZipBuffer,
  collectDirectoryZipEntries,
  type ZipEntryInput,
} from '../generation/ZipExporter.ts';
import { AtomicStorage, resolveSafePath, sha256Hex } from '../storage/AtomicStorage.ts';

export class TaskRegistryService {
  private readonly storage: AtomicStorage;
  private readonly configService: FactoryConfigService;

  constructor(storage: AtomicStorage, configService: FactoryConfigService) {
    this.storage = storage;
    this.configService = configService;
  }

  public async registerTask(taskArtifact: TaskArtifact): Promise<TaskWithDerivedCertification> {
    const {
      certificationState: _omitDerived,
      officialStatus: _omitOfficial,
      ...cleanArtifact
    } = taskArtifact as TaskArtifact & { certificationState?: unknown; officialStatus?: unknown };
    if (!SAFE_TASK_ID_REGEX.test(cleanArtifact.taskId)) {
      throw new Error(`Invalid task ID: ${cleanArtifact.taskId}`);
    }
    assertValidContract('TaskArtifact', cleanArtifact);
    await this.storage.writeJsonAtomic(`tasks/${cleanArtifact.taskId}/task-artifact.json`, cleanArtifact);
    const genCfg = await this.configService.getGenerationConfig();
    const mutThreshold = genCfg.mutationScoreThreshold;
    const qualThreshold = genCfg.qualityThreshold ?? 85;
    return {
      ...cleanArtifact,
      certificationState: deriveTaskCertificationState(cleanArtifact, mutThreshold, qualThreshold),
      officialStatus: deriveOfficialTaskLifecycleState(cleanArtifact, mutThreshold, qualThreshold),
    };
  }

  public async getTask(taskId: string): Promise<TaskWithDerivedCertification | null> {
    if (!SAFE_TASK_ID_REGEX.test(taskId)) {
      throw new Error('Invalid task ID.');
    }
    const genCfg = await this.configService.getGenerationConfig();
    const mutThreshold = genCfg.mutationScoreThreshold;
    const qualThreshold = genCfg.qualityThreshold ?? 85;
    const parsed = await this.storage.readJson<TaskArtifact>(`tasks/${taskId}/task-artifact.json`);
    if (!parsed) return null;
    const validation = validateContract('TaskArtifact', parsed);
    if (!validation.valid) return null;
    return {
      ...parsed,
      certificationState: deriveTaskCertificationState(parsed, mutThreshold, qualThreshold),
      officialStatus: deriveOfficialTaskLifecycleState(parsed, mutThreshold, qualThreshold),
    };
  }

  public async listTasks(): Promise<TaskWithDerivedCertification[]> {
    await this.storage.ensureWorkspaceDirs();
    const genCfg = await this.configService.getGenerationConfig();
    const mutThreshold = genCfg.mutationScoreThreshold;
    const qualThreshold = genCfg.qualityThreshold ?? 85;
    const tasksRoot = this.storage.paths.tasks;
    const entries = await fsp.readdir(tasksRoot, { withFileTypes: true });
    const tasks: TaskWithDerivedCertification[] = [];

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (!SAFE_TASK_ID_REGEX.test(entry.name)) continue;

      const metaPath = path.join(tasksRoot, entry.name, 'task-artifact.json');
      if (!fs.existsSync(metaPath)) continue;

      try {
        const raw = await fsp.readFile(metaPath, 'utf8');
        const parsed = JSON.parse(raw) as TaskArtifact;
        const validation = validateContract('TaskArtifact', parsed);
        if (!validation.valid) continue;

        tasks.push({
          ...parsed,
          certificationState: deriveTaskCertificationState(parsed, mutThreshold, qualThreshold),
          officialStatus: deriveOfficialTaskLifecycleState(parsed, mutThreshold, qualThreshold),
        });
      } catch {
        // Ignore malformed task directories rather than crashing registry listing
      }
    }

    tasks.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return tasks;
  }

  public async invalidateTaskCertification(taskId: string, reason: string): Promise<TaskWithDerivedCertification | null> {
    const existing = await this.storage.readJson<TaskArtifact>(`tasks/${taskId}/task-artifact.json`);
    if (!existing) return null;
    const updated: TaskArtifact = {
      ...existing,
      validation: null,
      mutation: null,
      reproducibility: null,
      qualityEvaluation: null,
      passportStatus: existing.passportPath ? 'STALE' : 'NONE',
      updatedAt: new Date().toISOString(),
    };
    await this.registerTask(updated);
    void reason;
    return this.getTask(taskId);
  }

  public async getTaskTraceability(taskId: string): Promise<RequirementTraceability | null> {
    const task = await this.getTask(taskId);
    if (!task) return null;
    if (task.traceability) return task.traceability;
    if (task.runId && task.candidateId) {
      return this.storage.readJson<RequirementTraceability>(
        `runs/${task.runId}/candidates/${task.candidateId}/traceability.json`,
      );
    }
    return null;
  }

  public async getTaskNovelty(taskId: string): Promise<NoveltyEvidence | null> {
    const task = await this.getTask(taskId);
    if (!task) return null;
    if (task.novelty) return task.novelty;
    if (task.runId && task.candidateId) {
      return this.storage.readJson<NoveltyEvidence>(
        `runs/${task.runId}/candidates/${task.candidateId}/novelty-evidence.json`,
      );
    }
    return null;
  }

  public async getTaskStaticValidation(taskId: string): Promise<StaticValidationReport | null> {
    const task = await this.getTask(taskId);
    if (!task) return null;
    if (task.staticValidation) return task.staticValidation;
    if (task.runId && task.candidateId) {
      return this.storage.readJson<StaticValidationReport>(
        `runs/${task.runId}/candidates/${task.candidateId}/static-validation.json`,
      );
    }
    return null;
  }

  public async getTaskFileContent(taskId: string, relativeFile: string): Promise<{
    taskId: string;
    path: string;
    content: string;
  } | null> {
    if (!SAFE_TASK_ID_REGEX.test(taskId)) {
      throw new Error('Invalid task ID.');
    }
    const taskDir = resolveSafePath(this.storage.paths.tasks, taskId);
    if (!fs.existsSync(taskDir)) {
      return null;
    }
    const safeFile = resolveSafePath(taskDir, relativeFile);
    if (!fs.existsSync(safeFile)) {
      return null;
    }
    const content = await fsp.readFile(safeFile, 'utf8');
    return {
      taskId,
      path: relativeFile,
      content,
    };
  }

  public async exportTaskZip(taskId: string): Promise<{
    filename: string;
    buffer: Buffer;
    sha256: string;
  } | null> {
    const task = await this.getTask(taskId);
    if (!task) return null;
    const taskDir = resolveSafePath(this.storage.paths.tasks, taskId);
    const entries: ZipEntryInput[] = await collectDirectoryZipEntries(taskDir, taskId);
    if (task.runId && task.candidateId) {
      const candDir = this.storage.resolveInWorkspace(`runs/${task.runId}/candidates/${task.candidateId}`);
      if (fs.existsSync(candDir)) {
        const candEntries = await collectDirectoryZipEntries(candDir, `${taskId}/_evidence`);
        entries.push(...candEntries);
      }
    }
    const buffer = buildZipBuffer(entries);
    return {
      filename: `benchforge-task-${taskId}.zip`,
      buffer,
      sha256: sha256Hex(buffer),
    };
  }

  public async exportRunBatchZip(runId: string): Promise<{
    filename: string;
    buffer: Buffer;
    sha256: string;
  } | null> {
    if (!/^[a-z0-9-]+$/i.test(runId)) {
      throw new Error('Invalid run ID.');
    }
    const manifest = await this.storage.readJson<GenerationRunManifest>(`runs/${runId}/run-manifest.json`);
    if (!manifest) return null;

    const entries: ZipEntryInput[] = [];
    const runDir = this.storage.resolveInWorkspace(`runs/${runId}`);
    entries.push(...(await collectDirectoryZipEntries(runDir, `_run-evidence/${runId}`)));

    for (const cand of manifest.candidates) {
      if (!cand.taskId) continue;
      const taskDir = resolveSafePath(this.storage.paths.tasks, cand.taskId);
      if (fs.existsSync(taskDir)) {
        entries.push(...(await collectDirectoryZipEntries(taskDir, `tasks/${cand.taskId}`)));
      }
    }

    const buffer = buildZipBuffer(entries);
    return {
      filename: `benchforge-batch-${runId}.zip`,
      buffer,
      sha256: sha256Hex(buffer),
    };
  }
}
