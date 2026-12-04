import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {
  APPROVED_REPOSITORY,
  HARBOR_PINNED_VERSION,
  SCHEMA_VERSION,
} from '../../shared/constants/index.ts';
import { assertValidContract } from '../../shared/schemas/index.ts';
import type {
  BaselineManifest,
  CandidateArtifactManifest,
  CandidateLifecycleState,
  HarborRewardComputation,
  StructuredFeatureContract,
  TestManifest,
} from '../../shared/types/index.ts';
import { AtomicStorage, resolveSafePath, sha256Hex } from '../storage/AtomicStorage.ts';

export function computeHarborReward(input: {
  expectedFeatureIds: string[];
  executedFeatureResults: Record<string, 'PASSED' | 'FAILED' | 'SKIPPED' | 'ERROR'>;
  regressionExitCode: number | null;
  regressionFailedCount: number;
  regressionPassedCount: number;
  featureCollectionError: boolean;
  infraFailureMessage?: string | null;
}): HarborRewardComputation {
  if (input.infraFailureMessage) {
    return {
      validExecution: false,
      reward: null,
      classification: 'INFRA_ERROR',
      passedFeatureCount: 0,
      totalFeatureCount: input.expectedFeatureIds.length,
      passedRegressionCount: input.regressionPassedCount,
      failedRegressionCount: input.regressionFailedCount,
      reason: `Infrastructure failure: ${input.infraFailureMessage}`,
    };
  }
  if (input.featureCollectionError || input.regressionExitCode === null || input.regressionExitCode >= 2) {
    return {
      validExecution: false,
      reward: null,
      classification: 'INFRA_ERROR',
      passedFeatureCount: 0,
      totalFeatureCount: input.expectedFeatureIds.length,
      passedRegressionCount: input.regressionPassedCount,
      failedRegressionCount: input.regressionFailedCount,
      reason: input.featureCollectionError
        ? 'Pytest test collection error in feature tests.'
        : `Regression runner failed with infrastructure/collection exit code (${input.regressionExitCode}).`,
    };
  }
  if (input.expectedFeatureIds.length === 0) {
    return {
      validExecution: false,
      reward: null,
      classification: 'INFRA_ERROR',
      passedFeatureCount: 0,
      totalFeatureCount: 0,
      passedRegressionCount: input.regressionPassedCount,
      failedRegressionCount: input.regressionFailedCount,
      reason: 'Missing expected feature test IDs in fail_to_pass.json.',
    };
  }

  for (const expectedId of input.expectedFeatureIds) {
    const status = input.executedFeatureResults[expectedId];
    if (!status || status === 'ERROR' || status === 'SKIPPED') {
      return {
        validExecution: false,
        reward: null,
        classification: 'INFRA_ERROR',
        passedFeatureCount: 0,
        totalFeatureCount: input.expectedFeatureIds.length,
        passedRegressionCount: input.regressionPassedCount,
        failedRegressionCount: input.regressionFailedCount,
        reason: `Required feature test "${expectedId}" was missing, skipped, or errored (${status ?? 'MISSING'}).`,
      };
    }
  }

  if (input.regressionExitCode !== 0 || input.regressionFailedCount > 0) {
    return {
      validExecution: true,
      reward: 0,
      classification: 'REGRESSION_FAILURE',
      passedFeatureCount: 0,
      totalFeatureCount: input.expectedFeatureIds.length,
      passedRegressionCount: input.regressionPassedCount,
      failedRegressionCount: input.regressionFailedCount,
      reason: `Regression suite failed (${input.regressionFailedCount} failed); reward forced to 0.0.`,
    };
  }

  const passedFeatureCount = input.expectedFeatureIds.filter(
    (id) => input.executedFeatureResults[id] === 'PASSED',
  ).length;
  const total = input.expectedFeatureIds.length;
  const reward = Number((passedFeatureCount / total).toFixed(4));

  return {
    validExecution: true,
    reward,
    classification: passedFeatureCount === total ? 'PASS_ALL' : 'PARTIAL_FEATURE',
    passedFeatureCount,
    totalFeatureCount: total,
    passedRegressionCount: input.regressionPassedCount,
    failedRegressionCount: 0,
    reason:
      passedFeatureCount === total
        ? `All ${total} feature tests and ${input.regressionPassedCount} regression tests passed (reward=1.0).`
        : `${passedFeatureCount}/${total} feature tests passed with passing regression (reward=${reward}).`,
  };
}

