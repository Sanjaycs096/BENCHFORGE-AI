import { SCHEMA_VERSION } from '../../shared/constants/index.ts';
import type {
  HarborTrialRecord,
  ReproducibilityReport,
} from '../../shared/types/index.ts';
import { AtomicStorage } from '../storage/AtomicStorage.ts';

export class ReproducibilityService {
  private readonly storage: AtomicStorage;

  constructor(storage: AtomicStorage) {
    this.storage = storage;
  }

  public async evaluate(input: {
    taskId: string;
    requiredTrialsPerMode: number;
    nopTrials: HarborTrialRecord[];
    oracleTrials: HarborTrialRecord[];
  }): Promise<ReproducibilityReport> {
    const inconsistencies: string[] = [];
    const flakyTests = new Set<string>();

    const toEntry = (t: HarborTrialRecord) => ({
      trialId: t.trialId,
      reward: t.reward,
      status: (t.rewardValid && !t.timedOut && t.failureClassification === 'NONE'
        ? 'PASSED'
        : t.infraErrors.length > 0 && t.reward === null
          ? 'BLOCKED'
          : 'FAILED') as 'PASSED' | 'FAILED' | 'BLOCKED',
      packageSha256: t.packageSha256,
      baselineCommitSha: t.baselineCommitSha,
      featureTestIds: (t.featureReport?.cases ?? []).map((c) => `${c.nodeId}:${c.outcome}`),
      passedRegressionCount: t.regressionReport?.passedCount ?? 0,
      durationMs: t.durationMs,
    });

    const nopEntries = input.nopTrials.map(toEntry);
    const oracleEntries = input.oracleTrials.map(toEntry);

    if (nopEntries.length < input.requiredTrialsPerMode) {
      inconsistencies.push(
        `Insufficient NOP trials (${nopEntries.length}/${input.requiredTrialsPerMode} required).`,
      );
    }
    if (oracleEntries.length < input.requiredTrialsPerMode) {
      inconsistencies.push(
        `Insufficient Oracle trials (${oracleEntries.length}/${input.requiredTrialsPerMode} required).`,
      );
    }

    const checkGroup = (label: string, group: HarborTrialRecord[], expectedReward: number) => {
      if (group.length === 0) return;
      const firstCommit = group[0].baselineCommitSha;
      const firstPkg = group[0].packageSha256;
      const firstRegCount = group[0].regressionReport?.passedCount ?? null;
      const caseOutcomes = new Map<string, Set<string>>();

      for (const trial of group) {
        if (!trial.rewardValid || trial.reward !== expectedReward) {
          inconsistencies.push(
            `${label} trial ${trial.trialId} produced reward=${trial.reward ?? 'null'} (expected ${expectedReward}).`,
          );
        }
        if (trial.baselineCommitSha !== firstCommit) {
          inconsistencies.push(`${label} trial ${trial.trialId} commit hash drifted.`);
        }
        if (trial.packageSha256 !== firstPkg) {
          inconsistencies.push(`${label} trial ${trial.trialId} package SHA-256 drifted.`);
        }
        if (
          firstRegCount !== null &&
          trial.regressionReport &&
          trial.regressionReport.passedCount !== firstRegCount
        ) {
          inconsistencies.push(
            `${label} regression count varied across runs (${firstRegCount} vs ${trial.regressionReport.passedCount}).`,
          );
        }
        for (const c of trial.featureReport?.cases ?? []) {
          const set = caseOutcomes.get(c.nodeId) ?? new Set<string>();
          set.add(c.outcome);
          caseOutcomes.set(c.nodeId, set);
        }
      }

      for (const [nodeId, outcomes] of caseOutcomes.entries()) {
        if (outcomes.size > 1) {
          flakyTests.add(nodeId);
          inconsistencies.push(`${label} flaky test outcome detected on ${nodeId}: ${Array.from(outcomes).join(', ')}.`);
        }
      }
    };

    checkGroup('NOP', input.nopTrials, 0);
    checkGroup('Oracle', input.oracleTrials, 1);

    const allTrials = [...input.nopTrials, ...input.oracleTrials];
    const depVersions = allTrials[0]?.dependencyVersions ?? {};
    const envIdentity = allTrials[0]
      ? `harbor-${allTrials[0].harborVersion}|python-${depVersions.python ?? '3.12'}|pytest-${depVersions.pytest ?? '8.3.5'}`
      : null;

    const report: ReproducibilityReport = {
      schemaVersion: SCHEMA_VERSION,
      taskId: input.taskId,
      checkedAt: new Date().toISOString(),
      requiredTrialsPerMode: input.requiredTrialsPerMode,
      nopTrials: nopEntries,
      oracleTrials: oracleEntries,
      consistent: inconsistencies.length === 0 && flakyTests.size === 0,
      flakyTestIds: Array.from(flakyTests),
      inconsistencies,
      environmentIdentity: envIdentity,
      dependencyVersions: depVersions,
    };

    await this.storage.writeJsonAtomic(`evidence/validations/${input.taskId}-reproducibility.json`, report);
    return report;
  }
}
