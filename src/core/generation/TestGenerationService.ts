import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { SAFE_REQ_ID_REGEX, SCHEMA_VERSION } from '../../shared/constants/index.ts';
import { assertValidContract } from '../../shared/schemas/index.ts';
import type {
  GeneratedTestCaseMeta,
  RepositoryAnalysis,
  StructuredFeatureContract,
  TestManifest,
} from '../../shared/types/index.ts';
import { sha256Hex } from '../storage/AtomicStorage.ts';
import type { AuthoredTestsOutput } from './AiRolesService.ts';

const execFileAsync = promisify(execFile);

const FORBIDDEN_TEST_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  { pattern: /\bpytest\.skip\s*\(/, reason: 'Generated tests must not skip via pytest.skip().' },
  { pattern: /\bpytest\.xfail\s*\(/, reason: 'Generated tests must not weaken expectations via pytest.xfail().' },
  { pattern: /@pytest\.mark\.skip\b/, reason: 'Generated tests must not include @pytest.mark.skip.' },
  { pattern: /@pytest\.mark\.xfail\b/, reason: 'Generated tests must not include @pytest.mark.xfail.' },
  { pattern: /\binspect\.getsource\s*\(/, reason: 'Generated tests must test behavior, not source code text via inspect.getsource.' },
  { pattern: /\bast\.parse\s*\(/, reason: 'Generated tests must test behavior, not inspect source code text via ast.parse.' },
  { pattern: /https?:\/\/(?!127\.0\.0\.1|localhost)/i, reason: 'Generated tests must not depend on external network URLs.' },
];

export class TestGenerationValidationError extends Error {
  public readonly issues: string[];
  constructor(issues: string[]) {
    super(`Generated test validation failed: ${issues.join(' ')}`);
    this.issues = issues;
  }
}

export class TestGenerationService {
  private async inspectPythonTestFunctions(code: string): Promise<{
    astValid: boolean | null;
    astError: string | null;
    discoveredNames: string[];
  }> {
    const pyCheck = `
import ast, json, sys
src = sys.stdin.read()
try:
    tree = ast.parse(src)
except SyntaxError as e:
    print(json.dumps({"valid": False, "error": f"{e.msg} (line {e.lineno})", "names": []}))
    sys.exit(0)
names = []
for node in tree.body:
    if isinstance(node, ast.FunctionDef) and node.name.startswith("test_"):
        names.append(node.name)
    elif isinstance(node, ast.ClassDef) and node.name.startswith("Test"):
        for sub in node.body:
            if isinstance(sub, ast.FunctionDef) and sub.name.startswith("test_"):
                names.append(f"{node.name}::{sub.name}")
print(json.dumps({"valid": True, "error": None, "names": names}))
`.trim();

    try {
      const { stdout } = await new Promise<{ stdout: string }>((resolve, reject) => {
        const child = execFile(
          'python3',
          ['-c', pyCheck],
          { timeout: 10000, windowsHide: true, maxBuffer: 2 * 1024 * 1024 },
          (err, out) => {
            if (err) reject(err);
            else resolve({ stdout: out });
          },
        );
        child.stdin?.write(code);
        child.stdin?.end();
      });
      const parsed = JSON.parse(stdout) as { valid: boolean; error: string | null; names: string[] };
      return {
        astValid: parsed.valid,
        astError: parsed.error,
        discoveredNames: parsed.names ?? [],
      };
    } catch {
      // Fallback regex if python3 is unavailable
      const matches = Array.from(code.matchAll(/^def\s+(test_[a-zA-Z0-9_]+)\s*\(/gm)).map((m) => m[1]);
      return {
        astValid: null,
        astError: 'python3 unavailable for AST syntax verification.',
        discoveredNames: matches,
      };
    }
  }

  public selectRegressionTests(
    contract: StructuredFeatureContract,
    analysis: RepositoryAnalysis,
    limit = 25,
  ): string[] {
    const targetStems = contract.targetModules.map((m) =>
      m.split('/').pop()?.replace(/\.py$/, '') ?? '',
    );

    const prioritized: string[] = [];
    const secondary: string[] = [];

    for (const id of analysis.discoveredTestIdentifiers) {
      if (id.includes('test_feature.py')) continue;
      if (targetStems.some((stem) => stem && id.toLowerCase().includes(stem.toLowerCase()))) {
        prioritized.push(id);
      } else {
        secondary.push(id);
      }
    }

    const combined = Array.from(new Set([...prioritized.slice(0, Math.ceil(limit * 0.7)), ...secondary])).slice(0, limit);
    if (combined.length === 0) {
      return ['tests/test_basic.py::test_functionality'];
    }
    return combined;
  }

  public async buildValidatedTestArtifact(options: {
    contract: StructuredFeatureContract;
    authored: AuthoredTestsOutput;
    analysis: RepositoryAnalysis;
    localPytestReconciled?: boolean;
  }): Promise<{
    testFileContent: string;
    manifest: TestManifest;
    failToPass: string[];
    passToPass: string[];
  }> {
    const { contract, authored, analysis } = options;
    const code = authored.testFileContent.trim() + '\n';
    const issues: string[] = [];

    if (Buffer.byteLength(code, 'utf8') > 150_000) {
      issues.push('Generated test_feature.py exceeds 150KB limit.');
    }

    for (const rule of FORBIDDEN_TEST_PATTERNS) {
      if (rule.pattern.test(code)) {
        issues.push(rule.reason);
      }
    }

    const pyAst = await this.inspectPythonTestFunctions(code);
    if (pyAst.astValid === false) {
      issues.push(`Python syntax error in test_feature.py: ${pyAst.astError}`);
    }
    if (pyAst.discoveredNames.length === 0) {
      issues.push('Generated test_feature.py contains zero discoverable pytest test_* functions.');
    }

    const validReqIds = new Set(contract.functionalRequirements.map((r) => r.id));
    const authoredByName = new Map(authored.testCases.map((tc) => [tc.testName, tc]));
    const testCases: GeneratedTestCaseMeta[] = [];

    for (const fnName of pyAst.discoveredNames) {
      const meta = authoredByName.get(fnName) ?? authoredByName.get(fnName.split('::').pop() ?? fnName);
      const reqIds = (meta?.requirementIds ?? [])
        .filter((id) => SAFE_REQ_ID_REGEX.test(id) && validReqIds.has(id));
      const effectiveReqs = reqIds.length > 0 ? reqIds : [contract.functionalRequirements[0]?.id ?? 'REQ-001'];

      testCases.push({
        nodeId: `tests/test_feature.py::${fnName}`,
        testName: fnName,
        requirementIds: effectiveReqs,
        kind: meta?.kind ?? 'positive',
        description: meta?.description || `Verifies ${effectiveReqs.join(', ')}`,
      });
    }

    const kinds = new Set(testCases.map((tc) => tc.kind));
    if (!kinds.has('positive')) {
      issues.push('Test suite must include at least one positive behavioral test.');
    }
    if (!kinds.has('negative') && !kinds.has('boundary')) {
      issues.push('Test suite must include at least one negative or boundary test.');
    }

    if (issues.length > 0) {
      throw new TestGenerationValidationError(issues);
    }

    const failToPass = testCases.map((tc) => tc.nodeId);
    const passToPass = this.selectRegressionTests(contract, analysis);

    const manifest: TestManifest = {
      schemaVersion: SCHEMA_VERSION,
      taskId: contract.taskId,
      contractId: contract.contractId,
      contractSha256: contract.contractSha256,
      testFilePath: 'tests/test_feature.py',
      testFileSha256: sha256Hex(code),
      testCases,
      failToPassIds: failToPass,
      passToPassIds: passToPass,
      baselineCollectionMode: options.localPytestReconciled
        ? 'LOCAL_PYTEST_RECONCILED'
        : 'AST_STATIC_PRELIMINARY',
      pythonAstValid: pyAst.astValid,
      pythonAstError: pyAst.astError,
      generatedAt: new Date().toISOString(),
    };

    assertValidContract('TestManifest', manifest);
    return {
      testFileContent: code,
      manifest,
      failToPass,
      passToPass,
    };
  }
}

void promisify;
