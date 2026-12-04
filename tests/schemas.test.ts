import { describe, expect, it } from 'vitest';
import { SCHEMA_VERSION } from '../src/shared/constants/index.ts';
import {
  deriveTaskCertificationState,
  validateBaselineVerificationIntegrity,
  validateContract,
} from '../src/shared/schemas/index.ts';
import type { BaselineManifest, TaskArtifact } from '../src/shared/types/index.ts';

const VALID_SHA = 'a'.repeat(40);

describe('JSON Schema Validation & Baseline Lifecycle Integrity', () => {
  it('accepts a valid RepositoryConfig and rejects unapproved repositories', () => {
    const valid = {
      schemaVersion: SCHEMA_VERSION,
      owner: 'pallets',
      name: 'click',
      url: 'https://github.com/pallets/click',
      cloneUrl: 'https://github.com/pallets/click.git',
      defaultBranch: 'main',
      expectedTestRunner: 'pytest',
      selectedReleaseTag: '8.1.8',
      pinnedCommitSha: VALID_SHA,
    };
    expect(validateContract('RepositoryConfig', valid).valid).toBe(true);

    const unapproved = { ...valid, url: 'https://github.com/evil/repo' };
    expect(validateContract('RepositoryConfig', unapproved).valid).toBe(false);
  });

  it('rejects invalid commit hashes in BaselineManifest', () => {
    const manifest: BaselineManifest = {
      schemaVersion: SCHEMA_VERSION,
      repositoryOwner: 'pallets',
      repositoryName: 'click',
      repositoryUrl: 'https://github.com/pallets/click',
      commitHash: 'not-a-40-char-sha',
      selectedRelease: '8.1.8',
      releaseResolutionMethod: 'ANNOTATED_TAG',
      license: 'BSD-3-Clause',
      acquisitionMode: 'REMOTE_INSPECTION_ONLY',
      verificationStatus: 'REMOTE_INSPECTION_ONLY',
      workingTreeClean: null,
      localClonePath: null,
      testResult: {
        status: 'NOT_RUN',
        runner: 'pytest',
        exitCode: null,
        passedCount: null,
        failedCount: null,
        skippedCount: null,
        durationMs: null,
        logPath: null,
        command: null,
        errorMessage: null,
      },
      evidenceReferences: [],
      acquiredAt: new Date().toISOString(),
      verifiedAt: null,
      limitations: [],
    };
    expect(validateContract('BaselineManifest', manifest).valid).toBe(false);
  });

  it('rejects false VERIFIED baseline states when clone or pytest did not pass', () => {
    const forgedRemoteVerified: BaselineManifest = {
      schemaVersion: SCHEMA_VERSION,
      repositoryOwner: 'pallets',
      repositoryName: 'click',
      repositoryUrl: 'https://github.com/pallets/click',
      commitHash: VALID_SHA,
      selectedRelease: '8.1.8',
      releaseResolutionMethod: 'ANNOTATED_TAG',
      license: 'BSD-3-Clause',
      acquisitionMode: 'REMOTE_INSPECTION_ONLY',
      verificationStatus: 'VERIFIED',
      workingTreeClean: null,
      localClonePath: null,
      testResult: {
        status: 'NOT_RUN',
        runner: 'pytest',
        exitCode: null,
        passedCount: null,
        failedCount: null,
        skippedCount: null,
        durationMs: null,
        logPath: null,
        command: null,
        errorMessage: null,
      },
      evidenceReferences: [],
      acquiredAt: new Date().toISOString(),
      verifiedAt: new Date().toISOString(),
      limitations: [],
    };

    const check = validateBaselineVerificationIntegrity(forgedRemoteVerified);
    expect(check.valid).toBe(false);
    expect(check.reasons.length).toBeGreaterThanOrEqual(3);
  });

  it('derives task certification strictly from validation & mutation evidence', () => {
    const baseTask: TaskArtifact = {
      schemaVersion: SCHEMA_VERSION,
      taskId: 'click-env-prefix-list',
      title: 'Support multi-prefix environment variable lookup',
      category: 'environment-options',
      baselineCommitSha: VALID_SHA,
      contract: {
        schemaVersion: SCHEMA_VERSION,
        contractId: 'contract-1',
        repositoryFullName: 'pallets/click',
        baselineCommitSha: VALID_SHA,
        title: 'Support multi-prefix environment variable lookup',
        summary: 'Allows envvar prefixes as tuple.',
        category: 'environment-options',
        targetModules: ['src/click/core.py'],
        publicApiChanges: ['Context.auto_envvar_prefix'],
        acceptanceCriteria: [
          {
            id: 'AC-1',
            description: 'Resolves tuple prefixes in order',
            verificationTarget: 'test_multi_prefix',
          },
        ],
        nonGoals: ['Breaking existing string prefix'],
        noveltyEvidence: {
          checkedModules: ['src/click/core.py'],
          checkedTests: ['tests/test_options.py::test_envvar'],
          duplicateRiskScore: 0.1,
        },
        createdAt: new Date().toISOString(),
      },
      packageDir: 'workspace/tasks/click-env-prefix-list',
      files: ['instruction.md', 'task.toml'],
      validation: null,
      mutation: null,
      traceability: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    expect(deriveTaskCertificationState(baseTask)).toBe('PENDING_VALIDATION');

    const withPassedValidationOnly: TaskArtifact = {
      ...baseTask,
      validation: {
        schemaVersion: SCHEMA_VERSION,
        validationId: 'val-1',
        taskId: baseTask.taskId,
        harborVersion: '0.25.0',
        baselineIntegrity: 'PASSED',
        nopReward: 0,
        nopStatus: 'PASSED',
        oracleReward: 1,
        oracleStatus: 'PASSED',
        regressionStatus: 'PASSED',
        environmentFailures: [],
        durationMs: 1200,
        logPath: 'runs/val-1.log',
        executedAt: new Date().toISOString(),
      },
    };
    expect(deriveTaskCertificationState(withPassedValidationOnly)).toBe('PENDING_VALIDATION');

    const withFailedNop: TaskArtifact = {
      ...withPassedValidationOnly,
      validation: {
        ...withPassedValidationOnly.validation!,
        nopReward: 1,
        nopStatus: 'FAILED',
      },
    };
    expect(deriveTaskCertificationState(withFailedNop)).toBe('REJECTED');
  });
});
