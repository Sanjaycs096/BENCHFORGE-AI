import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  MUTATION_OPERATORS,
  QUALITY_POLICY_DEFAULTS,
  SCHEMA_VERSION,
} from '../../shared/constants/index.ts';
import { assertValidContract } from '../../shared/schemas/index.ts';
import type {
  MutantClassification,
  MutantDefinition,
  MutationExecutionRecord,
  MutationResult,
  TaskArtifact,
} from '../../shared/types/index.ts';
import { detectHostedPreviewPolicy } from '../environment/EnvironmentDetector.ts';
import { ActivityLogger } from '../logging/ActivityLogger.ts';
import { RepositoryManager } from '../repository/RepositoryManager.ts';
import { AtomicStorage, resolveSafePath, sha256Hex } from '../storage/AtomicStorage.ts';

interface PythonMutatorOutput {
  ok: boolean;
  taskId?: string;
  totalCandidatesDiscovered?: number;
  mutants: Array<MutantDefinition & { mutatedContent: string }>;
  errors?: string[];
  error?: string;
}

export class MutationEngine {
  private readonly storage: AtomicStorage;
  private readonly repoManager: RepositoryManager;
  private readonly activity: ActivityLogger;

  constructor(storage: AtomicStorage, repoManager: RepositoryManager, activity: ActivityLogger) {
    this.storage = storage;
    this.repoManager = repoManager;
    this.activity = activity;
  }

  /**
   * Non-executing pure-AST mutant construction using Python's `ast` module.
   * Safe to run in both HOSTED_PREVIEW and LOCAL_NODE because repository code and tests are never executed.
   */
  public async constructMutants(
    task: TaskArtifact,
    budget: number = QUALITY_POLICY_DEFAULTS.mutationBudget,
  ): Promise<{
    definitions: Array<MutantDefinition & { mutatedContent: string }>;
    errors: string[];
  }> {
    const edits = task.solutionProposal?.edits ?? [];
    if (edits.length === 0) {
      return {
        definitions: [],
        errors: ['No solutionProposal edits present for AST mutant construction.'],
      };
    }

    const filesPayload: Array<{
      path: string;
      baselineContent: string;
      patchedContent: string;
      relatedRequirementIds: string[];
    }> = [];

    for (const edit of edits) {
      let baselineContent = '';
      try {
        const fetched = await this.repoManager.getFileContent(edit.path, task.baselineCommitSha);
        baselineContent = fetched.content;
      } catch {
        baselineContent = '';
      }
      filesPayload.push({
        path: edit.path,
        baselineContent,
        patchedContent: edit.updatedContent,
        relatedRequirementIds: edit.relatedRequirementIds,
      });
    }

    const scriptPath = path.resolve(process.cwd(), 'scripts', 'mutate_python.py');
    const taskVersion =
      'contractSha256' in task.contract && task.contract.contractSha256
        ? task.contract.contractSha256.slice(0, 12)
        : '1.0.0';
    const payloadStr = JSON.stringify({
      taskId: task.taskId,
      taskVersion,
      budget,
      files: filesPayload,
    });

    const parsed = await new Promise<PythonMutatorOutput>((resolve, reject) => {
      const child = execFile(
        'python3',
        [scriptPath],
        { timeout: 15000, windowsHide: true, maxBuffer: 15 * 1024 * 1024 },
        (err, stdout, stderr) => {
          if (err && !stdout) {
            reject(new Error(`Python AST mutator failed: ${stderr || err.message}`));
            return;
          }
          try {
            resolve(JSON.parse(stdout) as PythonMutatorOutput);
          } catch (parseErr) {
            reject(new Error(`Invalid JSON from AST mutator: ${String(parseErr)}`));
          }
        },
      );
      child.stdin?.write(payloadStr);
      child.stdin?.end();
    });

    if (!parsed.ok) {
      return {
        definitions: [],
        errors: [parsed.error ?? 'Unknown AST mutator failure', ...(parsed.errors ?? [])],
      };
    }

    await this.storage.writeJsonAtomic(`evidence/mutations/${task.taskId}-constructed.json`, {
      schemaVersion: SCHEMA_VERSION,
      taskId: task.taskId,
      budget,
      totalCandidatesDiscovered: parsed.totalCandidatesDiscovered ?? parsed.mutants.length,
      mutants: parsed.mutants.map(({ mutatedContent: _omit, ...def }) => def),
      errors: parsed.errors ?? [],
      constructedAt: new Date().toISOString(),
    });

    return {
      definitions: parsed.mutants,
      errors: parsed.errors ?? [],
    };
  }

