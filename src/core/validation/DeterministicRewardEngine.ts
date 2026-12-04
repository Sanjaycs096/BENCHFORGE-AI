import { SCHEMA_VERSION } from '../../shared/constants/index.ts';
import type {
  HarborRewardComputation,
  PytestExecutionReport,
  PytestTestCaseOutcome,
} from '../../shared/types/index.ts';
import { computeHarborReward } from '../generation/HarborTaskPackager.ts';

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function parseAttributes(attrStr: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRegex = /([A-Za-z0-9_:-]+)\s*=\s*"([^"]*)"/g;
  let match: RegExpExecArray | null;
  while ((match = attrRegex.exec(attrStr)) !== null) {
    attrs[match[1]] = decodeXmlEntities(match[2]);
  }
  return attrs;
}

export class DeterministicRewardEngine {
  /**
   * Parses pytest JUnit XML output deterministically without calling any LLM.
   * Handles both self-closing `<testcase .../>` and multi-line `<testcase ...>...</testcase>` elements,
   * parameterized pytest test IDs (`test_name[param]`), duplicate IDs, skipped tests, and missing/unexpected tests.
   */
  public parseJunitXml(input: {
    xmlContent: string;
    suiteType: 'FEATURE' | 'REGRESSION';
    junitXmlPath: string | null;
    exitCode: number | null;
    expectedNodeIds: string[];
  }): PytestExecutionReport {
    const trimmed = input.xmlContent.trim();
    if (!trimmed || !trimmed.includes('<testcase')) {
      return {
        schemaVersion: SCHEMA_VERSION,
        suiteType: input.suiteType,
        junitXmlPath: input.junitXmlPath,
        exitCode: input.exitCode,
        totalCollected: 0,
        passedCount: 0,
        failedCount: 0,
        skippedCount: 0,
        errorCount: input.exitCode !== null && input.exitCode >= 2 ? 1 : 0,
        duplicateNodeIds: [],
        missingExpectedIds: [...input.expectedNodeIds],
        unexpectedNodeIds: [],
        cases: [],
        collectionError: input.exitCode === null || input.exitCode >= 2 || trimmed.length === 0,
        rawErrorSummary: trimmed ? 'JUnit XML contains no <testcase> elements.' : 'Empty JUnit XML artifact.',
      };
    }

    const cases: PytestTestCaseOutcome[] = [];
    const testcaseRegex = /<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g;
    let match: RegExpExecArray | null;
    while ((match = testcaseRegex.exec(trimmed)) !== null) {
      const attrs = parseAttributes(match[1] ?? '');
      const body = match[2] ?? '';
      const classname = attrs.classname ?? '';
      const name = attrs.name ?? '';
      const durationSec = Number(attrs.time ?? '0') || 0;

      let outcome: PytestTestCaseOutcome['outcome'] = 'PASSED';
      let failureMessage: string | null = null;

      const errMatch = body.match(/<error\b([^>]*)>([\s\S]*?)<\/error>|<error\b([^>]*)\/>/);
      const failMatch = body.match(/<failure\b([^>]*)>([\s\S]*?)<\/failure>|<failure\b([^>]*)\/>/);
      const skipMatch = body.match(/<skipped\b([^>]*)>([\s\S]*?)<\/skipped>|<skipped\b([^>]*)\/>/);

      if (errMatch) {
        outcome = 'ERROR';
        const tagAttrs = parseAttributes(errMatch[1] ?? errMatch[3] ?? '');
        failureMessage = tagAttrs.message || (errMatch[2] ? decodeXmlEntities(errMatch[2].trim()).slice(0, 400) : 'pytest error');
      } else if (failMatch) {
        outcome = 'FAILED';
        const tagAttrs = parseAttributes(failMatch[1] ?? failMatch[3] ?? '');
        failureMessage = tagAttrs.message || (failMatch[2] ? decodeXmlEntities(failMatch[2].trim()).slice(0, 400) : 'assertion failed');
      } else if (skipMatch) {
        outcome = 'SKIPPED';
        const tagAttrs = parseAttributes(skipMatch[1] ?? skipMatch[3] ?? '');
        failureMessage = tagAttrs.message || 'skipped';
      }

      const filePathGuess = classname.replace(/\./g, '/') + '.py';
      const nodeId = classname ? `${filePathGuess}::${name}` : name;

      cases.push({
        nodeId,
        name,
        classname,
        outcome,
        durationSec,
        failureMessage,
        isParameterized: name.includes('[') && name.endsWith(']'),
      });
    }

    const seenExact = new Map<string, number>();
    const duplicateNodeIds: string[] = [];
    for (const c of cases) {
      const key = `${c.classname}::${c.name}`;
      const nextCount = (seenExact.get(key) ?? 0) + 1;
      seenExact.set(key, nextCount);
      if (nextCount === 2) {
        duplicateNodeIds.push(key);
      }
    }

    const expectedShortSet = new Set(input.expectedNodeIds.map((id) => id.split('::').pop() ?? id));
    const missingExpectedIds: string[] = [];
    for (const expected of input.expectedNodeIds) {
      const short = expected.split('::').pop() ?? expected;
      const found = cases.some((c) => c.name === short || c.name.split('[')[0] === short);
      if (!found) {
        missingExpectedIds.push(expected);
      }
    }

    const unexpectedNodeIds: string[] = [];
    if (input.expectedNodeIds.length > 0 && input.suiteType === 'FEATURE') {
      for (const c of cases) {
        const baseName = c.name.split('[')[0];
        if (!expectedShortSet.has(c.name) && !expectedShortSet.has(baseName)) {
          unexpectedNodeIds.push(c.nodeId);
        }
      }
    }

    const passedCount = cases.filter((c) => c.outcome === 'PASSED').length;
    const failedCount = cases.filter((c) => c.outcome === 'FAILED').length;
    const skippedCount = cases.filter((c) => c.outcome === 'SKIPPED').length;
    const errorCount = cases.filter((c) => c.outcome === 'ERROR').length;
    const collectionError =
      input.exitCode === null ||
      input.exitCode >= 2 ||
      cases.length === 0 ||
      duplicateNodeIds.length > 0;

    return {
      schemaVersion: SCHEMA_VERSION,
      suiteType: input.suiteType,
      junitXmlPath: input.junitXmlPath,
      exitCode: input.exitCode,
      totalCollected: cases.length,
      passedCount,
      failedCount,
      skippedCount,
      errorCount,
      duplicateNodeIds,
      missingExpectedIds,
      unexpectedNodeIds,
      cases,
      collectionError,
      rawErrorSummary:
        duplicateNodeIds.length > 0
          ? `Duplicate test executions detected: ${duplicateNodeIds.join(', ')}`
          : missingExpectedIds.length > 0
            ? `Missing expected test IDs: ${missingExpectedIds.join(', ')}`
            : errorCount > 0
              ? `${errorCount} test case(s) encountered setup/teardown ERROR`
              : null,
    };
  }