/**
 * Validates structural TOML syntax and verifies required Harbor 0.25.0 sections & fields.
 */
export function validateTomlSyntaxAndSchema(tomlText: string): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  const lines = tomlText.split(/\r?\n/);
  const sections = new Map<string, Map<string, string>>();
  let currentSection = '__root__';
  sections.set(currentSection, new Map());

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].trim();
    if (!raw || raw.startsWith('#')) continue;

    if (raw.startsWith('[')) {
      const secMatch = raw.match(/^\[([a-zA-Z0-9_.-]+)\]$/);
      if (!secMatch) {
        errors.push(`Line ${i + 1}: Invalid TOML table header "${raw}".`);
        continue;
      }
      currentSection = secMatch[1];
      if (!sections.has(currentSection)) {
        sections.set(currentSection, new Map());
      }
      continue;
    }

    const kvMatch = raw.match(/^([a-zA-Z0-9_-]+)\s*=\s*(.+)$/);
    if (!kvMatch) {
      errors.push(`Line ${i + 1}: Invalid TOML key/value pair "${raw}".`);
      continue;
    }
    const [, key, val] = kvMatch;
    const trimmedVal = val.trim();
    const validValue =
      (trimmedVal.startsWith('"') && trimmedVal.endsWith('"')) ||
      (trimmedVal.startsWith('[') && trimmedVal.endsWith(']')) ||
      trimmedVal === 'true' ||
      trimmedVal === 'false' ||
      /^-?\d+(\.\d+)?$/.test(trimmedVal);
    if (!validValue) {
      errors.push(`Line ${i + 1}: Unsupported or unclosed TOML value for "${key}".`);
      continue;
    }
    sections.get(currentSection)!.set(key, trimmedVal);
  }

  const root = sections.get('__root__');
  if (!root?.has('version')) errors.push('Missing top-level TOML "version".');

  const meta = sections.get('metadata');
  if (!meta) {
    errors.push('Missing [metadata] TOML section.');
  } else {
    for (const req of ['base_commit', 'repository', 'license', 'category', 'task_id']) {
      if (!meta.has(req)) errors.push(`Missing [metadata].${req} in task.toml.`);
    }
  }

  for (const sec of ['verifier', 'agent', 'environment']) {
    if (!sections.has(sec)) {
      errors.push(`Missing [${sec}] TOML section.`);
    }
  }

  return { valid: errors.length === 0, errors };
}

function tomlString(value: string): string {
  return JSON.stringify(value.replace(/[\r\n]+/g, ' ').trim());
}

export class HarborTaskPackager {
  private readonly storage: AtomicStorage;

  constructor(storage: AtomicStorage) {
    this.storage = storage;
  }

