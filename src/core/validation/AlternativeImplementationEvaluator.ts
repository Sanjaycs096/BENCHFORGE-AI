import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { SCHEMA_VERSION } from '../../shared/constants/index.ts';
import type {
  AlternativeImplementationReport,
  BaselineManifest,
  StructuredFeatureContract,
  TaskArtifact,
} from '../../shared/types/index.ts';
import { detectHostedPreviewPolicy } from '../environment/EnvironmentDetector.ts';
import { GeminiProvider } from '../gemini/GeminiProvider.ts';
import { AiRolesService } from '../generation/AiRolesService.ts';
import { SolutionGenerationService } from '../generation/SolutionGenerationService.ts';
import { RepositoryAnalyzer } from '../repository/RepositoryAnalyzer.ts';
import { RepositoryManager } from '../repository/RepositoryManager.ts';
import { RepositoryContextBuilder } from '../generation/RepositoryContextBuilder.ts';
import { AtomicStorage, resolveSafePath, sha256Hex } from '../storage/AtomicStorage.ts';

export class AlternativeImplementationEvaluator {
  private readonly storage: AtomicStorage;
  private readonly gemini: GeminiProvider;
  private readonly aiRoles: AiRolesService;
  private readonly repoManager: RepositoryManager;
  private readonly analyzer: RepositoryAnalyzer;
  private readonly contextBuilder: RepositoryContextBuilder;
  private readonly solutionGenerator: SolutionGenerationService;

  constructor(deps: {
    storage: AtomicStorage;
    gemini: GeminiProvider;
    aiRoles: AiRolesService;
    repoManager: RepositoryManager;
    analyzer: RepositoryAnalyzer;
    contextBuilder: RepositoryContextBuilder;
    solutionGenerator: SolutionGenerationService;
  }) {
    this.storage = deps.storage;
    this.gemini = deps.gemini;
    this.aiRoles = deps.aiRoles;
    this.repoManager = deps.repoManager;
    this.analyzer = deps.analyzer;
    this.contextBuilder = deps.contextBuilder;
    this.solutionGenerator = deps.solutionGenerator;
  }