  public evaluateTrialFromReports(input: {
    expectedFeatureIds: string[];
    featureReport: PytestExecutionReport;
    regressionReport: PytestExecutionReport;
    rewardTxtValue: number | null;
    infraFailureMessage?: string | null;
  }): {
    rewardComputation: HarborRewardComputation;
    consistencyIssues: string[];
  } {
    const executedFeatureResults: Record<string, 'PASSED' | 'FAILED' | 'SKIPPED' | 'ERROR'> = {};

    for (const expected of input.expectedFeatureIds) {
      const short = expected.split('::').pop() ?? expected;
      const exactMatches = input.featureReport.cases.filter((c) => c.name === short);
      const matched =
        exactMatches.length > 0
          ? exactMatches
          : input.featureReport.cases.filter((c) => c.name.split('[')[0] === short);

      if (matched.length === 0) {
        continue;
      }
      if (matched.some((m) => m.outcome === 'ERROR')) {
        executedFeatureResults[expected] = 'ERROR';
      } else if (matched.some((m) => m.outcome === 'SKIPPED')) {
        executedFeatureResults[expected] = 'SKIPPED';
      } else if (matched.some((m) => m.outcome === 'FAILED')) {
        executedFeatureResults[expected] = 'FAILED';
      } else {
        executedFeatureResults[expected] = 'PASSED';
      }
    }

    const infraMsgs: string[] = [];
    if (input.infraFailureMessage) infraMsgs.push(input.infraFailureMessage);
    if (input.featureReport.duplicateNodeIds.length > 0) {
      infraMsgs.push(`Duplicate feature tests in JUnit XML: ${input.featureReport.duplicateNodeIds.join(', ')}`);
    }
    if (input.featureReport.unexpectedNodeIds.length > 0) {
      infraMsgs.push(`Unexpected feature tests outside fail_to_pass.json: ${input.featureReport.unexpectedNodeIds.join(', ')}`);
    }
    if (input.regressionReport.skippedCount > 0 && input.regressionReport.totalCollected === input.regressionReport.skippedCount) {
      infraMsgs.push('All regression tests were skipped; verifier reward invalid.');
    }

    const rewardComputation = computeHarborReward({
      expectedFeatureIds: input.expectedFeatureIds,
      executedFeatureResults,
      regressionExitCode: input.regressionReport.exitCode,
      regressionFailedCount: input.regressionReport.failedCount + input.regressionReport.errorCount,
      regressionPassedCount: input.regressionReport.passedCount,
      featureCollectionError: input.featureReport.collectionError,
      infraFailureMessage: infraMsgs.length > 0 ? infraMsgs.join('; ') : null,
    });

    const consistencyIssues: string[] = [];
    if (
      rewardComputation.validExecution &&
      rewardComputation.reward !== null &&
      input.rewardTxtValue !== null &&
      Math.abs(rewardComputation.reward - input.rewardTxtValue) > 0.0001
    ) {
      consistencyIssues.push(
        `Harbor reward.txt (${input.rewardTxtValue}) disagrees with deterministic JUnit recomputation (${rewardComputation.reward}).`,
      );
    }

    return { rewardComputation, consistencyIssues };
  }
}