  public renderInstructionMarkdown(contract: StructuredFeatureContract): string {
    const reqList = contract.functionalRequirements
      .map((r) => `- **${r.id} (${r.priority})**: ${r.description}\n  - Observable outcome: ${r.observableOutcome}`)
      .join('\n');

    const apiList = contract.publicApiExpectations.map((a) => `- \`${a}\``).join('\n');
    const acList = contract.acceptanceCriteria
      .map((a) => `- **${a.id}**: ${a.description}`)
      .join('\n');
    const edgeList = contract.edgeCases.map((e) => `- ${e}`).join('\n');
    const negList = contract.negativeCases.map((n) => `- ${n}`).join('\n');
    const compatList = contract.backwardCompatibility.map((c) => `- ${c}`).join('\n');
    const outScopeList = contract.outOfScope.map((o) => `- ${o}`).join('\n');

    return [
      `# ${contract.title}`,
      '',
      `- **Task ID**: \`${contract.taskId}\``,
      `- **Repository**: ${APPROVED_REPOSITORY.url}`,
      `- **Base Commit**: \`${contract.baselineCommitSha}\``,
      `- **Feature Domain**: ${contract.featureDomain}`,
      `- **Category**: Feature Development`,
      '',
      '## Problem Description',
      contract.problemDescription,
      '',
      '## Existing Baseline Behavior',
      contract.existingBehavior,
      '',
      '## Proposed Feature Behavior',
      contract.proposedBehavior,
      '',
      '## Public API Expectations',
      apiList,
      '',
      '## Functional Requirements',
      reqList,
      '',
      '## Acceptance Criteria',
      acList,
      '',
      '## Edge Cases',
      edgeList,
      '',
      '## Negative / Error Handling Cases',
      negList,
      '',
      '## Backward Compatibility',
      compatList,
      '',
      '## Out of Scope',
      outScopeList || '- No unrelated behavioral changes.',
      '',
      '## Target Modules',
      contract.targetModules.map((m) => `- \`${m}\``).join('\n'),
      '',
    ].join('\n');
  }

  public renderTaskToml(contract: StructuredFeatureContract, license: string | null): string {
    const toml = [
      'version = "1.0"',
      '',
      '[metadata]',
      'author_name = "BENCHFORGE AI"',
      'difficulty = "medium"',
      'category = "feature-development"',
      `tags = [${tomlString(contract.featureDomain)}, "click", "python", "feature-development"]`,
      `task_id = ${tomlString(contract.taskId)}`,
      `repository = ${tomlString(APPROVED_REPOSITORY.url)}`,
      `base_commit = ${tomlString(contract.baselineCommitSha)}`,
      `license = ${tomlString(license || 'BSD-3-Clause')}`,
      `harbor_target_version = ${tomlString(HARBOR_PINNED_VERSION)}`,
      `contract_sha256 = ${tomlString(contract.contractSha256)}`,
      '',
      '[verifier]',
      'timeout_sec = 300.0',
      '',
      '[agent]',
      'timeout_sec = 600.0',
      '',
      '[environment]',
      'build_timeout_sec = 600.0',
      'cpus = 2',
      'memory_mb = 2048',
      'storage_mb = 4096',
      '',
    ].join('\n');

    const check = validateTomlSyntaxAndSchema(toml);
    if (!check.valid) {
      throw new Error(`Generated task.toml failed TOML validation: ${check.errors.join('; ')}`);
    }
    return toml;
  }

  public renderDockerfile(commitSha: string): string {
    return [
      '# BENCHFORGE AI Trusted Harbor 0.25.0 Environment Template',
      'FROM python:3.12-slim',
      '',
      'ENV PYTHONDONTWRITEBYTECODE=1 \\',
      '    PYTHONUNBUFFERED=1 \\',
      '    PIP_NO_CACHE_DIR=1',
      '',
      'RUN apt-get update && apt-get install -y --no-install-recommends \\',
      '    git \\',
      '    && rm -rf /var/lib/apt/lists/*',
      '',
      'WORKDIR /app',
      '',
      `RUN git clone --no-checkout ${APPROVED_REPOSITORY.cloneUrl} /app \\`,
      `    && git -C /app checkout --detach ${commitSha} \\`,
      `    && test "$(git -C /app rev-parse HEAD)" = "${commitSha}"`,
      '',
      'RUN python -m pip install --upgrade "pip==25.0.1" \\',
      '    && python -m pip install "flit_core>=3.11,<4" "pytest==8.3.5" \\',
      '    && python -m pip install --no-build-isolation --no-deps -e .',
      '',
      '# Keep working directory pinned at exact baseline without tests/ or solution/ baked into agent image',
      'CMD ["bash"]',
      '',
    ].join('\n');
  }

