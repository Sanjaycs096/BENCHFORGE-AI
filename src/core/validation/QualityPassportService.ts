import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import {
  APPROVED_REPOSITORY,
  HARBOR_PINNED_VERSION,
  PROMPT_VERSIONS,
  QUALITY_POLICY_DEFAULTS,
  SCHEMA_VERSION,
} from '../../shared/constants/index.ts';
import {
  assertValidContract,
  deriveTaskCertificationState,
} from '../../shared/schemas/index.ts';
import type {
  AlternativeImplementationReport,
  QualityPassport,
  TaskArtifact,
} from '../../shared/types/index.ts';
import { AtomicStorage, resolveSafePath, sha256Hex } from '../storage/AtomicStorage.ts';

function canonicalJson(obj: unknown): string {
  if (obj === null || typeof obj !== 'object') {
    return JSON.stringify(obj);
  }
  if (Array.isArray(obj)) {
    return '[' + obj.map(canonicalJson).join(',') + ']';
  }
  const sorted = Object.keys(obj as Record<string, unknown>).sort();
  return (
    '{' +
    sorted
      .map((k) => `${JSON.stringify(k)}:${canonicalJson((obj as Record<string, unknown>)[k])}`)
      .join(',') +
    '}'
  );
}

export class QualityPassportService {
  private readonly storage: AtomicStorage;

  constructor(storage: AtomicStorage) {
    this.storage = storage;
  }

  private async computeLivePackageHashes(taskId: string): Promise<{
    fileHashes: Record<string, string>;
    packageSha256: string | null;
  }> {
    const taskDir = resolveSafePath(this.storage.paths.tasks, taskId);
    if (!fs.existsSync(taskDir)) {
      return { fileHashes: {}, packageSha256: null };
    }
    const relFiles = [
      'instruction.md',
      'task.toml',
      'environment/Dockerfile',
      'solution/solve.sh',
      'solution/reference.patch',
      'tests/test.sh',
      'tests/test_feature.py',
      'tests/fail_to_pass.json',
      'tests/pass_to_pass.json',
    ];
    const fileHashes: Record<string, string> = {};
    const orderedPairs: string[] = [];
    for (const rel of relFiles) {
      const abs = resolveSafePath(taskDir, rel);
      if (fs.existsSync(abs)) {
        const body = await fsp.readFile(abs, 'utf8');
        const h = sha256Hex(body);
        fileHashes[rel] = h;
        orderedPairs.push(`${rel}:${h}`);
      }
    }
    return {
      fileHashes,
      packageSha256: orderedPairs.length > 0 ? sha256Hex(orderedPairs.join('\n')) : null,
    };
  }

