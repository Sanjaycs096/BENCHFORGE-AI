import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { SCHEMA_VERSION } from '../../shared/constants/index.ts';
import type {
  HarborTrialRecord,
  RegressionIntegrityReport,
  TaskArtifact,
} from '../../shared/types/index.ts';
import { RepositoryManager } from '../repository/RepositoryManager.ts';
import { AtomicStorage, resolveSafePath, sha256Hex } from '../storage/AtomicStorage.ts';

export class RegressionIntegrityService {
  private readonly storage: AtomicStorage;
  private readonly repoManager: RepositoryManager;

  constructor(storage: AtomicStorage, repoManager: RepositoryManager) {
    this.storage = storage;
    this.repoManager = repoManager;
  }

  private async readTaskPackageFileHashes(taskId: string): Promise<{
    testFeatureHash: string;
    passToPassHash: string;
    failToPassHash: string;
    testScriptHash: string;
    patchContent: string;
    featureTestContent: string;
    expectedRegressionIds: string[];
  }> {
    const taskDir = resolveSafePath(this.storage.paths.tasks, taskId);
    const readOrEmpty = async (rel: string): Promise<string> => {
      const target = resolveSafePath(taskDir, rel);
      if (!fs.existsSync(target)) return '';
      return fsp.readFile(target, 'utf8');
    };

    const [featureTestContent, passToPassRaw, failToPassRaw, testScriptContent, patchContent] =
      await Promise.all([
        readOrEmpty('tests/test_feature.py'),
        readOrEmpty('tests/pass_to_pass.json'),
        readOrEmpty('tests/fail_to_pass.json'),
        readOrEmpty('tests/test.sh'),
        readOrEmpty('solution/reference.patch'),
      ]);

    let expectedRegressionIds: string[] = [];
    try {
      const parsed = JSON.parse(passToPassRaw);
      if (Array.isArray(parsed)) {
        expectedRegressionIds = parsed.map(String);
      }
    } catch {
      expectedRegressionIds = [];
    }

    return {
      testFeatureHash: sha256Hex(featureTestContent),
      passToPassHash: sha256Hex(passToPassRaw),
      failToPassHash: sha256Hex(failToPassRaw),
      testScriptHash: sha256Hex(testScriptContent),
      patchContent,
      featureTestContent,
      expectedRegressionIds,
    };
  }

  public async snapshotBefore(task: TaskArtifact): Promise<{
    upstreamRegressionHashes: Record<string, string>;
    featureTestHash: string;
    passToPassHash: string;
    failToPassHash: string;
    testScriptHash: string;
    contractSha256: string;
  }> {
    const cloneHashes = await this.repoManager.computeSourceAndRegressionHashes();
    const pkg = await this.readTaskPackageFileHashes(task.taskId);
    return {
      upstreamRegressionHashes: cloneHashes.regressionFileHashes,
      featureTestHash: pkg.testFeatureHash,
      passToPassHash: pkg.passToPassHash,
      failToPassHash: pkg.failToPassHash,
      testScriptHash: pkg.testScriptHash,
      contractSha256:
        ('contractSha256' in task.contract ? task.contract.contractSha256 : undefined) ??
        sha256Hex(JSON.stringify(task.contract)),
    };
  }

