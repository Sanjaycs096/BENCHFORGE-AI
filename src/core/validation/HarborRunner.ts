import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { HARBOR_PINNED_VERSION, SCHEMA_VERSION } from '../../shared/constants/index.ts';
import { assertValidContract } from '../../shared/schemas/index.ts';
import type {
  FailureClassification,
  HarborCompatibilityReport,
  HarborTrialRecord,
  PytestExecutionReport,
  TaskArtifact,
} from '../../shared/types/index.ts';
import { detectHostedPreviewPolicy } from '../environment/EnvironmentDetector.ts';
import { ActivityLogger } from '../logging/ActivityLogger.ts';
import { AtomicStorage, resolveSafePath, sha256Hex } from '../storage/AtomicStorage.ts';
import { DeterministicRewardEngine } from './DeterministicRewardEngine.ts';

async function findFileRecursive(rootDir: string, filename: string, maxDepth = 5): Promise<string | null> {
  if (!fs.existsSync(rootDir) || maxDepth < 0) return null;
  const entries = await fsp.readdir(rootDir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(rootDir, entry.name);
    if (entry.isFile() && entry.name === filename) {
      return full;
    }
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      const hit = await findFileRecursive(path.join(rootDir, entry.name), filename, maxDepth - 1);
      if (hit) return hit;
    }
  }
  return null;
}

export class HarborRunner {
  private readonly storage: AtomicStorage;
  private readonly activity: ActivityLogger;
  private readonly rewardEngine: DeterministicRewardEngine;

  constructor(storage: AtomicStorage, activity: ActivityLogger, rewardEngine: DeterministicRewardEngine) {
    this.storage = storage;
    this.activity = activity;
    this.rewardEngine = rewardEngine;
  }

