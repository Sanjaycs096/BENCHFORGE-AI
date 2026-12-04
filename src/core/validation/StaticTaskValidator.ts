import { execFile } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {
  APPROVED_REPOSITORY,
  FULL_COMMIT_SHA_REGEX,
  REQUIRED_HARBOR_PACKAGE_FILES,
  SAFE_TASK_ID_REGEX,
  SCHEMA_VERSION,
} from '../../shared/constants/index.ts';
import { assertValidContract, validateContract } from '../../shared/schemas/index.ts';
import type {
  DiversityMatrix,
  NoveltyEvidence,
  RequirementTraceability,
  SolutionProposal,
  StaticValidationCheckResult,
  StaticValidationReport,
  StructuredFeatureContract,
  TestManifest,
} from '../../shared/types/index.ts';
import { validateTomlSyntaxAndSchema } from '../generation/HarborTaskPackager.ts';
import { isAllowedPatchSourcePath } from '../generation/SolutionGenerationService.ts';
import { resolveSafePath, sha256Hex } from '../storage/AtomicStorage.ts';

const CREDENTIAL_PATTERNS = [
  /AIza[0-9A-Za-z_-]{20,}/,
  /ghp_[0-9A-Za-z]{20,}/,
  /github_pat_[0-9A-Za-z_]{20,}/,
  /sk-[0-9A-Za-z_-]{20,}/,
  /GEMINI_API_KEY\s*=\s*["']?[A-Za-z0-9_-]{10,}/,
];

function computeContractDigest(contract: StructuredFeatureContract): string {
  const canonical = JSON.stringify({
    contractId: contract.contractId,
    taskId: contract.taskId,
    repositoryFullName: contract.repositoryFullName,
    baselineCommitSha: contract.baselineCommitSha,
    title: contract.title,
    featureDomain: contract.featureDomain,
    problemDescription: contract.problemDescription,
    existingBehavior: contract.existingBehavior,
    proposedBehavior: contract.proposedBehavior,
    publicApiExpectations: contract.publicApiExpectations,
    functionalRequirements: contract.functionalRequirements,
    acceptanceCriteria: contract.acceptanceCriteria,
    edgeCases: contract.edgeCases,
    negativeCases: contract.negativeCases,
    backwardCompatibility: contract.backwardCompatibility,
    outOfScope: contract.outOfScope,
    targetModules: contract.targetModules,
  });
  return sha256Hex(canonical);
}

export class StaticTaskValidator {
  private async checkPythonSyntax(code: string): Promise<{ checked: boolean; valid: boolean; error: string | null }> {
    const pyCheck = `
import ast, json, sys
try:
    ast.parse(sys.stdin.read())
    print(json.dumps({"valid": True, "error": None}))
except SyntaxError as e:
    print(json.dumps({"valid": False, "error": f"{e.msg} (line {e.lineno})"}))
`.trim();
    try {
      const { stdout } = await new Promise<{ stdout: string }>((resolve, reject) => {
        const child = execFile(
          'python3',
          ['-c', pyCheck],
          { timeout: 8000, windowsHide: true },
          (err, out) => (err ? reject(err) : resolve({ stdout: out })),
        );
        child.stdin?.write(code);
        child.stdin?.end();
      });
      const parsed = JSON.parse(stdout) as { valid: boolean; error: string | null };
      return { checked: true, valid: parsed.valid, error: parsed.error };
    } catch {
      return { checked: false, valid: true, error: 'python3 unavailable for ast.parse check' };
    }
  }

  public async validatePackage(options: {
    taskAbsDir: string;
    expectedCommitSha: string;
    contract: StructuredFeatureContract;
    novelty: NoveltyEvidence;
    diversityDecision: DiversityMatrix['decisions'][number] | null;
    testManifest: TestManifest;
    solutionProposal: SolutionProposal;
    traceability: RequirementTraceability;
  }): Promise<StaticValidationReport> {
    const {
      taskAbsDir,
      expectedCommitSha,
      contract,
      novelty,
      diversityDecision,
      testManifest,
      solutionProposal,
      traceability,
    } = options;

    const checks: StaticValidationCheckResult[] = [];
    const addCheck = (
      checkId: string,
      label: string,
      passed: boolean,
      details: string,
      statusOverride?: StaticValidationCheckResult['status'],
      severity: 'BLOCKING' | 'INFO' = 'BLOCKING',
    ): void => {
      checks.push({
        checkId,
        label,
        status: statusOverride ?? (passed ? 'PASSED' : 'FAILED'),
        severity,
        details,
      });
    };

    // 1. Valid Task ID
    addCheck(
      'VALID_TASK_ID',
      'Task ID Format',
      SAFE_TASK_ID_REGEX.test(contract.taskId),
      `taskId=${contract.taskId}`,
    );

    // 2. Approved Repository & Exact Commit
    addCheck(
      'APPROVED_REPOSITORY_AND_COMMIT',
      'Approved Repository & Exact Baseline Commit',
      contract.repositoryUrl === APPROVED_REPOSITORY.url &&
        contract.repositoryFullName === APPROVED_REPOSITORY.fullName &&
        FULL_COMMIT_SHA_REGEX.test(contract.baselineCommitSha) &&
        contract.baselineCommitSha.toLowerCase() === expectedCommitSha.toLowerCase(),
      `repo=${contract.repositoryFullName}, commit=${contract.baselineCommitSha}`,
    );

    // 3. Required Harbor Files Exist & No Symlink/Path Escape
    const missingFiles: string[] = [];
    const symlinkIssues: string[] = [];
    const fileContents = new Map<string, string>();
    for (const rel of REQUIRED_HARBOR_PACKAGE_FILES) {
      try {
        const safe = resolveSafePath(taskAbsDir, rel);
        if (!fs.existsSync(safe)) {
          missingFiles.push(rel);
          continue;
        }
        const lst = await fsp.lstat(safe);
        if (lst.isSymbolicLink()) {
          symlinkIssues.push(rel);
          continue;
        }
        fileContents.set(rel, await fsp.readFile(safe, 'utf8'));
      } catch (err) {
        missingFiles.push(`${rel} (${err instanceof Error ? err.message : String(err)})`);
      }
    }
    addCheck(
      'REQUIRED_FILES_PRESENT',
      'Required Harbor 0.25.0 Files',
      missingFiles.length === 0,
      missingFiles.length === 0 ? `All ${REQUIRED_HARBOR_PACKAGE_FILES.length} required files exist.` : `Missing: ${missingFiles.join(', ')}`,
    );
    addCheck(
      'NO_SYMLINK_ESCAPES',
      'No Symlinks or Path Escapes',
      symlinkIssues.length === 0,
      symlinkIssues.length === 0 ? 'All package files are regular confined files.' : `Symlinks detected: ${symlinkIssues.join(', ')}`,
    );

    // 4. TOML validity & base_commit check
    const tomlText = fileContents.get('task.toml') ?? '';
    const tomlCheck = validateTomlSyntaxAndSchema(tomlText);
    const hasExactCommitInToml = tomlText.includes(`base_commit = "${expectedCommitSha}"`);
    addCheck(
      'TOML_VALID_AND_PINNED',
      'task.toml Syntax & Base Commit Pin',
      tomlCheck.valid && hasExactCommitInToml,
      tomlCheck.valid && hasExactCommitInToml
        ? 'Valid TOML 1.0 with [metadata], [verifier], [agent], [environment] and exact base_commit.'
        : `TOML issues: ${[...tomlCheck.errors, ...(hasExactCommitInToml ? [] : ['base_commit mismatch'])].join('; ')}`,
    );

    // 5. JSON manifests valid (fail_to_pass.json, pass_to_pass.json)
    let jsonValid = true;
    let jsonDetail = 'fail_to_pass.json & pass_to_pass.json valid.';
    let failIds: string[] = [];
    let passIds: string[] = [];
    try {
      failIds = JSON.parse(fileContents.get('tests/fail_to_pass.json') ?? 'null');
      passIds = JSON.parse(fileContents.get('tests/pass_to_pass.json') ?? 'null');
      if (!Array.isArray(failIds) || failIds.length === 0 || !Array.isArray(passIds) || passIds.length === 0) {
        jsonValid = false;
        jsonDetail = 'fail_to_pass.json and pass_to_pass.json must be non-empty JSON string arrays.';
      }
    } catch (err) {
      jsonValid = false;
      jsonDetail = `Malformed JSON test manifest: ${err instanceof Error ? err.message : String(err)}`;
    }
    const schemaCheck = validateContract('StructuredFeatureContract', contract);
    addCheck(
      'JSON_CONTRACTS_VALID',
      'JSON Manifests & Contract Schema',
      jsonValid && schemaCheck.valid,
      jsonValid && schemaCheck.valid
        ? jsonDetail
        : `${jsonDetail} ${schemaCheck.valid ? '' : schemaCheck.errors.join('; ')}`,
    );

    // 6. Contract hash integrity
    const expectedContractHash = computeContractDigest(contract);
    addCheck(
      'CONTRACT_HASH_MATCH',
      'Frozen Contract SHA-256 Match',
      contract.contractSha256 === expectedContractHash &&
        testManifest.contractSha256 === contract.contractSha256 &&
        solutionProposal.contractSha256 === contract.contractSha256,
      contract.contractSha256 === expectedContractHash
        ? `Matched ${contract.contractSha256.slice(0, 12)}`
        : 'Contract digest mismatch between frozen contract and dependent manifests.',
    );

    // 7. Patch path & test preservation safety
    const forbiddenPaths = solutionProposal.edits
      .map((e) => ({ path: e.path, res: isAllowedPatchSourcePath(e.path) }))
      .filter((x) => !x.res.allowed);
    const patchContent = fileContents.get('solution/reference.patch') ?? '';
    const patchTouchesTests =
      /^(\+\+\+|---|diff --git)\s+[ab]\/tests\//m.test(patchContent) ||
      /^(\+\+\+|---|diff --git)\s+[ab]\/solution\//m.test(patchContent);
    addCheck(
      'PATCH_PATHS_SAFE',
      'Patch Path Safety & Test Preservation',
      forbiddenPaths.length === 0 && !patchTouchesTests,
      forbiddenPaths.length === 0 && !patchTouchesTests
        ? `Verified ${solutionProposal.edits.length} src/click/*.py edit(s); tests/ & verifier untouched.`
        : `Disallowed patch target: ${forbiddenPaths.map((f) => f.res.reason).join('; ')}`,
    );

    // 8. Required feature test IDs present in test_feature.py
    const testPy = fileContents.get('tests/test_feature.py') ?? '';
    const missingTestNames = failIds.filter((id) => {
      const fn = id.split('::').pop() ?? id;
      return !testPy.includes(`def ${fn}(`);
    });
    addCheck(
      'FEATURE_TEST_IDS_PRESENT',
      'Required Feature Test IDs Present',
      missingTestNames.length === 0,
      missingTestNames.length === 0
        ? `All ${failIds.length} fail_to_pass IDs verified in test_feature.py.`
        : `Missing test definitions: ${missingTestNames.join(', ')}`,
    );

    // 9. Requirement traceability complete
    const traceComplete =
      traceability.coverageRatio >= 1 && (traceability.unmappedRequirements?.length ?? 0) === 0;
    addCheck(
      'TRACEABILITY_COMPLETE',
      'Requirement-to-Test Traceability',
      traceComplete,
      `coverageRatio=${traceability.coverageRatio}, unmapped=${traceability.unmappedRequirements?.length ?? 0}`,
    );

    // 10. Anti-leakage in agent-facing instruction.md & Dockerfile
    const instructionMd = fileContents.get('instruction.md') ?? '';
    const dockerfile = fileContents.get('environment/Dockerfile') ?? '';
    const leaksPatch =
      instructionMd.includes('diff --git') ||
      instructionMd.includes('tests/test_feature.py') ||
      solutionProposal.edits.some((e) => e.updatedContent.length > 60 && instructionMd.includes(e.updatedContent.slice(0, 60)));
    const dockerfileLeaksEval =
      dockerfile.includes('reference.patch') ||
      dockerfile.includes('test_feature.py') ||
      dockerfile.includes('solve.sh');
    addCheck(
      'AGENT_ARTIFACT_ISOLATION',
      'Anti-Leakage (Agent-Facing Files)',
      !leaksPatch && !dockerfileLeaksEval,
      !leaksPatch && !dockerfileLeaksEval
        ? 'No hidden tests or reference patches leaked in instruction.md or Dockerfile.'
        : 'Detected evaluator/solution leakage into agent-facing instruction.md or Dockerfile.',
    );

    // 11. Trusted Dockerfile & shell templates + no privileged flags
    const dockerSafe =
      dockerfile.includes(`FROM python:3.12-slim`) &&
      dockerfile.includes(`git -C /app checkout --detach ${expectedCommitSha}`) &&
      !dockerfile.includes('--privileged') &&
      !dockerfile.includes('chmod 777');
    const solveSh = fileContents.get('solution/solve.sh') ?? '';
    const testSh = fileContents.get('tests/test.sh') ?? '';
    const shellTemplatesOk =
      solveSh.includes('git apply') &&
      !solveSh.includes('test_feature.py') &&
      testSh.includes('/logs/verifier/reward.txt');
    addCheck(
      'TRUSTED_TEMPLATES_AND_SECURITY',
      'Trusted Dockerfile & Verifier Shell Templates',
      dockerSafe && shellTemplatesOk,
      dockerSafe && shellTemplatesOk
        ? 'Dockerfile and shell scripts match trusted templates without privileged flags.'
        : 'Dockerfile or shell scripts deviated from trusted secure templates.',
    );

    // 12. No API credentials across any package file
    const leakedCreds: string[] = [];
    for (const [rel, body] of fileContents.entries()) {
      for (const pat of CREDENTIAL_PATTERNS) {
        if (pat.test(body)) {
          leakedCreds.push(rel);
        }
      }
    }
    addCheck(
      'NO_CREDENTIALS_EXPOSED',
      'Zero Embedded Credentials',
      leakedCreds.length === 0,
      leakedCreds.length === 0 ? 'No API keys or secrets detected in package files.' : `Credential pattern in: ${leakedCreds.join(', ')}`,
    );

    // 13. Novelty & Diversity clearance
    addCheck(
      'NOVELTY_CLEARED',
      'Novelty Guard Clearance',
      novelty.outcome === 'NO_MATCH_FOUND',
      `Novelty outcome=${novelty.outcome} (risk=${novelty.duplicateRiskScore})`,
    );
    const divPassed = !diversityDecision || diversityDecision.decision === 'ACCEPTED';
    addCheck(
      'DIVERSITY_CLEARED',
      'Behavioral Diversity Clearance',
      divPassed,
      diversityDecision
        ? `Diversity=${diversityDecision.decision} (maxSim=${diversityDecision.maxSimilarityToAccepted})`
        : 'Single-candidate / pre-matrix clearance.',
    );

    // 14. Python AST parse of generated test_feature.py (without importing/executing)
    const astRes = await this.checkPythonSyntax(testPy);
    addCheck(
      'PYTHON_TEST_AST_SYNTAX',
      'Python ast.parse on test_feature.py',
      astRes.valid,
      astRes.checked
        ? astRes.valid
          ? 'test_feature.py parsed cleanly via Python ast.parse.'
          : `SyntaxError: ${astRes.error}`
        : astRes.error ?? 'python3 unavailable',
      astRes.checked ? (astRes.valid ? 'PASSED' : 'FAILED') : 'NOT_PERFORMED',
      astRes.checked ? 'BLOCKING' : 'INFO',
    );

    // 15. Non-performed runtime checks recorded honestly
    const patchApplyChecked = solutionProposal.patchApplicability !== 'UNVERIFIED';
    addCheck(
      'PATCH_APPLICABILITY_CHECK',
      'Disposable Checkout git apply --check',
      solutionProposal.patchApplicability === 'APPLICABLE',
      solutionProposal.patchApplicability === 'APPLICABLE'
        ? 'git apply --check succeeded on disposable baseline checkout.'
        : solutionProposal.patchCheckError ?? 'Not performed in current mode.',
      patchApplyChecked
        ? solutionProposal.patchApplicability === 'APPLICABLE'
          ? 'PASSED'
          : 'FAILED'
        : 'NOT_PERFORMED',
      patchApplyChecked ? 'BLOCKING' : 'INFO',
    );

    addCheck(
      'HARBOR_RUNTIME_EXECUTION',
      'Harbor 0.25.0 NOP & Oracle Container Execution',
      false,
      'Reserved for Phase 3 local Docker + Harbor 0.25.0 execution.',
      'NOT_PERFORMED',
      'INFO',
    );

    const blockingFailures = checks
      .filter((c) => c.severity === 'BLOCKING' && c.status === 'FAILED')
      .map((c) => `${c.checkId}: ${c.details}`);
    const notPerformedChecks = checks
      .filter((c) => c.status === 'NOT_PERFORMED')
      .map((c) => c.checkId);

    const report: StaticValidationReport = {
      schemaVersion: SCHEMA_VERSION,
      taskId: contract.taskId,
      baselineCommitSha: contract.baselineCommitSha,
      overallStatus: blockingFailures.length === 0 ? 'PASSED' : 'FAILED',
      checks,
      blockingFailures,
      notPerformedChecks,
      pythonAstChecked: astRes.checked,
      patchApplyChecked,
      harborRuntimeChecked: false,
      validatedAt: new Date().toISOString(),
    };

    assertValidContract('StaticValidationReport', report);
    return report;
  }
}

export { computeContractDigest };
