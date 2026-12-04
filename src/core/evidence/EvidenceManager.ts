import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { EvidenceArtifactDescriptor, GenerationRunManifest } from '../../shared/types/index.ts';
import { ActivityLogger } from '../logging/ActivityLogger.ts';
import { AtomicStorage, sha256Hex } from '../storage/AtomicStorage.ts';

interface ArtifactDefinition {
  id: string;
  label: string;
  category:
    | 'PHASE_1_AVAILABLE'
    | 'PHASE_2_AVAILABLE'
    | 'PHASE_3_AVAILABLE'
    | 'PHASE_4_AVAILABLE';
  relPath: string;
  description: string;
  supportsCsv?: boolean;
}

const STATIC_ARTIFACTS: ArtifactDefinition[] = [
  {
    id: 'repository-metadata',
    label: 'Repository Metadata',
    category: 'PHASE_1_AVAILABLE',
    relPath: 'evidence/repository-metadata.json',
    description: 'Official GitHub REST API metadata snapshot for pallets/click.',
  },
  {
    id: 'baseline-manifest',
    label: 'Baseline Manifest',
    category: 'PHASE_1_AVAILABLE',
    relPath: 'evidence/baseline-manifest.json',
    description: 'Pinned commit hash, acquisition mode, working tree integrity, and pytest verification record.',
  },
  {
    id: 'repository-analysis',
    label: 'Repository Analysis',
    category: 'PHASE_1_AVAILABLE',
    relPath: 'analysis/repository-analysis.json',
    description: 'Deterministic AST module inventory, public symbols, file SHA-256 hashes, and test identifiers.',
  },
  {
    id: 'environment-diagnostics',
    label: 'Environment Diagnostics',
    category: 'PHASE_1_AVAILABLE',
    relPath: 'evidence/environment-diagnostics.json',
    description: 'Live tool readiness report for Node, Git, Python, pytest, Docker, and Harbor 0.25.0.',
  },
  {
    id: 'gemini-summary',
    label: 'Gemini Repository Summary',
    category: 'PHASE_1_AVAILABLE',
    relPath: 'evidence/gemini-repository-summary.json',
    description: 'Grounded Gemini architectural summary distinguishing inspected facts from model suggestions.',
  },
  {
    id: 'gemini-models',
    label: 'Discovered Gemini Models',
    category: 'PHASE_2_AVAILABLE',
    relPath: 'evidence/gemini-models.json',
    description: 'Live model catalog retrieved from Gemini Models API with per-model live access status.',
  },
  {
    id: 'gemini-structured-test',
    label: 'Gemini Structured Probe Evidence',
    category: 'PHASE_2_AVAILABLE',
    relPath: 'evidence/gemini-structured-test.json',
    description: 'Ajv-validated JSON structured output diagnostic from GeminiProvider.',
  },
  {
    id: 'activity-log',
    label: 'Application Activity Log',
    category: 'PHASE_1_AVAILABLE',
    relPath: 'evidence/activity-log.json',
    description: 'Chronological operational audit trail across repository, analyzer, Gemini, generation, and system events.',
    supportsCsv: true,
  },
  {
    id: 'release-readiness',
    label: 'Release Readiness Report',
    category: 'PHASE_4_AVAILABLE',
    relPath: 'evidence/release-readiness.json',
    description: 'Factual multi-dimension release readiness evaluation across build, Gemini, baseline, Harbor, and collection thresholds.',
  },
  {
    id: 'submission-check',
    label: 'Submission Gate Check Report',
    category: 'PHASE_4_AVAILABLE',
    relPath: 'evidence/submission-check.json',
    description: 'Verification report confirming secret scan cleanliness, official Harbor validation counts, and evidence presence.',
  },
  {
    id: 'submission-manifest',
    label: 'Submission Export Manifest',
    category: 'PHASE_4_AVAILABLE',
    relPath: 'evidence/submission-manifest.json',
    description: 'Export manifest produced alongside submission/ bundle reports and SHA-256 checksums.',
  },
];

export class EvidenceManager {
  private readonly storage: AtomicStorage;
  private readonly activity: ActivityLogger;

  constructor(storage: AtomicStorage, activity: ActivityLogger) {
    this.storage = storage;
    this.activity = activity;
  }