  public renderSolveScript(): string {
    return [
      '#!/usr/bin/env bash',
      'set -euo pipefail',
      '',
      'SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"',
      'PATCH_FILE="${SCRIPT_DIR}/reference.patch"',
      '',
      'if [ ! -f "${PATCH_FILE}" ]; then',
      '  echo "ERROR: reference.patch not found at ${PATCH_FILE}" >&2',
      '  exit 2',
      'fi',
      '',
      'cd /app',
      'git apply --check "${PATCH_FILE}"',
      'git apply "${PATCH_FILE}"',
      'echo "Applied reference.patch cleanly to /app."',
      '',
    ].join('\n');
  }

  public renderTestScript(): string {
    return [
      '#!/usr/bin/env bash',
      'set -u',
      '',
      'mkdir -p /logs/verifier',
      'rm -f /logs/verifier/reward.txt /logs/verifier/results.json /logs/verifier/feature_junit.xml /logs/verifier/regression_junit.xml /logs/verifier/feature_pytest.log /logs/verifier/regression_pytest.log',
      'TESTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"',
      'cd /app',
      '',
      'if [ ! -f "${TESTS_DIR}/test_feature.py" ] || [ ! -f "${TESTS_DIR}/fail_to_pass.json" ] || [ ! -f "${TESTS_DIR}/pass_to_pass.json" ]; then',
      '  echo "INFRA_ERROR: Required test artifacts missing." >&2',
      '  exit 2',
      'fi',
      '',
      'cp "${TESTS_DIR}/test_feature.py" /app/tests/test_feature.py',
      '',
      'set +e',
      'python -m pytest /app/tests/test_feature.py --junitxml=/logs/verifier/feature_junit.xml -q > /logs/verifier/feature_pytest.log 2>&1',
      'FEAT_EXIT=$?',
      'python - "${TESTS_DIR}/pass_to_pass.json" <<PY > /logs/verifier/regression_pytest.log 2>&1',
      'import json, subprocess, sys',
      'with open(sys.argv[1], "r", encoding="utf-8") as f:',
      '    ids = json.load(f)',
      'if not isinstance(ids, list) or len(ids) == 0:',
      '    print("INFRA_ERROR: Empty pass_to_pass.json")',
      '    sys.exit(2)',
      'proc = subprocess.run([sys.executable, "-m", "pytest", *ids, "--junitxml=/logs/verifier/regression_junit.xml", "-q"])',
      'sys.exit(proc.returncode)',
      'PY',
      'REG_EXIT=$?',
      'set -e',
      '',
      'export FEAT_EXIT REG_EXIT TESTS_DIR',
      'python - <<PY',
      'import json, os, sys, xml.etree.ElementTree as ET',
      'feat_exit = int(os.environ.get("FEAT_EXIT", "2"))',
      'reg_exit = int(os.environ.get("REG_EXIT", "2"))',
      'tests_dir = os.environ.get("TESTS_DIR", "/tests")',
      'with open(os.path.join(tests_dir, "fail_to_pass.json"), "r", encoding="utf-8") as f:',
      '    expected_ids = json.load(f)',
      'with open(os.path.join(tests_dir, "pass_to_pass.json"), "r", encoding="utf-8") as f:',
      '    expected_reg_ids = json.load(f)',
      '',
      'if feat_exit >= 2 or reg_exit >= 2:',
      '    with open("/logs/verifier/results.json", "w", encoding="utf-8") as jf:',
      '        json.dump({"validExecution": False, "classification": "INFRA_ERROR", "feat_exit": feat_exit, "reg_exit": reg_exit}, jf, indent=2)',
      '    print(json.dumps({"validExecution": False, "classification": "INFRA_ERROR", "feat_exit": feat_exit, "reg_exit": reg_exit}))',
      '    sys.exit(2)',
      '',
      'def parse_junit(path):',
      '    if not os.path.exists(path):',
      '        return None',
      '    tree = ET.parse(path)',
      '    root = tree.getroot()',
      '    rows = []',
      '    for tc in root.iter("testcase"):',
      '        cls = tc.attrib.get("classname", "")',
      '        name = tc.attrib.get("name", "")',
      '        base_name = name.split("[", 1)[0]',
      '        status = "PASSED"',
      '        if tc.find("failure") is not None:',
      '            status = "FAILED"',
      '        elif tc.find("error") is not None:',
      '            status = "ERROR"',
      '        elif tc.find("skipped") is not None:',
      '            status = "SKIPPED"',
      '        rows.append({"classname": cls, "name": name, "baseName": base_name, "status": status})',
      '    return rows',
      '',
      'feat_rows = parse_junit("/logs/verifier/feature_junit.xml")',
      'reg_rows = parse_junit("/logs/verifier/regression_junit.xml")',
      'if feat_rows is None or reg_rows is None:',
      '    print(json.dumps({"validExecution": False, "classification": "INFRA_ERROR", "reason": "Missing JUnit XML output"}))',
      '    sys.exit(2)',
      '',
      'def resolve_status(rows, expected_id):',
      '    short = expected_id.split("::")[-1]',
      '    exact = [r for r in rows if r["name"] == short]',
      '    if exact:',
      '        matched = exact',
      '    else:',
      '        matched = [r for r in rows if r["baseName"] == short]',
      '    if not matched:',
      '        return None',
      '    statuses = [r["status"] for r in matched]',
      '    if any(s == "ERROR" for s in statuses):',
      '        return "ERROR"',
      '    if any(s == "SKIPPED" for s in statuses):',
      '        return "SKIPPED"',
      '    if any(s == "FAILED" for s in statuses):',
      '        return "FAILED"',
      '    return "PASSED"',
      '',
      'reg_failed = sum(1 for r in reg_rows if r["status"] in ("FAILED", "ERROR"))',
      'reg_skipped = sum(1 for r in reg_rows if r["status"] == "SKIPPED")',
      'missing = []',
      'passed = 0',
      'for eid in expected_ids:',
      '    st = resolve_status(feat_rows, eid)',
      '    if st is None or st in ("ERROR", "SKIPPED"):',
      '        missing.append(eid)',
      '    elif st == "PASSED":',
      '        passed += 1',
      '',
      'if missing:',
      '    with open("/logs/verifier/results.json", "w", encoding="utf-8") as jf:',
      '        json.dump({"validExecution": False, "classification": "INFRA_ERROR", "missing": missing}, jf, indent=2)',
      '    print(json.dumps({"validExecution": False, "classification": "INFRA_ERROR", "missing": missing}))',
      '    sys.exit(2)',
      '',
      'if reg_exit != 0 or reg_failed > 0:',
      '    reward = 0.0',
      'elif len(expected_ids) > 0:',
      '    reward = round(passed / len(expected_ids), 4)',
      'else:',
      '    reward = 0.0',
      '',
      'with open("/logs/verifier/reward.txt", "w", encoding="utf-8") as rf:',
      '    rf.write(f"{reward}\\n")',
      'with open("/logs/verifier/results.json", "w", encoding="utf-8") as jf:',
      '    json.dump({',
      '        "validExecution": True,',
      '        "reward": reward,',
      '        "passedFeature": passed,',
      '        "totalFeature": len(expected_ids),',
      '        "regFailed": reg_failed,',
      '        "regSkipped": reg_skipped,',
      '        "regExecuted": len(reg_rows),',
      '        "regExpected": len(expected_reg_ids)',
      '    }, jf, indent=2)',
      'PY',
      '',
    ].join('\n');
  }