  public async verifyAfter(input: {
    task: TaskArtifact;
    beforeSnapshot: {
      upstreamRegressionHashes: Record<string, string>;
      featureTestHash: string;
      passToPassHash: string;
      failToPassHash: string;
      testScriptHash: string;
      contractSha256: string;
    };
    trials: HarborTrialRecord[];
  }): Promise<RegressionIntegrityReport> {
    const cloneHashesAfter = await this.repoManager.computeSourceAndRegressionHashes();
    const pkgAfter = await this.readTaskPackageFileHashes(input.task.taskId);
    const contractShaAfter =
      ('contractSha256' in input.task.contract ? input.task.contract.contractSha256 : undefined) ??
      sha256Hex(JSON.stringify(input.task.contract));

    const tamperingFindings: string[] = [];
    const isolationLimitations: string[] = [];

    if (pkgAfter.testFeatureHash !== input.beforeSnapshot.featureTestHash) {
      tamperingFindings.push('tests/test_feature.py SHA-256 changed during validation execution.');
    }
    if (pkgAfter.passToPassHash !== input.beforeSnapshot.passToPassHash) {
      tamperingFindings.push('tests/pass_to_pass.json SHA-256 changed during validation execution.');
    }
    if (pkgAfter.failToPassHash !== input.beforeSnapshot.failToPassHash) {
      tamperingFindings.push('tests/fail_to_pass.json SHA-256 changed during validation execution.');
    }
    if (pkgAfter.testScriptHash !== input.beforeSnapshot.testScriptHash) {
      tamperingFindings.push('tests/test.sh SHA-256 changed during validation execution.');
    }
    if (contractShaAfter !== input.beforeSnapshot.contractSha256) {
      tamperingFindings.push('Frozen feature contract SHA-256 changed during validation.');
    }

    for (const [filePath, beforeHash] of Object.entries(input.beforeSnapshot.upstreamRegressionHashes)) {
      const afterHash = cloneHashesAfter.regressionFileHashes[filePath];
      if (!afterHash) {
        tamperingFindings.push(`Upstream regression test file missing after validation: ${filePath}`);
      } else if (afterHash !== beforeHash) {
        tamperingFindings.push(`Upstream regression test file modified: ${filePath}`);
      }
    }

    if (/^(\+\+\+|---|diff --git)\s+[ab]\/tests\//m.test(pkgAfter.patchContent)) {
      tamperingFindings.push('reference.patch attempts to modify tests/ directory.');
    }
    if (/@pytest\.mark\.(skip|skipif|xfail)\b/.test(pkgAfter.patchContent)) {
      tamperingFindings.push('reference.patch injects pytest skip/xfail marker.');
    }
    if (/@pytest\.mark\.(skip|xfail)\b|pytest\.skip\(|pytest\.xfail\(/i.test(pkgAfter.featureTestContent)) {
      tamperingFindings.push('test_feature.py uses unconditional pytest.skip or pytest.xfail.');
    }

    // Verify executed regression IDs across trials against pass_to_pass.json
    const executedIdSet = new Set<string>();
    const unexpectedSkipOrXfailAdded = false;
    let sawSkipRegression = false;

    for (const trial of input.trials) {
      if (trial.regressionReport) {
        for (const c of trial.regressionReport.cases) {
          executedIdSet.add(c.name.split('[')[0]);
          if (c.nodeId) executedIdSet.add(c.nodeId);
        }
        if (
          trial.regressionReport.skippedCount > 0 &&
          trial.regressionReport.skippedCount === trial.regressionReport.totalCollected
        ) {
          sawSkipRegression = true;
        }
      }
    }

    const executedRegressionIds = Array.from(executedIdSet);
    const missingRegressionIds =
      input.trials.length > 0 && input.trials.some((t) => Boolean(t.regressionReport))
        ? pkgAfter.expectedRegressionIds.filter((eid) => {
            const short = (eid.split('::').pop() ?? eid).split('[')[0];
            return !executedRegressionIds.some((execId) => execId === short || execId.endsWith(`::${short}`) || execId.includes(`${short}[`));
          })
        : [...pkgAfter.expectedRegressionIds];

    if (input.trials.length > 0 && missingRegressionIds.length > 0) {
      tamperingFindings.push(
        `Missing expected regression tests during trial execution: ${missingRegressionIds.slice(0, 8).join(', ')}`,
      );
    }
    if (sawSkipRegression) {
      tamperingFindings.push('Regression suite skipped all collected test cases.');
    }

    if (Object.keys(input.beforeSnapshot.upstreamRegressionHashes).length === 0) {
      isolationLimitations.push(
        'Local git clone of upstream tests/ was not present on host during check; upstream test hashing fell back to container-isolated test.sh + pass_to_pass verification.',
      );
    }

    const report: RegressionIntegrityReport = {
      schemaVersion: SCHEMA_VERSION,
      taskId: input.task.taskId,
      checkedAt: new Date().toISOString(),
      integrityPassed: tamperingFindings.length === 0,
      upstreamRegressionHashesBefore: input.beforeSnapshot.upstreamRegressionHashes,
      upstreamRegressionHashesAfter: cloneHashesAfter.regressionFileHashes,
      featureTestHashBefore: input.beforeSnapshot.featureTestHash,
      featureTestHashAfter: pkgAfter.testFeatureHash,
      passToPassHashBefore: input.beforeSnapshot.passToPassHash,
      passToPassHashAfter: pkgAfter.passToPassHash,
      failToPassHashBefore: input.beforeSnapshot.failToPassHash,
      failToPassHashAfter: pkgAfter.failToPassHash,
      testScriptHashBefore: input.beforeSnapshot.testScriptHash,
      testScriptHashAfter: pkgAfter.testScriptHash,
      contractSha256Before: input.beforeSnapshot.contractSha256,
      contractSha256After: contractShaAfter,
      expectedRegressionIds: pkgAfter.expectedRegressionIds,
      executedRegressionIds,
      missingRegressionIds,
      unexpectedSkipOrXfailAdded: unexpectedSkipOrXfailAdded || sawSkipRegression,
      tamperingFindings,
      isolationLimitations,
    };

    await this.storage.writeJsonAtomic(
      `evidence/validations/${input.task.taskId}-regression-integrity.json`,
      report,
    );
    return report;
  }
}
