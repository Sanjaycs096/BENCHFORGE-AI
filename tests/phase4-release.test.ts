import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createBenchforgeServices } from '../src/core/BenchforgeContainer.ts';
import { isConfiguredSecretValue } from '../src/core/config/FactoryConfigService.ts';
import { HarborTaskPackager } from '../src/core/generation/HarborTaskPackager.ts';
import { buildZipBuffer } from '../src/core/generation/ZipExporter.ts';
import { ReleaseReadinessService } from '../src/core/release/ReleaseReadinessService.ts';
import { SubmissionExporter } from '../src/core/release/SubmissionExporter.ts';
import { sha256Hex } from '../src/core/storage/AtomicStorage.ts';
import { WorkspaceSnapshotError } from '../src/core/storage/WorkspaceSnapshotService.ts';
import { createApp } from '../src/server/app.ts';
import { APPROVED_REPOSITORY, SCHEMA_VERSION } from '../src/shared/constants/index.ts';
import { deriveOfficialTaskLifecycleState, deriveTaskCertificationState } from '../src/shared/schemas/index.ts';
import type {
  BaselineManifest,
  MutationResult,
  QualityEvaluationReport,
  TaskArtifact,
  ValidationResult,
} from '../src/shared/types/index.ts';

const COMMIT_SHA = APPROVED_REPOSITORY.defaultBaselineCommit;
const tempDirs: string[] = [];