  public async generateAndPersist(input: {
    task: TaskArtifact;
    mutationThreshold?: number;
    qualityThreshold?: number;
    diversityScore?: number | null;
    alternativeImplementation?: AlternativeImplementationReport | null;
    generationModel?: string;
  }): Promise<QualityPassport> {
    const task = input.task;
    const mutationThreshold = input.mutationThreshold ?? QUALITY_POLICY_DEFAULTS.mutationScoreThreshold;
    const qualityThreshold = input.qualityThreshold ?? QUALITY_POLICY_DEFAULTS.qualityThreshold;

    const certState = deriveTaskCertificationState(task, mutationThreshold, qualityThreshold);
    const reportKind: QualityPassport['reportKind'] =
      certState === 'CERTIFIED' ? 'CERTIFICATION_PASSPORT' : 'ASSESSMENT_REPORT';

    const { fileHashes, packageSha256 } = await this.computeLivePackageHashes(task.taskId);
    const val = task.validation;
    const mut = task.mutation;
    const repro = task.reproducibility;
    const qEval = task.qualityEvaluation;

    const rejectionReasons: string[] = [];
    if (certState !== 'CERTIFIED') {
      if (!val) rejectionReasons.push('Harbor NOP/Oracle validation has not executed yet.');
      if (val?.nopStatus !== 'PASSED' || val?.nopReward !== 0) {
        rejectionReasons.push(`NOP gate not satisfied (status=${val?.nopStatus ?? 'NOT_RUN'}, reward=${val?.nopReward ?? 'null'}).`);
      }
      if (val?.oracleStatus !== 'PASSED' || val?.oracleReward !== 1) {
        rejectionReasons.push(`Oracle gate not satisfied (status=${val?.oracleStatus ?? 'NOT_RUN'}, reward=${val?.oracleReward ?? 'null'}).`);
      }
      if (!mut || mut.status !== 'PASSED' || mut.evaluationState !== 'EXECUTED') {
        rejectionReasons.push(`Mutation gate not passed (state=${mut?.evaluationState ?? mut?.status ?? 'NOT_RUN'}).`);
      }
      if (qEval && qEval.failedMandatoryGateIds.length > 0) {
        rejectionReasons.push(`Failed mandatory quality gate(s): ${qEval.failedMandatoryGateIds.join(', ')}.`);
      }
    }

    const contractSha =
      'contractSha256' in task.contract && task.contract.contractSha256
        ? task.contract.contractSha256
        : null;
    const passportStatus: NonNullable<QualityPassport['status']> =
      certState === 'CERTIFIED' ? 'CERTIFIED' : certState === 'REJECTED' ? 'REJECTED' : 'UNVERIFIED';

    const bodyForDigest = {
      schemaVersion: SCHEMA_VERSION,
      reportKind,
      status: passportStatus,
      taskId: task.taskId,
      taskVersion: contractSha ? contractSha.slice(0, 12) : '1.0.0',
      taskTitle: task.title,
      featureDomain: 'featureDomain' in task.contract ? task.contract.featureDomain : task.category,
      repositoryUrl: APPROVED_REPOSITORY.url,
      baselineCommitSha: task.baselineCommitSha,
      upstreamLicense: 'BSD-3-Clause',
      certificationState: certState,
      nopPassed: Boolean(val && val.nopStatus === 'PASSED' && val.nopReward === 0),
      oraclePassed: Boolean(val && val.oracleStatus === 'PASSED' && val.oracleReward === 1),
      regressionPassed: Boolean(val && val.regressionStatus === 'PASSED'),
      mutationScore: mut?.mutationScore ?? null,
      traceabilityRatio: task.traceability?.coverageRatio ?? null,
      qualityIndex: qEval?.qualityIndex ?? null,
      reproducible: Boolean(repro?.consistent),
      artifactSha256: packageSha256 ?? task.artifactManifest?.packageSha256 ?? null,
      packageArtifactHashes: fileHashes,
      baselineVerificationRef: 'workspace/evidence/baseline-manifest.json',
      generationRunId: task.runId ?? null,
      modelsAndPromptVersions: {
        generatorModel: input.generationModel ?? 'gemini-3.1-flash-lite',
        ...PROMPT_VERSIONS,
      },
      contractSha256: contractSha,
      noveltyEvidenceRef:
        task.runId && task.candidateId
          ? `workspace/runs/${task.runId}/candidates/${task.candidateId}/novelty-evidence.json`
          : null,
      diversityScore: input.diversityScore ?? null,
      harborVersion: val?.harborVersion ?? HARBOR_PINNED_VERSION,
      nopTrialIds: val?.nopTrialIds ?? [],
      oracleTrialIds: val?.oracleTrialIds ?? [],
      mutationSummary: mut
        ? {
            generated: mut.generatedMutants,
            killed: mut.killedMutants,
            survived: mut.survivingMutants,
            invalid: mut.invalidMutants,
            equivalent: mut.equivalentMutants,
            unresolved: mut.unresolvedMutants ?? 0,
            timeout: mut.timeoutMutants ?? 0,
          }
        : undefined,
      reproducibilitySummary: repro
        ? {
            nopTrialsCount: repro.nopTrials.length,
            oracleTrialsCount: repro.oracleTrials.length,
            consistent: repro.consistent,
          }
        : undefined,
      alternativeImplementationSummary:
        input.alternativeImplementation ?? task.alternativeImplementation ?? null,
      scoringPolicy: {
        threshold: qualityThreshold,
        weights: { ...QUALITY_POLICY_DEFAULTS.weights },
      },
      provenance: task.validationProvenance ?? val?.provenance ?? 'LOCAL_EXECUTION',
      rejectionReasons: Array.from(new Set(rejectionReasons)),
      limitations: [
        ...(task.baselineVerificationStatus !== 'VERIFIED'
          ? ['Baseline click repository was not locally verified with pytest on host.']
          : []),
        ...(task.validationProvenance === 'IMPORTED'
          ? ['Validation trials marked IMPORTED from external local Docker/Harbor execution bundle.']
          : []),
      ],
    };

    const canonicalDigestSha256 = sha256Hex(canonicalJson(bodyForDigest));
    const storedRel = `evidence/passports/${task.taskId}/quality_passport.json`;

    const passport: QualityPassport = {
      ...bodyForDigest,
      passportId: `pp-${task.taskId}-${crypto.randomBytes(3).toString('hex')}`,
      canonicalDigestSha256,
      issuedAt: certState === 'CERTIFIED' ? new Date().toISOString() : null,
      storedPath: `workspace/${storedRel}`,
    };

    assertValidContract('QualityPassport', passport);
    await this.storage.writeJsonAtomic(storedRel, passport);
    return passport;
  }