  public async runTrial(input: {
    validationRunId: string;
    task: TaskArtifact;
    agentType: 'nop' | 'oracle';
    trialIndex: number;
    compatibility: HarborCompatibilityReport;
    timeoutMs: number;
    signal?: AbortSignal;
  }): Promise<HarborTrialRecord> {
    const policy = detectHostedPreviewPolicy();
    const trialId = `trial-${input.task.taskId}-${input.agentType}-${input.trialIndex}-${crypto.randomBytes(2).toString('hex')}`;
    const startedAt = new Date().toISOString();
    const startMs = Date.now();

    const taskDir = resolveSafePath(this.storage.paths.tasks, input.task.taskId);
    const outRel = `evidence/validations/${input.validationRunId}/${input.task.taskId}/${input.agentType}-${input.trialIndex}`;
    const outAbs = this.storage.resolveInWorkspace(outRel);
    await fsp.mkdir(outAbs, { recursive: true });

    const args = ['run', '-p', taskDir, '-a', input.agentType, '-k', '1', '-o', outAbs];
    if (input.compatibility.supportedFlags.noDeleteFlag) {
      args.push(input.compatibility.supportedFlags.noDeleteFlag);
    }
    if (input.compatibility.supportedFlags.yesFlag) {
      args.push(input.compatibility.supportedFlags.yesFlag);
    }
    const commandStr = `harbor ${args.join(' ')}`;

    const packageSha256 =
      input.task.artifactManifest?.packageSha256 ?? sha256Hex(JSON.stringify(input.task.files));

    if (!policy.localExecutionAllowed || !input.compatibility.overallCompatible) {
      const reason = !policy.localExecutionAllowed
        ? policy.reason
        : `Harbor ${HARBOR_PINNED_VERSION} compatibility blocked: ${input.compatibility.blockers.join(' ')}`;

      const blockedRecord: HarborTrialRecord = {
        schemaVersion: SCHEMA_VERSION,
        trialId,
        validationRunId: input.validationRunId,
        taskId: input.task.taskId,
        taskVersion:
          'contractSha256' in input.task.contract && input.task.contract.contractSha256
            ? input.task.contract.contractSha256.slice(0, 12)
            : '1.0.0',
        agentType: input.agentType,
        trialIndex: input.trialIndex,
        provenance: 'LOCAL_EXECUTION',
        command: commandStr,
        redactedArgs: args,
        harborVersion: input.compatibility.installedVersion ?? HARBOR_PINNED_VERSION,
        baselineCommitSha: input.task.baselineCommitSha,
        packageSha256,
        containerEnvironmentId: null,
        dependencyVersions: {},
        outputDir: `workspace/${outRel}`,
        trialResultPath: null,
        startedAt,
        finishedAt: new Date().toISOString(),
        durationMs: Date.now() - startMs,
        exitCode: null,
        timedOut: false,
        reward: null,
        rewardValid: false,
        rewardClassification: 'INFRA_ERROR',
        verifierLogPath: null,
        verifierLogExcerpt: null,
        featureReport: null,
        regressionReport: null,
        infraErrors: [reason],
        failureClassification: 'ENVIRONMENT_CONFIGURATION',
      };
      assertValidContract('HarborTrialRecord', blockedRecord);
      await this.storage.writeJsonAtomic(`${outRel}/trial-record.json`, blockedRecord);
      return blockedRecord;
    }

    let exitCode: number | null = 0;
    let timedOut = false;
    let stdoutText = '';
    let stderrText = '';
    let execErrMsg: string | null = null;

    await new Promise<void>((resolve) => {
      const child = execFile(
        'harbor',
        args,
        {
          cwd: this.storage.paths.root,
          timeout: input.timeoutMs,
          windowsHide: true,
          maxBuffer: 20 * 1024 * 1024,
          env: {
            PATH: process.env.PATH ?? '',
            HOME: process.env.HOME ?? '',
            LANG: process.env.LANG ?? 'C.UTF-8',
            DOCKER_HOST: process.env.DOCKER_HOST ?? '',
          },
        },
        (err, stdout, stderr) => {
          stdoutText = stdout ?? '';
          stderrText = stderr ?? '';
          if (err) {
            const errAny = err as { code?: number | string; killed?: boolean; signal?: string; message?: string };
            if (errAny.killed || errAny.signal === 'SIGTERM' || /timed out/i.test(errAny.message ?? '')) {
              timedOut = true;
            }
            exitCode = typeof errAny.code === 'number' ? errAny.code : 1;
            execErrMsg = errAny.message ?? 'Harbor process failed';
          }
          resolve();
        },
      );

      if (input.signal) {
        const onAbort = () => {
          child.kill('SIGTERM');
        };
        if (input.signal.aborted) {
          child.kill('SIGTERM');
        } else {
          input.signal.addEventListener('abort', onAbort, { once: true });
        }
      }
    });

    const combinedLog = [stdoutText, stderrText, execErrMsg ?? ''].filter(Boolean).join('\n').trim();
    await this.storage.writeTextAtomic(`${outRel}/harbor-runner.log`, combinedLog + '\n');

    // Locate verifier outputs produced inside outAbs
    const [rewardTxtFile, resultsJsonFile, featJunitFile, regJunitFile, trialResultFile] = await Promise.all([
      findFileRecursive(outAbs, 'reward.txt'),
      findFileRecursive(outAbs, 'results.json'),
      findFileRecursive(outAbs, 'feature_junit.xml'),
      findFileRecursive(outAbs, 'regression_junit.xml'),
      findFileRecursive(outAbs, 'result.json'),
    ]);

    let rewardTxtValue: number | null = null;
    if (rewardTxtFile && fs.existsSync(rewardTxtFile)) {
      const txt = (await fsp.readFile(rewardTxtFile, 'utf8')).trim();
      const parsed = Number(txt);
      if (Number.isFinite(parsed)) {
        rewardTxtValue = parsed;
      }
    }

    let verifierResultsObj: { feat_exit?: number; reg_exit?: number } | null = null;
    if (resultsJsonFile && fs.existsSync(resultsJsonFile)) {
      try {
        verifierResultsObj = JSON.parse(await fsp.readFile(resultsJsonFile, 'utf8'));
      } catch {
        verifierResultsObj = null;
      }
    }

    const expectedFeatureIds = input.task.testManifest?.failToPassIds ?? [];
    const expectedRegIds = input.task.testManifest?.passToPassIds ?? [];

    let featureReport: PytestExecutionReport | null = null;
    if (featJunitFile && fs.existsSync(featJunitFile)) {
      const xml = await fsp.readFile(featJunitFile, 'utf8');
      featureReport = this.rewardEngine.parseJunitXml({
        xmlContent: xml,
        suiteType: 'FEATURE',
        junitXmlPath: path.relative(this.storage.paths.root, featJunitFile),
        exitCode: verifierResultsObj?.feat_exit ?? (exitCode === 0 ? 0 : 1),
        expectedNodeIds: expectedFeatureIds,
      });
    }

    let regressionReport: PytestExecutionReport | null = null;
    if (regJunitFile && fs.existsSync(regJunitFile)) {
      const xml = await fsp.readFile(regJunitFile, 'utf8');
      regressionReport = this.rewardEngine.parseJunitXml({
        xmlContent: xml,
        suiteType: 'REGRESSION',
        junitXmlPath: path.relative(this.storage.paths.root, regJunitFile),
        exitCode: verifierResultsObj?.reg_exit ?? (exitCode === 0 ? 0 : 1),
        expectedNodeIds: expectedRegIds,
      });
    }

    const infraErrors: string[] = [];
    if (timedOut) infraErrors.push(`Harbor execution exceeded timeout (${input.timeoutMs}ms).`);
    if (execErrMsg && exitCode !== 0 && !featureReport && !regressionReport) {
      infraErrors.push(execErrMsg);
    }
    if (!featureReport) infraErrors.push('Verifier feature_junit.xml missing from Harbor output.');
    if (!regressionReport) infraErrors.push('Verifier regression_junit.xml missing from Harbor output.');

    let reward: number | null = rewardTxtValue;
    let rewardValid = false;
    let rewardClassification: HarborTrialRecord['rewardClassification'] = 'INFRA_ERROR';
    let failureClassification: FailureClassification = 'INFRA_ERROR';

    if (featureReport && regressionReport) {
      const evalRes = this.rewardEngine.evaluateTrialFromReports({
        expectedFeatureIds,
        featureReport,
        regressionReport,
        rewardTxtValue,
        infraFailureMessage: infraErrors.length > 0 ? infraErrors.join('; ') : null,
      });
      rewardValid = evalRes.rewardComputation.validExecution && evalRes.consistencyIssues.length === 0;
      reward = evalRes.rewardComputation.reward;
      rewardClassification = evalRes.rewardComputation.classification;
      if (evalRes.consistencyIssues.length > 0) {
        infraErrors.push(...evalRes.consistencyIssues);
      }

      if (!rewardValid || rewardClassification === 'INFRA_ERROR') {
        failureClassification = 'INFRA_ERROR';
      } else if (rewardClassification === 'REGRESSION_FAILURE') {
        failureClassification = 'REGRESSION_FAILURE';
      } else if (input.agentType === 'nop') {
        // For NOP: reward MUST be 0.0 and regression must pass!
        if (reward === 0 && regressionReport.failedCount === 0) {
          failureClassification = 'NONE';
        } else if (reward !== null && reward > 0) {
          failureClassification = 'INVALID_GENERATED_TEST';
        } else {
          failureClassification = 'INFRA_ERROR';
        }
      } else {
        // For Oracle: reward MUST be 1.0 and regression must pass!
        if (reward === 1 && regressionReport.failedCount === 0) {
          failureClassification = 'NONE';
        } else if (reward !== null && reward < 1) {
          failureClassification = 'INCORRECT_REFERENCE_IMPLEMENTATION';
        } else {
          failureClassification = 'INFRA_ERROR';
        }
      }
    }

    const record: HarborTrialRecord = {
      schemaVersion: SCHEMA_VERSION,
      trialId,
      validationRunId: input.validationRunId,
      taskId: input.task.taskId,
      taskVersion:
        'contractSha256' in input.task.contract && input.task.contract.contractSha256
          ? input.task.contract.contractSha256.slice(0, 12)
          : '1.0.0',
      agentType: input.agentType,
      trialIndex: input.trialIndex,
      provenance: 'LOCAL_EXECUTION',
      command: commandStr,
      redactedArgs: args,
      harborVersion: input.compatibility.installedVersion ?? HARBOR_PINNED_VERSION,
      baselineCommitSha: input.task.baselineCommitSha,
      packageSha256,
      containerEnvironmentId: null,
      dependencyVersions: {
        harbor: input.compatibility.installedVersion ?? HARBOR_PINNED_VERSION,
        python: '3.12',
        pytest: '8.3.5',
      },
      outputDir: `workspace/${outRel}`,
      trialResultPath: trialResultFile ? `workspace/${path.relative(this.storage.paths.root, trialResultFile)}` : null,
      startedAt,
      finishedAt: new Date().toISOString(),
      durationMs: Date.now() - startMs,
      exitCode,
      timedOut,
      reward,
      rewardValid,
      rewardClassification,
      verifierLogPath: `workspace/${outRel}/harbor-runner.log`,
      verifierLogExcerpt: combinedLog.slice(-2500),
      featureReport,
      regressionReport,
      infraErrors,
      failureClassification,
    };

    assertValidContract('HarborTrialRecord', record);
    await this.storage.writeJsonAtomic(`${outRel}/trial-record.json`, record);
    await this.activity.log({
      runId: input.validationRunId,
      operation: `harbor.trial.${input.agentType}`,
      component: 'VALIDATION',
      severity: failureClassification === 'NONE' ? 'INFO' : 'WARN',
      status: failureClassification === 'NONE' ? 'PASSED' : 'FAILED',
      durationMs: record.durationMs,
      message: `Harbor ${input.agentType}#${input.trialIndex} for ${input.task.taskId}: reward=${record.reward ?? 'null'}, classification=${record.rewardClassification}.`,
      errorMessage: infraErrors[0] ?? null,
    });
    return record;
  }
}