  private summarizeMutationReport(input: {
    mutationId: string;
    task: TaskArtifact;
    records: MutationExecutionRecord[];
    threshold: number;
    evaluationState: NonNullable<MutationResult['evaluationState']>;
    status: MutationResult['status'];
    blockingReasons: string[];
    executedAt: string | null;
  }): MutationResult {
    const killedMutants = input.records.filter((m) => m.outcome === 'KILLED').length;
    const survivingMutants = input.records.filter((m) => m.outcome === 'SURVIVED').length;
    const invalidMutants = input.records.filter((m) => m.outcome === 'INVALID').length;
    const equivalentMutants = input.records.filter((m) => m.outcome === 'EQUIVALENT').length;
    const unresolvedMutants = input.records.filter((m) => m.outcome === 'UNRESOLVED').length;
    const timeoutMutants = input.records.filter((m) => m.outcome === 'TIMEOUT').length;

    const validDenom = killedMutants + survivingMutants;
    const score =
      input.evaluationState === 'EXECUTED' && validDenom > 0
        ? Number((killedMutants / validDenom).toFixed(4))
        : null;

    const finalState: MutationResult['evaluationState'] =
      input.evaluationState === 'EXECUTED' && validDenom === 0
        ? 'NOT_EVALUABLE'
        : input.evaluationState;

    const finalStatus: MutationResult['status'] =
      finalState === 'CONSTRUCTED_ONLY' || finalState === 'BLOCKED'
        ? 'BLOCKED'
        : finalState === 'NOT_EVALUABLE' || finalState === 'FAILED'
          ? 'FAILED'
          : unresolvedMutants > 0 || timeoutMutants > 0
            ? 'FAILED'
            : score !== null && score >= input.threshold
              ? 'PASSED'
              : 'FAILED';

    const requirementMutationCoverage: NonNullable<MutationResult['requirementMutationCoverage']> = {};
    for (const req of ('functionalRequirements' in input.task.contract
      ? input.task.contract.functionalRequirements
      : [])) {
      const relevant = input.records.filter((m) => m.relatedRequirementIds.includes(req.id));
      const rk = relevant.filter((m) => m.outcome === 'KILLED').length;
      const rs = relevant.filter((m) => m.outcome === 'SURVIVED').length;
      requirementMutationCoverage[req.id] = {
        totalMutants: relevant.length,
        killedMutants: rk,
        survivingMutants: rs,
        coverageRatio: rk + rs > 0 ? Number((rk / (rk + rs)).toFixed(4)) : null,
      };
    }

    const result: MutationResult = {
      schemaVersion: SCHEMA_VERSION,
      mutationId: input.mutationId,
      taskId: input.task.taskId,
      status: finalStatus,
      provenance: 'LOCAL_EXECUTION',
      evaluationState: finalState,
      categories: Array.from(new Set(input.records.map((m) => m.operator))),
      generatedMutants: input.records.length,
      killedMutants,
      survivingMutants,
      invalidMutants,
      equivalentMutants,
      unresolvedMutants,
      timeoutMutants,
      mutationScore: score,
      thresholdUsed: input.threshold,
      meetsThreshold: score !== null && score >= input.threshold && unresolvedMutants === 0 && timeoutMutants === 0,
      mutants: input.records,
      testToMutantMap: input.records.map((m) => ({
        mutantId: m.mutantId,
        category: m.operator,
        killingTests: m.killingTests,
        outcome: m.outcome,
      })),
      requirementMutationCoverage,
      blockingReasons: input.blockingReasons,
      executedAt: input.executedAt,
    };

    assertValidContract('MutationResult', result);
    return result;
  }