  private async findLatestRunId(): Promise<string | null> {
    const runsDir = this.storage.paths.runs;
    if (!fs.existsSync(runsDir)) return null;
    const entries = await fsp.readdir(runsDir, { withFileTypes: true });
    let latest: { runId: string; startedAt: string } | null = null;
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const manifest = await this.storage.readJson<GenerationRunManifest>(
        `runs/${entry.name}/run-manifest.json`,
      );
      if (manifest && (!latest || manifest.startedAt > latest.startedAt)) {
        latest = { runId: manifest.runId, startedAt: manifest.startedAt };
      }
    }
    return latest?.runId ?? null;
  }

  private async countRegisteredTasks(): Promise<number> {
    const tasksDir = this.storage.paths.tasks;
    if (!fs.existsSync(tasksDir)) return 0;
    const entries = await fsp.readdir(tasksDir, { withFileTypes: true });
    let count = 0;
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (fs.existsSync(path.join(tasksDir, entry.name, 'task-artifact.json'))) {
        count += 1;
      }
    }
    return count;
  }

  public async listArtifacts(): Promise<EvidenceArtifactDescriptor[]> {
    const staticDescriptors = await Promise.all(
      STATIC_ARTIFACTS.map(async (def): Promise<EvidenceArtifactDescriptor> => {
        const stat = await this.storage.fileStat(def.relPath);
        return {
          id: def.id,
          label: def.label,
          category: def.category,
          description: def.description,
          available: stat.exists,
          formats: def.supportsCsv ? ['json', 'csv'] : ['json'],
          generatedAt: stat.mtimeIso,
          sizeBytes: stat.sizeBytes,
          sha256: stat.sha256,
          unavailableReason: stat.exists
            ? null
            : 'Artifact has not been generated yet. Run the corresponding operation first.',
        };
      }),
    );

    const latestRunId = await this.findLatestRunId();
    const taskCount = await this.countRegisteredTasks();

    const runArtifactSpecs: Array<{
      id: string;
      label: string;
      relSuffix: string;
      description: string;
    }> = [
      {
        id: 'latest-generation-run',
        label: 'Latest Generation Run Manifest',
        relSuffix: 'run-manifest.json',
        description: 'Complete stage history, role invocations, candidate states, and budget counters for the latest run.',
      },
      {
        id: 'latest-diversity-matrix',
        label: 'Latest Diversity Matrix',
        relSuffix: 'diversity-matrix.json',
        description: 'Pairwise behavioral signature, TF-IDF cosine, and API overlap matrix across screened candidates.',
      },
      {
        id: 'latest-generation-summary',
        label: 'Latest Generation Summary',
        relSuffix: 'generation-summary.json',
        description: 'Outcome summary and rejection breakdown for the latest autonomous generation run.',
      },
      {
        id: 'latest-rejected-candidates',
        label: 'Latest Rejected Candidates Report',
        relSuffix: 'rejected-candidates.json',
        description: 'Auditable record of novelty, diversity, contract, and static validation rejections.',
      },
    ];

    const phase2RunDescriptors: EvidenceArtifactDescriptor[] = await Promise.all(
      runArtifactSpecs.map(async (spec) => {
        if (!latestRunId) {
          return {
            id: spec.id,
            label: spec.label,
            category: 'PHASE_2_AVAILABLE',
            description: spec.description,
            available: false,
            formats: ['json'],
            generatedAt: null,
            sizeBytes: null,
            sha256: null,
            unavailableReason: 'No Phase 2 generation run has been executed yet.',
          };
        }
        const rel = `runs/${latestRunId}/${spec.relSuffix}`;
        const stat = await this.storage.fileStat(rel);
        return {
          id: spec.id,
          label: spec.label,
          category: 'PHASE_2_AVAILABLE',
          description: `${spec.description} (run=${latestRunId})`,
          available: stat.exists,
          formats: ['json'],
          generatedAt: stat.mtimeIso,
          sizeBytes: stat.sizeBytes,
          sha256: stat.sha256,
          unavailableReason: stat.exists ? null : `Pending completion of ${latestRunId}.`,
        };
      }),
    );

    const batchPackageDescriptor: EvidenceArtifactDescriptor = {
      id: 'task-packages',
      label: 'Harbor Task Packages (Batch ZIP)',
      category: 'PHASE_2_AVAILABLE',
      description:
        taskCount > 0 && latestRunId
          ? `${taskCount} generated Harbor-compatible task package(s) available for evaluator/developer download (includes instruction.md, task.toml, Dockerfile, solve.sh, reference.patch, tests/).`
          : 'Harbor-compatible instruction.md, task.toml, environment/, solution/, and tests/ bundles.',
      available: Boolean(latestRunId && taskCount > 0),
      formats: ['zip'],
      generatedAt: null,
      sizeBytes: null,
      sha256: null,
      unavailableReason:
        latestRunId && taskCount > 0
          ? null
          : 'No packaged tasks registered yet. Run a Phase 2 generation run first.',
      downloadUrl: latestRunId && taskCount > 0 ? `/api/generation/runs/${latestRunId}/download` : undefined,
    };

    const phase3Descriptors: EvidenceArtifactDescriptor[] = [];
    const compatStat = await this.storage.fileStat('evidence/harbor-compatibility.json');
    phase3Descriptors.push({
      id: 'harbor-compatibility',
      label: 'Harbor 0.25.0 Compatibility Report',
      category: 'PHASE_3_AVAILABLE',
      description: 'Live probe of installed Harbor CLI flags, version parity, and command templates.',
      available: compatStat.exists,
      formats: ['json'],
      generatedAt: compatStat.mtimeIso,
      sizeBytes: compatStat.sizeBytes,
      sha256: compatStat.sha256,
      unavailableReason: compatStat.exists ? null : 'Run `npm run harbor:check` or click Check Compatibility first.',
    });

    const collectionStat = await this.storage.fileStat('evidence/collection-manifest.json');
    phase3Descriptors.push({
      id: 'collection-manifest',
      label: 'Certified Benchmark Collection Manifest',
      category: 'PHASE_3_AVAILABLE',
      description: '5-task collection verification status, diversity matrix confirmation, and cryptographic digest.',
      available: collectionStat.exists,
      formats: ['json'],
      generatedAt: collectionStat.mtimeIso,
      sizeBytes: collectionStat.sizeBytes,
      sha256: collectionStat.sha256,
      unavailableReason: collectionStat.exists ? null : 'Run `npm run collection:check` to compute the current collection manifest.',
    });

    const passportDir = this.storage.resolveInWorkspace('evidence/passports');
    let passportCount = 0;
    if (fs.existsSync(passportDir)) {
      const dirs = await fsp.readdir(passportDir, { withFileTypes: true });
      for (const d of dirs) {
        if (d.isDirectory() && fs.existsSync(path.join(passportDir, d.name, 'quality_passport.json'))) {
          passportCount += 1;
        }
      }
    }
    phase3Descriptors.push({
      id: 'quality-passports',
      label: 'Task Quality Passports & Assessments',
      category: 'PHASE_3_AVAILABLE',
      description:
        passportCount > 0
          ? `${passportCount} cryptographically hashed Quality Passport / Assessment report(s) available.`
          : 'Cryptographically hashed certification passports combining NOP, Oracle, and mutation gates.',
      available: passportCount > 0,
      formats: ['json'],
      generatedAt: null,
      sizeBytes: null,
      sha256: null,
      unavailableReason:
        passportCount > 0
          ? null
          : 'No Quality Passports generated yet. Run validation or import external Harbor evidence.',
      downloadUrl: passportCount > 0 ? '/api/evidence/quality-passports/download?format=json' : undefined,
    });

    const mutationDir = this.storage.resolveInWorkspace('evidence/mutations');
    let mutCount = 0;
    if (fs.existsSync(mutationDir)) {
      const files = await fsp.readdir(mutationDir);
      mutCount = files.filter((f) => f.endsWith('-mutation.json') || f.endsWith('-constructed.json')).length;
    }
    phase3Descriptors.push({
      id: 'mutation-reports',
      label: 'AST Mutation Analysis Reports',
      category: 'PHASE_3_AVAILABLE',
      description:
        mutCount > 0
          ? `${mutCount} task mutation analysis report(s) (AST mutant diffs, kill matrices, requirement coverage).`
          : 'AST mutation analysis reports across the 9 mutation operators.',
      available: mutCount > 0,
      formats: ['json'],
      generatedAt: null,
      sizeBytes: null,
      sha256: null,
      unavailableReason: mutCount > 0 ? null : 'Run AST mutant construction or full validation first.',
      downloadUrl: mutCount > 0 ? '/api/evidence/mutation-reports/download?format=json' : undefined,
    });

    phase3Descriptors.push({
      id: 'technical-summary',
      label: 'Technical Benchmark Summary Report',
      category: 'PHASE_3_AVAILABLE',
      description: 'Consolidated JSON report aggregating baseline, generation runs, validation trials, mutations, and collection readiness.',
      available: true,
      formats: ['json'],
      generatedAt: new Date().toISOString(),
      sizeBytes: null,
      sha256: null,
      unavailableReason: null,
      downloadUrl: '/api/evidence/technical-summary/download?format=json',
    });

    const phase4Descriptors: EvidenceArtifactDescriptor[] = [
      {
        id: 'workspace-snapshot',
        label: 'Workspace Snapshot Archive (ZIP)',
        category: 'PHASE_4_AVAILABLE',
        description:
          'Portable workspace ZIP backup containing config/, analysis/, runs/, tasks/, and evidence/ with cryptographic SHA-256 manifest (excludes secrets and repository clones).',
        available: true,
        formats: ['zip'],
        generatedAt: null,
        sizeBytes: null,
        sha256: null,
        unavailableReason: null,
        downloadUrl: '/api/workspace/snapshot',
      },
    ];

    return [
      ...staticDescriptors,
      ...phase2RunDescriptors,
      batchPackageDescriptor,
      ...phase3Descriptors,
      ...phase4Descriptors,
    ];
  }

  public async getDownloadPayload(
    artifactId: string,
    format: 'json' | 'csv' = 'json',
  ): Promise<{
    filename: string;
    contentType: string;
    body: string;
    sha256: string;
  } | null> {
    if (artifactId === 'quality-passports') {
      const passportDir = this.storage.resolveInWorkspace('evidence/passports');
      if (!fs.existsSync(passportDir)) return null;
      const dirs = await fsp.readdir(passportDir, { withFileTypes: true });
      const items: unknown[] = [];
      for (const d of dirs) {
        if (!d.isDirectory()) continue;
        const p = await this.storage.readJson(`evidence/passports/${d.name}/quality_passport.json`);
        if (p) items.push(p);
      }
      if (items.length === 0) return null;
      const body = JSON.stringify({ count: items.length, passports: items }, null, 2) + '\n';
      return {
        filename: 'benchforge-quality-passports.json',
        contentType: 'application/json; charset=utf-8',
        body,
        sha256: sha256Hex(body),
      };
    }

    if (artifactId === 'mutation-reports') {
      const mutDir = this.storage.resolveInWorkspace('evidence/mutations');
      if (!fs.existsSync(mutDir)) return null;
      const files = (await fsp.readdir(mutDir)).filter((f) => f.endsWith('.json'));
      const reports: unknown[] = [];
      for (const f of files) {
        const parsed = await this.storage.readJson(`evidence/mutations/${f}`);
        if (parsed) reports.push(parsed);
      }
      if (reports.length === 0) return null;
      const body = JSON.stringify({ count: reports.length, reports }, null, 2) + '\n';
      return {
        filename: 'benchforge-mutation-reports.json',
        contentType: 'application/json; charset=utf-8',
        body,
        sha256: sha256Hex(body),
      };
    }

    if (artifactId === 'technical-summary') {
      const [baseline, env, compat, collection, readiness] = await Promise.all([
        this.storage.readJson('evidence/baseline-manifest.json'),
        this.storage.readJson('evidence/environment-diagnostics.json'),
        this.storage.readJson('evidence/harbor-compatibility.json'),
        this.storage.readJson('evidence/collection-manifest.json'),
        this.storage.readJson('evidence/release-readiness.json'),
      ]);
      const summary = {
        generatedAt: new Date().toISOString(),
        baseline,
        environment: env,
        harborCompatibility: compat,
        collection,
        releaseReadiness: readiness,
      };
      const body = JSON.stringify(summary, null, 2) + '\n';
      return {
        filename: 'benchforge-technical-summary.json',
        contentType: 'application/json; charset=utf-8',
        body,
        sha256: sha256Hex(body),
      };
    }

    let relPath: string | null = null;
    let supportsCsv = false;

    const staticDef = STATIC_ARTIFACTS.find((a) => a.id === artifactId);
    if (staticDef) {
      relPath = staticDef.relPath;
      supportsCsv = Boolean(staticDef.supportsCsv);
    } else if (artifactId === 'harbor-compatibility') {
      relPath = 'evidence/harbor-compatibility.json';
    } else if (artifactId === 'collection-manifest') {
      relPath = 'evidence/collection-manifest.json';
    } else {
      const latestRunId = await this.findLatestRunId();
      if (latestRunId) {
        if (artifactId === 'latest-generation-run') relPath = `runs/${latestRunId}/run-manifest.json`;
        else if (artifactId === 'latest-diversity-matrix') relPath = `runs/${latestRunId}/diversity-matrix.json`;
        else if (artifactId === 'latest-generation-summary') relPath = `runs/${latestRunId}/generation-summary.json`;
        else if (artifactId === 'latest-rejected-candidates') relPath = `runs/${latestRunId}/rejected-candidates.json`;
      }
    }

    if (!relPath) return null;

    const stat = await this.storage.fileStat(relPath);
    if (!stat.exists) return null;

    if (format === 'csv') {
      if (!supportsCsv) {
        throw new Error(`CSV export is not supported for ${artifactId}.`);
      }
      const csv = await this.activity.exportCsv();
      return {
        filename: `benchforge-${artifactId}.csv`,
        contentType: 'text/csv; charset=utf-8',
        body: csv,
        sha256: sha256Hex(csv),
      };
    }

    const jsonData = await this.storage.readJson<unknown>(relPath);
    const body = JSON.stringify(jsonData, null, 2) + '\n';
    return {
      filename: `benchforge-${artifactId}.json`,
      contentType: 'application/json; charset=utf-8',
      body,
      sha256: sha256Hex(body),
    };
  }
}