  public async packageTask(options: {
    runId: string;
    candidateId: string;
    contract: StructuredFeatureContract;
    baseline: BaselineManifest;
    contextSha256: string;
    testFileContent: string;
    testManifest: TestManifest;
    failToPass: string[];
    passToPass: string[];
    patchContent: string;
    lifecycleState: CandidateLifecycleState;
  }): Promise<{ packageDirRel: string; manifest: CandidateArtifactManifest; files: string[] }> {
    const { contract, baseline } = options;
    const taskRelDir = `tasks/${contract.taskId}`;
    const taskAbsDir = resolveSafePath(this.storage.paths.tasks, contract.taskId);

    const instructionMd = this.renderInstructionMarkdown(contract);
    const taskToml = this.renderTaskToml(contract, baseline.license);
    const dockerfile = this.renderDockerfile(contract.baselineCommitSha);
    const solveSh = this.renderSolveScript();
    const testSh = this.renderTestScript();
    const failToPassJson = JSON.stringify(options.failToPass, null, 2) + '\n';
    const passToPassJson = JSON.stringify(options.passToPass, null, 2) + '\n';

    const filesToWrite: Array<{
      rel: string;
      content: string;
      executable?: boolean;
      audience: 'AGENT_FACING' | 'EVALUATOR_ONLY';
    }> = [
      { rel: 'instruction.md', content: instructionMd, audience: 'AGENT_FACING' },
      { rel: 'task.toml', content: taskToml, audience: 'EVALUATOR_ONLY' },
      { rel: 'environment/Dockerfile', content: dockerfile, audience: 'AGENT_FACING' },
      { rel: 'solution/solve.sh', content: solveSh, executable: true, audience: 'EVALUATOR_ONLY' },
      { rel: 'solution/reference.patch', content: options.patchContent, audience: 'EVALUATOR_ONLY' },
      { rel: 'tests/test.sh', content: testSh, executable: true, audience: 'EVALUATOR_ONLY' },
      { rel: 'tests/test_feature.py', content: options.testFileContent, audience: 'EVALUATOR_ONLY' },
      { rel: 'tests/fail_to_pass.json', content: failToPassJson, audience: 'EVALUATOR_ONLY' },
      { rel: 'tests/pass_to_pass.json', content: passToPassJson, audience: 'EVALUATOR_ONLY' },
    ];

    const packageFiles: CandidateArtifactManifest['packageFiles'] = [];
    for (const item of filesToWrite) {
      const targetAbs = resolveSafePath(taskAbsDir, item.rel);
      await fsp.mkdir(path.dirname(targetAbs), { recursive: true });
      const tempAbs = `${targetAbs}.tmp.${process.pid}.${Date.now()}`;
      await fsp.writeFile(tempAbs, item.content, 'utf8');
      if (item.executable) {
        await fsp.chmod(tempAbs, 0o755);
      }
      await fsp.rename(tempAbs, targetAbs);

      packageFiles.push({
        relativePath: item.rel,
        sha256: sha256Hex(item.content),
        sizeBytes: Buffer.byteLength(item.content, 'utf8'),
        audience: item.audience,
      });
    }

    const packageSha256 = sha256Hex(
      packageFiles.map((f) => `${f.relativePath}:${f.sha256}`).join('\n'),
    );

    const manifest: CandidateArtifactManifest = {
      schemaVersion: SCHEMA_VERSION,
      runId: options.runId,
      candidateId: options.candidateId,
      taskId: contract.taskId,
      lifecycleState: options.lifecycleState,
      baselineVerificationStatus: baseline.verificationStatus,
      contractSha256: contract.contractSha256,
      contextSha256: options.contextSha256,
      packageDir: `workspace/${taskRelDir}`,
      packageFiles,
      packageSha256,
      createdAt: new Date().toISOString(),
    };

    assertValidContract('CandidateArtifactManifest', manifest);
    return {
      packageDirRel: `workspace/${taskRelDir}`,
      manifest,
      files: filesToWrite.map((f) => f.rel),
    };
  }
}

void fs;
