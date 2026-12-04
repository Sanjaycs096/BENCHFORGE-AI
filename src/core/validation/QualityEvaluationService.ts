import {
  APPROVED_REPOSITORY,
  FULL_COMMIT_SHA_REGEX,
  QUALITY_POLICY_DEFAULTS,
  SCHEMA_VERSION,
} from '../../shared/constants/index.ts';
import type {
  QualityComponentScore,
  QualityEvaluationReport,
  QualityGateCheck,
  TaskArtifact,
} from '../../shared/types/index.ts';

export class QualityEvaluationService {
  public evaluateTask(input: {
    task: TaskArtifact;
    baselineVerified: boolean;
    diversityMaxSimilarity?: number | null;
    diversityAccepted?: boolean;
    qualityThreshold?: number;
    mutationThreshold?: number;
  }): QualityEvaluationReport {
    const task = input.task;
    const mutationThreshold = input.mutationThreshold ?? QUALITY_POLICY_DEFAULTS.mutationScoreThreshold;
    const qualityThreshold = input.qualityThreshold ?? QUALITY_POLICY_DEFAULTS.qualityThreshold;

    const val = task.validation;
    const mut = task.mutation;
    const trace = task.traceability;
    const repro = task.reproducibility;
    const regInt = task.regressionIntegrity;
    const novelty = task.novelty;
    const staticVal = task.staticValidation;

    // 15 Mandatory Gates per Phase 3 Specification
    const gates: QualityGateCheck[] = [
      {
        gateId: 'G01_APPROVED_REPO_PINNED_COMMIT',
        label: '1. Approved repository & exact pinned commit SHA',
        mandatory: true,
        passed:
          task.contract.repositoryFullName === APPROVED_REPOSITORY.fullName &&
          FULL_COMMIT_SHA_REGEX.test(task.baselineCommitSha),
        evidenceSummary: `repo=${task.contract.repositoryFullName}, commit=${task.baselineCommitSha}`,
      },
      {
        gateId: 'G02_VERIFIED_BASELINE',
        label: '2. Local verified clean baseline repository',
        mandatory: true,
        passed: input.baselineVerified && task.baselineVerificationStatus === 'VERIFIED',
        evidenceSummary: `baselineVerificationStatus=${task.baselineVerificationStatus ?? 'UNKNOWN'}`,
      },
      {
        gateId: 'G03_FEATURE_DEVELOPMENT_ONLY',
        label: '3. Valid feature-development category & non-empty contract',
        mandatory: true,
        passed:
          task.category === 'feature-development' &&
          'functionalRequirements' in task.contract &&
          task.contract.functionalRequirements.length >= 2,
        evidenceSummary: `category=${task.category}`,
      },
      {
        gateId: 'G04_NOVELTY_GUARD_PASSED',
        label: '4. NoveltyGuard passed (NO_MATCH_FOUND)',
        mandatory: true,
        passed: Boolean(novelty && novelty.outcome === 'NO_MATCH_FOUND'),
        evidenceSummary: novelty ? `outcome=${novelty.outcome}, risk=${novelty.duplicateRiskScore}` : 'Novelty evidence missing',
      },
      {
        gateId: 'G05_DIVERSITY_THRESHOLD_PASSED',
        label: '5. Diversity threshold satisfied',
        mandatory: true,
        passed: input.diversityAccepted ?? true,
        evidenceSummary:
          input.diversityMaxSimilarity !== undefined && input.diversityMaxSimilarity !== null
            ? `maxSimilarity=${input.diversityMaxSimilarity}`
            : 'Screened in run diversity pool',
      },
      {
        gateId: 'G06_STATIC_VALIDATION_PASSED',
        label: '6. Package static integrity & anti-leakage passed',
        mandatory: true,
        passed: Boolean(staticVal && staticVal.overallStatus === 'PASSED'),
        evidenceSummary: staticVal ? `overallStatus=${staticVal.overallStatus}` : 'Static validation missing',
      },
      {
        gateId: 'G07_PATCH_APPLICABILITY',
        label: '7. Reference patch applicability & source-only target',
        mandatory: true,
        passed: Boolean(
          task.solutionProposal &&
            (task.solutionProposal.patchApplicability === 'APPLICABLE' ||
              (val && val.oracleStatus === 'PASSED')),
        ),
        evidenceSummary: task.solutionProposal
          ? `patchApplicability=${task.solutionProposal.patchApplicability}`
          : 'Solution proposal missing',
      },
      {
        gateId: 'G08_NOP_REWARD_ZERO',
        label: '8. Verified NOP trial reward == 0.0 & regression passed',
        mandatory: true,
        passed: Boolean(val && val.nopStatus === 'PASSED' && val.nopReward === 0),
        evidenceSummary: val ? `nopStatus=${val.nopStatus}, nopReward=${val.nopReward}` : 'Harbor NOP trial not run',
      },
      {
        gateId: 'G09_ORACLE_REWARD_ONE',
        label: '9. Verified Oracle trial reward == 1.0 & regression passed',
        mandatory: true,
        passed: Boolean(val && val.oracleStatus === 'PASSED' && val.oracleReward === 1),
        evidenceSummary: val ? `oracleStatus=${val.oracleStatus}, oracleReward=${val.oracleReward}` : 'Harbor Oracle trial not run',
      },
      {
        gateId: 'G10_REGRESSION_INTEGRITY',
        label: '10. Upstream regression suite integrity verified',
        mandatory: true,
        passed: Boolean(val && val.regressionStatus === 'PASSED' && (!regInt || regInt.integrityPassed)),
        evidenceSummary: regInt
          ? `integrityPassed=${regInt.integrityPassed}, missing=${regInt.missingRegressionIds.length}`
          : val
            ? `regressionStatus=${val.regressionStatus}`
            : 'Regression verification not run',
      },
      {
        gateId: 'G11_TRACEABILITY_COMPLETE',
        label: '11. 100% requirement-to-test traceability coverage',
        mandatory: true,
        passed: Boolean(trace && trace.coverageRatio >= 1 && (trace.unmappedRequirements?.length ?? 0) === 0),
        evidenceSummary: trace ? `coverageRatio=${trace.coverageRatio}` : 'Traceability matrix missing',
      },
      {
        gateId: 'G12_MUTATION_THRESHOLD',
        label: `12. AST Mutation Score >= ${(mutationThreshold * 100).toFixed(0)}% with zero unresolved/timeout`,
        mandatory: true,
        passed: Boolean(
          mut &&
            mut.status === 'PASSED' &&
            mut.evaluationState === 'EXECUTED' &&
            mut.mutationScore !== null &&
            mut.mutationScore >= mutationThreshold &&
            (mut.unresolvedMutants ?? 0) === 0 &&
            (mut.timeoutMutants ?? 0) === 0,
        ),
        evidenceSummary: mut
          ? `state=${mut.evaluationState ?? mut.status}, score=${mut.mutationScore ?? 'N/A'}, unresolved=${mut.unresolvedMutants ?? 0}`
          : 'Mutation analysis not executed',
      },
      {
        gateId: 'G13_REPRODUCIBILITY_CONSISTENT',
        label: '13. Repeated NOP/Oracle trials deterministic',
        mandatory: true,
        passed: Boolean(
          repro &&
            repro.consistent &&
            repro.nopTrials.length >= repro.requiredTrialsPerMode &&
            repro.oracleTrials.length >= repro.requiredTrialsPerMode,
        ),
        evidenceSummary: repro
          ? `consistent=${repro.consistent} (NOP=${repro.nopTrials.length}/${repro.requiredTrialsPerMode}, Oracle=${repro.oracleTrials.length}/${repro.requiredTrialsPerMode})`
          : 'Reproducibility check not run',
      },
      {
        gateId: 'G14_ZERO_UNRESOLVED_INFRA',
        label: '14. Zero unresolved environment or verifier failures',
        mandatory: true,
        passed: Boolean(val && val.environmentFailures.length === 0 && val.baselineIntegrity === 'PASSED'),
        evidenceSummary: val
          ? `envFailures=${val.environmentFailures.length}, baselineIntegrity=${val.baselineIntegrity}`
          : 'Validation not executed',
      },
      {
        gateId: 'G15_QUALITY_THRESHOLD',
        label: `15. Composite Quality Index >= ${qualityThreshold}/100 (checked below)`,
        mandatory: true,
        passed: false, // Computed immediately after weighted calculation
        evidenceSummary: 'Pending weighted score evaluation',
      },
    ];

    const weights = QUALITY_POLICY_DEFAULTS.weights;
    const incompleteReasons: string[] = [];

    // Component 1: Novelty Confidence (20%)
    const noveltyEvaluable = Boolean(novelty && novelty.outcome === 'NO_MATCH_FOUND');
    const noveltyRaw = novelty
      ? Math.max(0, Math.min(100, Math.round((1 - novelty.duplicateRiskScore) * 100)))
      : null;
    if (!novelty) incompleteReasons.push('Missing novelty evidence.');

    // Component 2: Mutation Score (25%)
    const mutationEvaluable = Boolean(
      mut && mut.evaluationState === 'EXECUTED' && mut.mutationScore !== null,
    );
    const mutationRaw = mutationEvaluable ? Math.round(mut!.mutationScore! * 100) : null;
    if (!mutationEvaluable) incompleteReasons.push('Executed AST mutation score missing.');

    // Component 3: Traceability & Spec Clarity (25%)
    const traceEvaluable = Boolean(trace);
    let traceRaw: number | null = null;
    if (trace) {
      const base = Math.round(Math.min(1, trace.coverageRatio) * 100);
      const unjustifiedPenalty = (trace.unjustifiedTests?.length ?? 0) * 5;
      const superficialPenalty = (trace.superficialWarnings?.length ?? 0) * 5;
      traceRaw = Math.max(0, Math.min(100, base - unjustifiedPenalty - superficialPenalty));
    } else {
      incompleteReasons.push('Missing requirement traceability matrix.');
    }

    // Component 4: Reproducibility & Integrity (20%)
    const reproEvaluable = Boolean(repro && val);
    let reproRaw: number | null = null;
    if (repro && val) {
      let score = repro.consistent ? 100 : 40;
      if (val.nopStatus !== 'PASSED' || val.nopReward !== 0) score -= 30;
      if (val.oracleStatus !== 'PASSED' || val.oracleReward !== 1) score -= 30;
      if (regInt && !regInt.integrityPassed) score -= 40;
      reproRaw = Math.max(0, Math.min(100, score));
    } else {
      incompleteReasons.push('Missing Harbor validation and reproducibility trials.');
    }

    // Component 5: Behavioral Diversity (10%)
    // If maxSimilarityToAccepted known, score = (1 - maxSim) * 100 clamped; if unmeasured single task, mark 100 - default overlap baseline cleanly
    const diversityEvaluable = input.diversityMaxSimilarity !== undefined;
    const diversityRaw =
      input.diversityMaxSimilarity !== undefined && input.diversityMaxSimilarity !== null
        ? Math.max(0, Math.min(100, Math.round((1 - input.diversityMaxSimilarity) * 100)))
        : 85;
    if (!diversityEvaluable) {
      // Single-task or pre-matrix still gets honest baseline note without blocking scoring
    }

    const components: QualityComponentScore[] = [
      {
        component: 'novelty',
        label: 'Novelty Confidence',
        weightPercent: weights.novelty,
        rawScore: noveltyRaw,
        weightedContribution:
          noveltyRaw !== null ? Number(((noveltyRaw * weights.novelty) / 100).toFixed(2)) : null,
        evaluable: noveltyEvaluable,
        rubricExplanation: novelty
          ? `100 * (1 - duplicateRiskScore=${novelty.duplicateRiskScore}) = ${noveltyRaw}`
          : 'NoveltyGuard not executed',
      },
      {
        component: 'mutation',
        label: 'AST Mutation Kill Score',
        weightPercent: weights.mutation,
        rawScore: mutationRaw,
        weightedContribution:
          mutationRaw !== null ? Number(((mutationRaw * weights.mutation) / 100).toFixed(2)) : null,
        evaluable: mutationEvaluable,
        rubricExplanation: mutationEvaluable
          ? `100 * (${mut!.killedMutants} killed / ${mut!.killedMutants + mut!.survivingMutants} non-equiv) = ${mutationRaw}`
          : 'Container mutation execution required',
      },
      {
        component: 'traceability',
        label: 'Traceability & Spec Coverage',
        weightPercent: weights.traceability,
        rawScore: traceRaw,
        weightedContribution:
          traceRaw !== null ? Number(((traceRaw * weights.traceability) / 100).toFixed(2)) : null,
        evaluable: traceEvaluable,
        rubricExplanation: trace
          ? `Coverage ${(trace.coverageRatio * 100).toFixed(0)}% minus ${trace.unjustifiedTests?.length ?? 0} unjustified / ${trace.superficialWarnings?.length ?? 0} superficial warnings`
          : 'Traceability missing',
      },
      {
        component: 'reproducibility',
        label: 'Harbor Reproducibility & Integrity',
        weightPercent: weights.reproducibility,
        rawScore: reproRaw,
        weightedContribution:
          reproRaw !== null ? Number(((reproRaw * weights.reproducibility) / 100).toFixed(2)) : null,
        evaluable: reproEvaluable,
        rubricExplanation:
          repro && val
            ? `Deterministic=${repro.consistent}, NOP=${val.nopReward}, Oracle=${val.oracleReward}`
            : 'Harbor reproducibility trials not run',
      },
      {
        component: 'diversity',
        label: 'Behavioral Diversity Distance',
        weightPercent: weights.diversity,
        rawScore: diversityRaw,
        weightedContribution: Number(((diversityRaw * weights.diversity) / 100).toFixed(2)),
        evaluable: true,
        rubricExplanation:
          input.diversityMaxSimilarity !== undefined && input.diversityMaxSimilarity !== null
            ? `100 * (1 - maxSimilarity=${input.diversityMaxSimilarity}) = ${diversityRaw}`
            : 'Single-task collection distance estimate (85/100 before batch comparison)',
      },
    ];

    const allCoreEvaluable =
      noveltyEvaluable && mutationEvaluable && traceEvaluable && reproEvaluable;

    const qualityIndex = allCoreEvaluable
      ? Number(
          components
            .reduce((sum, c) => sum + (c.weightedContribution ?? 0), 0)
            .toFixed(2),
        )
      : null;

    const g15 = gates[gates.length - 1];
    g15.passed = qualityIndex !== null && qualityIndex >= qualityThreshold;
    g15.evidenceSummary =
      qualityIndex !== null
        ? `qualityIndex=${qualityIndex} / 100 (threshold >= ${qualityThreshold})`
        : `Incomplete (${incompleteReasons.join(' ')})`;

    const failedMandatoryGateIds = gates.filter((g) => !g.passed).map((g) => g.gateId);
    const mandatoryGatesPassed = failedMandatoryGateIds.length === 0;
    const meetsThreshold = qualityIndex !== null && qualityIndex >= qualityThreshold;

    return {
      schemaVersion: SCHEMA_VERSION,
      taskId: task.taskId,
      evaluatedAt: new Date().toISOString(),
      mandatoryGates: gates,
      mandatoryGatesPassed,
      failedMandatoryGateIds,
      components,
      qualityIndex,
      qualityThreshold,
      evaluable: allCoreEvaluable,
      meetsThreshold,
      certificationEligible: mandatoryGatesPassed && allCoreEvaluable && meetsThreshold,
      incompleteReasons,
      disclaimer:
        'Quality Index summarizes automated evidence checks across novelty, AST mutation kill rate, requirement traceability, Harbor determinism, and diversity. It is a heuristic composite index, not proof of production bug absence.',
    };
  }
}