afterEach(async () => {
  delete process.env.GEMINI_API_KEY;
  delete process.env.GITHUB_TOKEN;
  delete process.env.APP_URL;
  delete process.env.BENCHFORGE_ALLOW_LOCAL_EXECUTION;
  while (tempDirs.length > 0) {
    await fsp.rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

async function makeTempDir(prefix = 'bf-phase4-'): Promise<string> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeSampleTask(taskId: string, overrides?: Partial<TaskArtifact>): TaskArtifact {
  return {
    schemaVersion: SCHEMA_VERSION,
    taskId,
    title: `Sample Feature ${taskId}`,
    category: 'feature-development',
    baselineCommitSha: COMMIT_SHA,
    baselineVerificationStatus: 'VERIFIED',
    contract: {
      schemaVersion: SCHEMA_VERSION,
      contractId: `contract-${taskId}`,
      repositoryFullName: 'pallets/click',
      baselineCommitSha: COMMIT_SHA,
      title: `Sample Feature ${taskId}`,
      summary: 'Adds deterministic Click behavior.',
      category: 'feature-development',
      targetModules: ['src/click/core.py'],
      publicApiChanges: ['Command.check_mode'],
      acceptanceCriteria: [
        { id: 'AC-001', description: 'Checks mode strictly', verificationTarget: 'REQ-001' },
      ],
      nonGoals: [],
      noveltyEvidence: { checkedModules: ['src/click/core.py'], checkedTests: [], duplicateRiskScore: 0 },
      createdAt: new Date().toISOString(),
    },
    packageDir: `tasks/${taskId}/package`,
    files: [
      'instruction.md',
      'task.toml',
      'environment/Dockerfile',
      'solution/solve.sh',
      'solution/reference.patch',
      'tests/test.sh',
      'tests/test_feature.py',
      'tests/fail_to_pass.json',
      'tests/pass_to_pass.json',
    ],
    validation: null,
    mutation: null,
    traceability: {
      schemaVersion: SCHEMA_VERSION,
      taskId,
      contractId: `contract-${taskId}`,
      mappings: [
        {
          requirementId: 'REQ-001',
          testIdentifiers: ['test_feature_ok'],
          patchFiles: ['src/click/core.py'],
          status: 'PASSED',
        },
      ],
      coverageRatio: 1,
    },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

function makePassingValidation(taskId: string, overrides?: Partial<ValidationResult>): ValidationResult {
  return {
    schemaVersion: SCHEMA_VERSION,
    validationId: `val-${taskId}`,
    taskId,
    harborVersion: '0.25.0',
    provenance: 'LOCAL_EXECUTION',
    baselineIntegrity: 'PASSED',
    nopReward: 0,
    nopStatus: 'PASSED',
    oracleReward: 1,
    oracleStatus: 'PASSED',
    regressionStatus: 'PASSED',
    failureClassification: 'NONE',
    environmentFailures: [],
    durationMs: 1200,
    logPath: `evidence/${taskId}/val.log`,
    executedAt: new Date().toISOString(),
    ...overrides,
  };
}

function makePassingMutation(taskId: string, score = 0.9, overrides?: Partial<MutationResult>): MutationResult {
  return {
    schemaVersion: SCHEMA_VERSION,
    mutationId: `mut-${taskId}`,
    taskId,
    status: 'PASSED',
    provenance: 'LOCAL_EXECUTION',
    evaluationState: 'EXECUTED',
    categories: ['NEGATE_CONDITIONAL'],
    generatedMutants: 5,
    killedMutants: 5,
    survivingMutants: 0,
    invalidMutants: 0,
    equivalentMutants: 0,
    unresolvedMutants: 0,
    timeoutMutants: 0,
    mutationScore: score,
    thresholdUsed: 0.8,
    meetsThreshold: true,
    testToMutantMap: [],
    executedAt: new Date().toISOString(),
    ...overrides,
  };
}

function makeHighQualityEvaluation(taskId: string, qualityIndex = 96): QualityEvaluationReport {
  return {
    schemaVersion: SCHEMA_VERSION,
    taskId,
    evaluatedAt: new Date().toISOString(),
    mandatoryGates: [],
    mandatoryGatesPassed: true,
    failedMandatoryGateIds: [],
    components: [],
    qualityIndex,
    qualityThreshold: 85,
    evaluable: true,
    meetsThreshold: true,
    certificationEligible: true,
    incompleteReasons: [],
    disclaimer: 'Test fixture',
  };
}

describe('Phase 4: Release Hardening, Snapshot Integrity, Lifecycle & Submission Gates', () => {
  it('rejects placeholder template secret values and accepts genuine credentials', () => {
    expect(isConfiguredSecretValue(undefined)).toBe(false);
    expect(isConfiguredSecretValue('')).toBe(false);
    expect(isConfiguredSecretValue('MY_GEMINI_API_KEY')).toBe(false);
    expect(isConfiguredSecretValue('MY_GITHUB_TOKEN')).toBe(false);
    expect(isConfiguredSecretValue('<YOUR_API_KEY>')).toBe(false);
    expect(isConfiguredSecretValue('YOUR_SECRET_VALUE')).toBe(false);
    expect(isConfiguredSecretValue('REPLACE_WITH_KEY')).toBe(false);
    expect(isConfiguredSecretValue('CHANGEME_TOKEN')).toBe(false);
    expect(isConfiguredSecretValue('EXAMPLE_TOKEN_123')).toBe(false);
    expect(isConfiguredSecretValue('short')).toBe(false);
    expect(isConfiguredSecretValue('real-secret-token-value-1234567890')).toBe(true);
  });

  it('prevents high Quality Index from overriding failed Harbor NOP/Oracle acceptance and separates official counts', async () => {
    const root = await makeTempDir();
    const services = createBenchforgeServices({ workspaceRoot: root });
    await services.storage.ensureWorkspaceDirs();

    const baseline: BaselineManifest = {
      schemaVersion: SCHEMA_VERSION,
      repositoryOwner: 'pallets',
      repositoryName: 'click',
      repositoryUrl: APPROVED_REPOSITORY.url,
      selectedRelease: '8.5.1',
      releaseResolutionMethod: 'ANNOTATED_TAG',
      commitHash: COMMIT_SHA,
      license: 'BSD-3-Clause',
      localClonePath: null,
      acquisitionMode: 'LOCAL_GIT_CLONE',
      verificationStatus: 'VERIFIED',
      workingTreeClean: true,
      testResult: {
        status: 'PASSED',
        runner: 'pytest',
        exitCode: 0,
        passedCount: 10,
        failedCount: 0,
        skippedCount: 0,
        durationMs: 100,
        logPath: null,
        command: 'pytest',
        errorMessage: null,
      },
      evidenceReferences: [],
      acquiredAt: new Date().toISOString(),
      verifiedAt: new Date().toISOString(),
      limitations: [],
    };
    await services.storage.writeJsonAtomic('evidence/baseline-manifest.json', baseline);

    // Task A: High Quality Index (99), but Harbor NOP failed -> REJECTED in both official & internal certification
    const taskFailedNop = makeSampleTask('task-failed-nop', {
      validation: makePassingValidation('task-failed-nop', {
        nopReward: 1,
        nopStatus: 'FAILED',
      }),
      mutation: makePassingMutation('task-failed-nop', 1.0),
      qualityEvaluation: makeHighQualityEvaluation('task-failed-nop', 99),
    });

    expect(deriveOfficialTaskLifecycleState(taskFailedNop)).toBe('REJECTED');
    expect(deriveTaskCertificationState(taskFailedNop)).toBe('REJECTED');

    // Task B: Passes official Harbor NOP=0, Oracle=1, Regression=PASSED, but mutation failed -> QUALITY_ASSESSED (official validated), NOT INTERNALLY_CERTIFIED
    const taskOfficialOnly = makeSampleTask('task-official-only', {
      validation: makePassingValidation('task-official-only'),
      mutation: makePassingMutation('task-official-only', 0.4, {
        status: 'FAILED',
        meetsThreshold: false,
        killedMutants: 2,
        survivingMutants: 3,
      }),
      qualityEvaluation: makeHighQualityEvaluation('task-official-only', 72),
    });

    expect(deriveOfficialTaskLifecycleState(taskOfficialOnly)).toBe('QUALITY_ASSESSED');
    expect(deriveTaskCertificationState(taskOfficialOnly)).toBe('REJECTED');

    await services.tasks.registerTask(taskFailedNop);
    await services.tasks.registerTask(taskOfficialOnly);

    const collection = await services.collectionValidator.validateAndPersist(5);
    expect(collection.officialValidatedCount).toBe(1);
    expect(collection.officialValidatedTaskIds).toEqual(['task-official-only']);
    expect(collection.certifiedCount).toBe(0);
    expect(collection.officialComplete).toBe(false);
    expect(collection.status).toBe('INCOMPLETE');
  });

  it('generates Harbor Dockerfile with flit_core and --no-build-isolation editable install', async () => {
    const root = await makeTempDir();
    const services = createBenchforgeServices({ workspaceRoot: root });
    const packager = new HarborTaskPackager(services.storage);
    const dockerfile = packager.renderDockerfile(COMMIT_SHA);

    expect(dockerfile).toContain('FROM python:3.12-slim');
    expect(dockerfile).toContain('flit_core>=3.11,<4');
    expect(dockerfile).toContain('pytest==8.3.5');
    expect(dockerfile).toContain('python -m pip install --no-build-isolation --no-deps -e .');
    expect(dockerfile).toContain(COMMIT_SHA);
  });

  it('creates, restores, detects tampering, enforces overwrite guard, and rejects path traversal in WorkspaceSnapshotService', async () => {
    const srcRoot = await makeTempDir('bf-snap-src-');
    const servicesSrc = createBenchforgeServices({ workspaceRoot: srcRoot });
    await servicesSrc.storage.ensureWorkspaceDirs();

    // Write valid config + simulated secret file + task artifact
    await servicesSrc.config.updateGenerationConfig({ randomSeed: 909 });
    await servicesSrc.storage.writeJsonAtomic('tasks/demo-task/task-artifact.json', makeSampleTask('demo-task'));
    await fsp.writeFile(path.join(srcRoot, 'config/.env.secret'), 'GEMINI_API_KEY=should_never_be_packaged\n', 'utf8');

    const snapshot = await servicesSrc.snapshot.createSnapshot({ persistToDisk: false });
    expect(snapshot.manifest.fileCount).toBeGreaterThan(0);
    expect(snapshot.manifest.files.some((f) => f.path.includes('.env'))).toBe(false);

    // 1. Restore cleanly into empty target workspace
    const destRoot = await makeTempDir('bf-snap-dst-');
    const servicesDest = createBenchforgeServices({ workspaceRoot: destRoot });
    const restored = await servicesDest.snapshot.restoreSnapshot(snapshot.buffer);
    expect(restored.restoredFiles).toBe(snapshot.manifest.fileCount);
    expect(fs.existsSync(path.join(destRoot, 'tasks/demo-task/task-artifact.json'))).toBe(true);

    // 2. Overwrite guard triggers 409 SNAPSHOT_OVERWRITE_DENIED without forceOverwrite
    await expect(servicesDest.snapshot.restoreSnapshot(snapshot.buffer)).rejects.toMatchObject({
      code: 'SNAPSHOT_OVERWRITE_DENIED',
      statusCode: 409,
    });
    const forced = await servicesDest.snapshot.restoreSnapshot(snapshot.buffer, { forceOverwrite: true });
    expect(forced.restoredFiles).toBe(snapshot.manifest.fileCount);

    // 3. Tampered manifest digest or file hash is rejected
    const tamperedContent = Buffer.from('{"corrupted":true}', 'utf8');
    const tamperedManifest = {
      schemaVersion: SCHEMA_VERSION,
      snapshotId: 'snap-tampered',
      createdAt: new Date().toISOString(),
      appVersion: '1.0.0',
      repositoryUrl: APPROVED_REPOSITORY.url,
      baselineCommitSha: null,
      includedDirectories: ['config'],
      excludedPatterns: ['.env*'],
      fileCount: 1,
      files: [
        {
          path: 'config/test.json',
          sizeBytes: tamperedContent.length,
          sha256: sha256Hex(Buffer.from('different', 'utf8')),
        },
      ],
    };
    const coreDigest = sha256Hex(JSON.stringify(tamperedManifest));
    const tamperedZip = buildZipBuffer([
      { archivePath: 'config/test.json', content: tamperedContent },
      {
        archivePath: 'snapshot-manifest.json',
        content: Buffer.from(JSON.stringify({ ...tamperedManifest, manifestSha256: coreDigest }), 'utf8'),
      },
    ]);
    await expect(
      servicesDest.snapshot.restoreSnapshot(tamperedZip, { forceOverwrite: true }),
    ).rejects.toThrow(WorkspaceSnapshotError);

    // 4. Zip-slip traversal archive (raw external payload) is rejected cleanly
    const traversalZip = buildZipBuffer([
      { archivePath: 'xx/outside.txt', content: Buffer.from('bad', 'utf8') },
    ]);
    const patchedHex = traversalZip
      .toString('hex')
      .replaceAll(Buffer.from('xx/outside.txt').toString('hex'), Buffer.from('../outside.txt').toString('hex'));
    const maliciousTraversalZip = Buffer.from(patchedHex, 'hex');
    await expect(
      servicesDest.snapshot.restoreSnapshot(maliciousTraversalZip, { forceOverwrite: true }),
    ).rejects.toMatchObject({
      code: 'SNAPSHOT_INVALID_ARCHIVE',
      statusCode: 400,
    });
  });

  it('evaluates honest ReleaseReadiness & SubmissionExporter checksum verification without claiming SUBMISSION_READY at 0 tasks', async () => {
    const projectDir = await makeTempDir('bf-proj-');
    const workspaceDir = path.join(projectDir, 'workspace');
    await fsp.mkdir(path.join(projectDir, 'dist/assets'), { recursive: true });
    await fsp.mkdir(path.join(projectDir, 'docs'), { recursive: true });
    await fsp.writeFile(path.join(projectDir, 'dist/index.html'), '<html></html>', 'utf8');
    await fsp.writeFile(path.join(projectDir, 'package.json'), JSON.stringify({ name: 'benchforge-ai', version: '1.0.0' }), 'utf8');
    await fsp.writeFile(path.join(projectDir, 'package-lock.json'), '{"lockfileVersion":3}\n', 'utf8');
    for (const doc of [
      'README.md',
      'docs/QUICK_START.md',
      'docs/RELEASE_CHECKLIST.md',
      'docs/SUBMISSION_GUIDE.md',
      'docs/THREAT_MODEL.md',
    ]) {
      await fsp.writeFile(path.join(projectDir, doc), '# Clean doc\n', 'utf8');
    }

    const services = createBenchforgeServices({ workspaceRoot: workspaceDir });
    const readinessSvc = new ReleaseReadinessService({
      storage: services.storage,
      config: services.config,
      environment: services.environment,
      gemini: services.gemini,
      repository: services.repository,
      tasks: services.tasks,
      harborCompat: services.harborCompat,
      collectionValidator: services.collectionValidator,
      projectRoot: projectDir,
    });
    const exporter = new SubmissionExporter({
      storage: services.storage,
      config: services.config,
      activity: services.activity,
      repository: services.repository,
      tasks: services.tasks,
      collectionValidator: services.collectionValidator,
      projectRoot: projectDir,
    });

    const readiness = await readinessSvc.evaluateAndPersist();
    expect(readiness.sourceBuildReady).toBe(true);
    expect(readiness.secretScanPassed).toBe(true);
    expect(readiness.submissionReady).toBe(false);
    expect(readiness.classifications).toContain('RELEASE_SOURCE_READY');
    expect(readiness.classifications).not.toContain('SUBMISSION_READY');

    const exported = await exporter.exportSubmission({ outDir: 'submission', requireComplete: false });
    expect(exported.manifest.exportStatus).toBe('INCOMPLETE_COLLECTION_SOURCE_BUNDLE');
    expect(fs.existsSync(path.join(exported.outputDir, 'SUBMISSION_MANIFEST.json'))).toBe(true);
    expect(fs.existsSync(path.join(exported.outputDir, 'reports/validation-matrix.csv'))).toBe(true);
    const checksumLines = (
      await fsp.readFile(path.join(exported.outputDir, 'checksums.sha256'), 'utf8')
    )
      .trim()
      .split('\n');
    expect(checksumLines.length).toBeGreaterThanOrEqual(4);
    for (const line of checksumLines) {
      const [digest, relFile] = line.split('  ');
      const actualBuf = await fsp.readFile(path.join(exported.outputDir, relFile));
      expect(sha256Hex(actualBuf)).toBe(digest);
    }

    await expect(exporter.exportSubmission({ outDir: 'submission', requireComplete: true })).rejects.toThrow(
      /Submission export blocked/,
    );
  });

  it('serves Phase 4 readiness, submission check, and workspace snapshot/restore HTTP endpoints', async () => {
    const root = await makeTempDir('bf-http-p4-');
    const services = createBenchforgeServices({ workspaceRoot: root });
    await services.storage.ensureWorkspaceDirs();
    await services.config.updateGenerationConfig({ randomSeed: 321 });

    const { app } = createApp(services);
    const server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address();
    if (!addr || typeof addr === 'string') {
      throw new Error('Unexpected address');
    }
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const healthRes = await fetch(`${baseUrl}/api/health`);
      expect(healthRes.status).toBe(200);
      const healthJson = (await healthRes.json()) as { ok: boolean; data: { phase: string } };
      expect(healthJson.ok).toBe(true);
      expect(healthJson.data.phase).toBe('PHASE_4');

      const readinessRes = await fetch(`${baseUrl}/api/release/readiness`);
      expect(readinessRes.status).toBe(200);
      const readinessJson = (await readinessRes.json()) as {
        ok: boolean;
        data: { classifications: string[]; submissionReady: boolean };
      };
      expect(readinessJson.ok).toBe(true);
      expect(readinessJson.data.classifications).toContain('SOURCE_IMPLEMENTATION_COMPLETE');
      expect(readinessJson.data.submissionReady).toBe(false);

      const subCheckRes = await fetch(`${baseUrl}/api/submission/check`, { method: 'POST' });
      expect(subCheckRes.status).toBe(200);
      const subCheckJson = (await subCheckRes.json()) as { ok: boolean; data: { submissionReady: boolean } };
      expect(subCheckJson.ok).toBe(true);
      expect(subCheckJson.data.submissionReady).toBe(false);

      const snapRes = await fetch(`${baseUrl}/api/workspace/snapshot`);
      expect(snapRes.status).toBe(200);
      expect(snapRes.headers.get('content-type')).toContain('application/zip');
      const snapBytes = Buffer.from(await snapRes.arrayBuffer());
      expect(snapBytes.length).toBeGreaterThan(20);

      const restoreRes = await fetch(`${baseUrl}/api/workspace/restore?force=true`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/zip' },
        body: snapBytes,
      });
      expect(restoreRes.status).toBe(200);
      const restoreJson = (await restoreRes.json()) as { ok: boolean; data: { restoredFiles: number } };
      expect(restoreJson.ok).toBe(true);
      expect(restoreJson.data.restoredFiles).toBeGreaterThan(0);

      // FullPipelineRunner enforces hosted preview guard truthfully
      process.env.APP_URL = 'https://ais-dev-preview.run.app';
      const hostedServices = createBenchforgeServices({ workspaceRoot: root });
      await expect(hostedServices.fullPipeline.run({ targetCount: 5 })).rejects.toThrow(
        /hosted preview runtime policy/i,
      );
    } finally {
      server.close();
    }
  });
});