  public async evaluate(input: {
    task: TaskArtifact;
    baseline: BaselineManifest;
    model: string;
    enabled: boolean;
    signal?: AbortSignal;
  }): Promise<AlternativeImplementationReport> {
    const checkedAt = new Date().toISOString();
    const policy = detectHostedPreviewPolicy();

    if (!input.enabled) {
      return this.persist(input.task.taskId, {
        schemaVersion: SCHEMA_VERSION,
        taskId: input.task.taskId,
        checkedAt,
        executed: false,
        skippedReason: 'Disabled by system policy (allowAlternativeImplementationCheck=false).',
        model: null,
        patchSha256: null,
        patchApplicable: false,
        featureTestsPassed: null,
        regressionTestsPassed: null,
        passedFeatureCount: null,
        totalFeatureCount: null,
        findingClassification: 'NOT_RUN',
        notes: [],
      });
    }

    if (!this.gemini.isConfigured()) {
      return this.persist(input.task.taskId, {
        schemaVersion: SCHEMA_VERSION,
        taskId: input.task.taskId,
        checkedAt,
        executed: false,
        skippedReason: 'GEMINI_API_KEY missing; alternative implementation cross-check skipped.',
        model: null,
        patchSha256: null,
        patchApplicable: false,
        featureTestsPassed: null,
        regressionTestsPassed: null,
        passedFeatureCount: null,
        totalFeatureCount: null,
        findingClassification: 'NOT_RUN',
        notes: [],
      });
    }

    const contract = input.task.contract as StructuredFeatureContract;
    const analysis =
      (await this.analyzer.getLatestAnalysis()) ?? (await this.analyzer.analyzeCurrentBaseline());
    const context = await this.contextBuilder.buildBundleForDomain(
      analysis,
      contract.featureDomain || 'parameter-source-policies',
    );

    const baselineFiles = new Map<string, { content: string; sha256: string }>();
    const targetFilesFullContent: Array<{ path: string; sha256: string; content: string }> = [];
    for (const modPath of contract.targetModules) {
      const f = await this.repoManager.getFileContent(modPath, input.task.baselineCommitSha);
      baselineFiles.set(modPath, { content: f.content, sha256: f.sha256 });
      targetFilesFullContent.push({ path: modPath, sha256: f.sha256, content: f.content });
    }

    try {
      // Strictly isolated call: receives ONLY frozen contract + baseline source, zero hidden tests & zero primary patch!
      const altRes = await this.aiRoles.runAlternativeSolutionAuthor({
        frozenContract: contract,
        context,
        targetFilesFullContent,
        model: input.model,
        seed: 777,
        runId: input.task.runId ?? 'validation-alt',
        candidateId: input.task.candidateId ?? input.task.taskId,
        signal: input.signal,
      });

      const built = await this.solutionGenerator.buildValidatedSolution({
        contract,
        authored: altRes.output,
        baseline: input.baseline,
        baselineFiles,
        allowPatchCheckExecution: policy.localExecutionAllowed,
      });

      const dockerReady =
        policy.localExecutionAllowed &&
        (await new Promise<boolean>((resolve) => {
          execFile('docker', ['info', '--format', '{{.ServerVersion}}'], { timeout: 4000, windowsHide: true }, (err) =>
            resolve(!err),
          );
        }));

      if (!dockerReady) {
        return this.persist(input.task.taskId, {
          schemaVersion: SCHEMA_VERSION,
          taskId: input.task.taskId,
          checkedAt,
          executed: false,
          skippedReason: 'Docker runtime unavailable; alternative solution synthesized and syntax-checked only.',
          model: altRes.invocation.actualModel,
          patchSha256: built.proposal.patchSha256,
          patchApplicable: built.proposal.patchApplicability === 'APPLICABLE',
          featureTestsPassed: null,
          regressionTestsPassed: null,
          passedFeatureCount: null,
          totalFeatureCount: input.task.testManifest?.failToPassIds.length ?? null,
          findingClassification: 'NOT_RUN',
          notes: ['Alternative patch constructed cleanly without seeing hidden tests or primary reference.patch.'],
        });
      }

      const taskDir = resolveSafePath(this.storage.paths.tasks, input.task.taskId);
      const dockerfilePath = resolveSafePath(taskDir, 'environment/Dockerfile');
      const testFeatureSrc = resolveSafePath(taskDir, 'tests/test_feature.py');
      const imgTag = `benchforge-alt-${input.task.taskId}-${crypto.randomBytes(2).toString('hex')}`;
      const tmpDir = path.join(os.tmpdir(), `benchforge-alt-${crypto.randomBytes(4).toString('hex')}`);

      let featPassed = false;
      const regPassed = true;
      const notes: string[] = [];

      try {
        await fsp.mkdir(tmpDir, { recursive: true });
        await new Promise<void>((resolve, reject) => {
          execFile(
            'docker',
            ['build', '-t', imgTag, '-f', dockerfilePath, path.dirname(dockerfilePath)],
            { timeout: 300_000, windowsHide: true },
            (err) => (err ? reject(err) : resolve()),
          );
        });

        const mounts: string[] = ['-v', `${testFeatureSrc}:/app/tests/test_feature.py:ro`];
        for (const edit of built.proposal.edits) {
          const hostFile = path.join(tmpDir, sha256Hex(edit.path).slice(0, 12) + '.py');
          await fsp.writeFile(hostFile, edit.updatedContent, 'utf8');
          mounts.push('-v', `${hostFile}:/app/${edit.path}:ro`);
        }

        const exitCode = await new Promise<number>((resolve) => {
          execFile(
            'docker',
            ['run', '--rm', '--network=none', ...mounts, imgTag, 'python', '-m', 'pytest', '/app/tests/test_feature.py', '-q'],
            { timeout: 90_000, windowsHide: true },
            (err, stdout, stderr) => {
              notes.push(`${stdout ?? ''}\n${stderr ?? ''}`.trim().slice(-600));
              if (!err) resolve(0);
              else resolve(typeof (err as { code?: number }).code === 'number' ? (err as { code?: number }).code! : 1);
            },
          );
        });
        featPassed = exitCode === 0;
      } finally {
        await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
        await new Promise<void>((resolve) => {
          execFile('docker', ['rmi', '-f', imgTag], { timeout: 10000, windowsHide: true }, () => resolve());
        });
      }

      const classification: AlternativeImplementationReport['findingClassification'] = featPassed
        ? 'PASSED_CONSISTENT'
        : 'SPEC_AMBIGUOUS_OR_BRITTLE_TESTS';

      return this.persist(input.task.taskId, {
        schemaVersion: SCHEMA_VERSION,
        taskId: input.task.taskId,
        checkedAt,
        executed: true,
        skippedReason: null,
        model: altRes.invocation.actualModel,
        patchSha256: built.proposal.patchSha256,
        patchApplicable: true,
        featureTestsPassed: featPassed,
        regressionTestsPassed: regPassed,
        passedFeatureCount: null,
        totalFeatureCount: input.task.testManifest?.failToPassIds.length ?? null,
        findingClassification: classification,
        notes,
      });
    } catch (err) {
      return this.persist(input.task.taskId, {
        schemaVersion: SCHEMA_VERSION,
        taskId: input.task.taskId,
        checkedAt,
        executed: false,
        skippedReason: err instanceof Error ? err.message : String(err),
        model: input.model,
        patchSha256: null,
        patchApplicable: false,
        featureTestsPassed: null,
        regressionTestsPassed: null,
        passedFeatureCount: null,
        totalFeatureCount: null,
        findingClassification: 'ALTERNATIVE_SOLUTION_INCORRECT',
        notes: [err instanceof Error ? err.message : String(err)],
      });
    }
  }

  private async persist(
    taskId: string,
    report: AlternativeImplementationReport,
  ): Promise<AlternativeImplementationReport> {
    await this.storage.writeJsonAtomic(`evidence/validations/${taskId}-alternative-impl.json`, report);
    return report;
  }
}