  public async getPassport(taskId: string): Promise<QualityPassport | null> {
    return this.storage.readJson<QualityPassport>(`evidence/passports/${taskId}/quality_passport.json`);
  }

  public async verifyPassport(taskId: string): Promise<{
    found: boolean;
    valid: boolean;
    stale: boolean;
    reasons: string[];
    passport: QualityPassport | null;
  }> {
    const passport = await this.getPassport(taskId);
    if (!passport) {
      return {
        found: false,
        valid: false,
        stale: false,
        reasons: ['Quality passport has not been generated for this task yet.'],
        passport: null,
      };
    }

    const reasons: string[] = [];
    const taskArtifact = await this.storage.readJson<TaskArtifact>(`tasks/${taskId}/task-artifact.json`);
    if (!taskArtifact) {
      reasons.push('Referenced task artifact is missing from workspace/tasks.');
      return { found: true, valid: false, stale: true, reasons, passport };
    }

    const live = await this.computeLivePackageHashes(taskId);
    if (passport.artifactSha256 && live.packageSha256 && passport.artifactSha256 !== live.packageSha256) {
      reasons.push(
        `Package files changed on disk after passport issuance (passport=${passport.artifactSha256.slice(0, 12)}, live=${live.packageSha256.slice(0, 12)}).`,
      );
    }
    const liveContractSha =
      'contractSha256' in taskArtifact.contract ? taskArtifact.contract.contractSha256 : null;
    if (passport.contractSha256 && liveContractSha && passport.contractSha256 !== liveContractSha) {
      reasons.push('Feature contract digest no longer matches passport.');
    }

    // Recompute canonical digest omitting volatile ID/issuedAt/storedPath fields
    const {
      passportId: _pid,
      canonicalDigestSha256: recordedDigest,
      issuedAt: _issued,
      storedPath: _spath,
      ...digestBody
    } = passport;
    const recomputedDigest = sha256Hex(canonicalJson(digestBody));
    if (recordedDigest && recordedDigest !== recomputedDigest) {
      reasons.push('Passport canonical SHA-256 integrity digest verification failed.');
    }

    const stale = reasons.length > 0;
    if (stale && passport.status !== 'STALE') {
      passport.status = 'STALE';
      await this.storage.writeJsonAtomic(`evidence/passports/${taskId}/quality_passport.json`, passport);
    }

    return {
      found: true,
      valid: !stale && passport.certificationState === 'CERTIFIED',
      stale,
      reasons,
      passport,
    };
  }
}