  /**
   * Executes constructed AST mutants against test_feature.py ONLY inside isolated disposable Docker
   * containers (`--network=none`) when LOCAL_NODE + Docker daemon are operational.
   */
  public async runMutationAnalysis(input: {
    task: TaskArtifact;
    budget?: number;
    threshold?: number;
    timeoutMs?: number;
    signal?: AbortSignal;
  }): Promise<MutationResult> {
    const startMs = Date.now();
    const mutationId = `mutrun-${input.task.taskId}-${crypto.randomBytes(3).toString('hex')}`;
    const budget = input.budget ?? QUALITY_POLICY_DEFAULTS.mutationBudget;
    const threshold = input.threshold ?? QUALITY_POLICY_DEFAULTS.mutationScoreThreshold;
    const perMutantTimeoutMs = Math.min(input.timeoutMs ?? 90_000, 120_000);

    const { definitions, errors } = await this.constructMutants(taskFromInput(input.task), budget);
    const policy = detectHostedPreviewPolicy();

    // Check Docker availability without side effects
    const dockerReady =
      policy.localExecutionAllowed &&
      (await new Promise<boolean>((resolve) => {
        execFile('docker', ['info', '--format', '{{.ServerVersion}}'], { timeout: 4000, windowsHide: true }, (err) =>
          resolve(!err),
        );
      }));

    if (!dockerReady || definitions.length === 0) {
      const unresolvedRecords: MutationExecutionRecord[] = definitions.map((d) => ({
        mutantId: d.mutantId,
        operator: d.operator,
        sourceFile: d.sourceFile,
        lineStart: d.lineStart,
        lineEnd: d.lineEnd,
        originalSnippet: d.originalSnippet,
        mutatedSnippet: d.mutatedSnippet,
        diffPreview: d.diffPreview,
        relatedRequirementIds: d.relatedRequirementIds,
        outcome: 'UNRESOLVED',
        killingTests: [],
        regressionFailures: [],
        equivalentJustification: null,
        executionError: dockerReady
          ? 'No AST mutants matched solution diff.'
          : 'Containerized mutation execution requires local Node runtime + Docker daemon.',
        durationMs: null,
        exitCode: null,
        executedInContainer: false,
      }));

      const blockingReasons = [
        ...errors,
        ...(!dockerReady
          ? [
              !policy.localExecutionAllowed
                ? policy.reason
                : 'Docker daemon unavailable: AST mutants constructed statically only (CONSTRUCTED_ONLY).',
            ]
          : ['Zero AST mutants could be constructed from solution edits.']),
      ];

      const report = this.summarizeMutationReport({
        mutationId,
        task: input.task,
        records: unresolvedRecords,
        threshold,
        evaluationState: !dockerReady ? 'CONSTRUCTED_ONLY' : 'NOT_EVALUABLE',
        status: 'BLOCKED',
        blockingReasons,
        executedAt: null,
      });

      await this.storage.writeJsonAtomic(`evidence/mutations/${input.task.taskId}-mutation.json`, report);
      return report;
    }

    // Build disposable Docker image once from task environment/Dockerfile
    const taskDir = resolveSafePath(this.storage.paths.tasks, input.task.taskId);
    const imageTag = `benchforge-mut-${input.task.taskId}-${crypto.randomBytes(2).toString('hex')}`;
    const dockerfilePath = resolveSafePath(taskDir, 'environment/Dockerfile');

    const buildOk = await new Promise<{ ok: boolean; err: string | null }>((resolve) => {
      execFile(
        'docker',
        ['build', '-t', imageTag, '-f', dockerfilePath, path.dirname(dockerfilePath)],
        { timeout: 300_000, windowsHide: true, maxBuffer: 10 * 1024 * 1024 },
        (err, _stdout, stderr) => {
          resolve(err ? { ok: false, err: stderr || err.message } : { ok: true, err: null });
        },
      );
    });

    if (!buildOk.ok) {
      const blockedRecords: MutationExecutionRecord[] = definitions.map((d) => ({
        mutantId: d.mutantId,
        operator: d.operator,
        sourceFile: d.sourceFile,
        lineStart: d.lineStart,
        lineEnd: d.lineEnd,
        originalSnippet: d.originalSnippet,
        mutatedSnippet: d.mutatedSnippet,
        diffPreview: d.diffPreview,
        relatedRequirementIds: d.relatedRequirementIds,
        outcome: 'UNRESOLVED',
        killingTests: [],
        regressionFailures: [],
        equivalentJustification: null,
        executionError: `Docker build failed: ${buildOk.err}`,
        durationMs: null,
        exitCode: null,
        executedInContainer: false,
      }));
      const report = this.summarizeMutationReport({
        mutationId,
        task: input.task,
        records: blockedRecords,
        threshold,
        evaluationState: 'FAILED',
        status: 'FAILED',
        blockingReasons: [`Docker image build failed for mutation container: ${buildOk.err}`],
        executedAt: new Date().toISOString(),
      });
      await this.storage.writeJsonAtomic(`evidence/mutations/${input.task.taskId}-mutation.json`, report);
      return report;
    }

    const tempOverlayRoot = path.join(os.tmpdir(), `benchforge-mut-${mutationId}`);
    const records: MutationExecutionRecord[] = [];

    try {
      await fsp.mkdir(tempOverlayRoot, { recursive: true });
      const testFeatureSrc = resolveSafePath(taskDir, 'tests/test_feature.py');

      for (const def of definitions) {
        if (input.signal?.aborted) break;
        const mutDir = path.join(tempOverlayRoot, def.mutantId);
        await fsp.mkdir(mutDir, { recursive: true });

        // Write full patched files with ONLY this mutant's sourceFile swapped to mutatedContent
        const filesToMount: Array<{ containerPath: string; hostPath: string }> = [];
        for (const edit of input.task.solutionProposal?.edits ?? []) {
          const content = edit.path === def.sourceFile ? def.mutatedContent : edit.updatedContent;
          const hostFile = path.join(mutDir, sha256Hex(edit.path).slice(0, 12) + '.py');
          await fsp.writeFile(hostFile, content, 'utf8');
          filesToMount.push({ hostPath: hostFile, containerPath: `/app/${edit.path}` });
        }

        const mutArgs = [
          'run',
          '--rm',
          '--network=none',
          '--label',
          `benchforge-mutation=${mutationId}`,
          '-v',
          `${testFeatureSrc}:/app/tests/test_feature.py:ro`,
          ...filesToMount.flatMap((m) => ['-v', `${m.hostPath}:${m.containerPath}:ro`]),
          imageTag,
          'python',
          '-m',
          'pytest',
          '/app/tests/test_feature.py',
          '-v',
          '--tb=short',
        ];

        const mutStart = Date.now();
        let outcome: MutantClassification = 'UNRESOLVED';
        let mutExit: number | null = null;
        let execErr: string | null = null;
        let killingTests: string[] = [];

        await new Promise<void>((resolve) => {
          execFile(
            'docker',
            mutArgs,
            { timeout: perMutantTimeoutMs, windowsHide: true, maxBuffer: 5 * 1024 * 1024 },
            (err, stdout, stderr) => {
              const combined = `${stdout ?? ''}\n${stderr ?? ''}`;
              if (!err) {
                mutExit = 0;
                outcome = 'SURVIVED';
              } else {
                const e = err as { code?: number; killed?: boolean; message?: string };
                mutExit = typeof e.code === 'number' ? e.code : 2;
                if (e.killed || /timed out/i.test(e.message ?? '')) {
                  outcome = 'TIMEOUT';
                  execErr = 'Mutant execution timed out';
                } else if (mutExit === 1) {
                  outcome = 'KILLED';
                  killingTests = combined
                    .split('\n')
                    .filter((l) => l.includes(' FAILED'))
                    .map((l) => l.split(' FAILED')[0].trim())
                    .filter(Boolean);
                } else if (mutExit >= 2) {
                  if (/SyntaxError|IndentationError/.test(combined)) {
                    outcome = 'INVALID';
                  } else {
                    outcome = 'UNRESOLVED';
                  }
                  execErr = combined.slice(-500);
                }
              }
              resolve();
            },
          );
        });

        records.push({
          mutantId: def.mutantId,
          operator: def.operator,
          sourceFile: def.sourceFile,
          lineStart: def.lineStart,
          lineEnd: def.lineEnd,
          originalSnippet: def.originalSnippet,
          mutatedSnippet: def.mutatedSnippet,
          diffPreview: def.diffPreview,
          relatedRequirementIds: def.relatedRequirementIds,
          outcome,
          killingTests,
          regressionFailures: [],
          equivalentJustification: null,
          executionError: execErr,
          durationMs: Date.now() - mutStart,
          exitCode: mutExit,
          executedInContainer: true,
        });
      }
    } finally {
      await fsp.rm(tempOverlayRoot, { recursive: true, force: true }).catch(() => {});
      await new Promise<void>((resolve) => {
        execFile('docker', ['rmi', '-f', imageTag], { timeout: 10000, windowsHide: true }, () => resolve());
      });
    }

    const report = this.summarizeMutationReport({
      mutationId,
      task: input.task,
      records,
      threshold,
      evaluationState: 'EXECUTED',
      status: 'PASSED',
      blockingReasons: errors,
      executedAt: new Date().toISOString(),
    });

    await this.storage.writeJsonAtomic(`evidence/mutations/${input.task.taskId}-mutation.json`, report);
    await this.activity.log({
      runId: mutationId,
      operation: 'mutation.run.finish',
      component: 'VALIDATION',
      severity: report.status === 'PASSED' ? 'INFO' : 'WARN',
      status: report.status,
      durationMs: Date.now() - startMs,
      message: `Mutation analysis for ${input.task.taskId}: score=${report.mutationScore ?? 'N/A'} (${report.killedMutants} killed, ${report.survivingMutants} survived, ${report.unresolvedMutants ?? 0} unresolved).`,
    });

    return report;
  }

  public getSupportedOperators() {
    return MUTATION_OPERATORS;
  }
}

function taskFromInput(task: TaskArtifact): TaskArtifact {
  return task;
}
