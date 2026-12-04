import fs from 'node:fs';
import path from 'node:path';
import {
  APPROVED_REPOSITORY,
  AVAILABLE_GEMINI_MODELS,
  SCHEMA_VERSION,
} from '../../shared/constants/index.ts';
import { assertValidContract } from '../../shared/schemas/index.ts';
import type {
  ApplicationSettings,
  GenerationConfig,
  RepositoryConfig,
} from '../../shared/types/index.ts';
import { AtomicStorage } from '../storage/AtomicStorage.ts';

interface RawFactoryConfig {
  schemaVersion: string;
  workspaceDir: string;
  approvedRepository: {
    owner: string;
    name: string;
    url: string;
    cloneUrl: string;
    defaultBranch: string;
    expectedTestRunner: string;
  };
  gemini: {
    defaultModel: string;
    fallbackModel?: string | null;
    maxConcurrentRequests?: number;
    requestTimeoutMs: number;
    maxRetries: number;
    requestBudget: number;
    tokenBudget: number;
  };
  generationDefaults: {
    targetTaskCount: number;
    featureDevelopmentOnly: boolean;
    maxCandidateAttempts: number;
    maxRepairAttempts: number;
    randomSeed: number;
    diversityThreshold: number;
    mutationScoreThreshold: number;
  };
  validationDefaults?: {
    validationTimeoutMs: number;
    harborBuildTimeoutMs: number;
    mutationBudget: number;
    mutationScoreThreshold: number;
    repairBudget: number;
    reproducibilityCount: number;
    qualityThreshold: number;
    maxValidationConcurrency: number;
    allowAlternativeImplementationCheck: boolean;
  };
}

const SECRET_PATTERNS = [
  /AIza[0-9A-Za-z_-]{20,}/g,
  /ghp_[0-9A-Za-z]{20,}/g,
  /github_pat_[0-9A-Za-z_]{20,}/g,
  /sk-[0-9A-Za-z_-]{20,}/g,
  /Bearer\s+[0-9A-Za-z._-]+/gi,
];

const PLACEHOLDER_SECRET_REGEXES = [
  /^MY_/i,
  /^YOUR_/i,
  /^REPLACE_/i,
  /^CHANGEME/i,
  /^EXAMPLE/i,
  /^<.*>$/,
  /^TODO/i,
  /^PLACEHOLDER/i,
];

export function isConfiguredSecretValue(value: string | undefined | null): boolean {
  if (!value) return false;
  const trimmed = value.trim();
  if (trimmed.length < 8) return false;
  if (trimmed === 'MY_GEMINI_API_KEY' || trimmed === 'MY_GITHUB_TOKEN' || trimmed === 'MY_APP_URL') {
    return false;
  }
  return !PLACEHOLDER_SECRET_REGEXES.some((re) => re.test(trimmed));
}

export function redactSecrets(input: string): string {
  let out = input;
  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern, '[REDACTED]');
  }
  const envSecrets = [process.env.GEMINI_API_KEY, process.env.GITHUB_TOKEN].filter(
    (v): v is string => isConfiguredSecretValue(v) && (v?.trim().length ?? 0) > 6,
  );
  for (const secret of envSecrets) {
    out = out.split(secret).join('[REDACTED]');
  }
  return out;
}

export function assertApprovedRepositoryUrl(candidateUrl: string): void {
  const normalized = candidateUrl.trim().replace(/\.git$/i, '').replace(/\/+$/, '');
  if (normalized !== APPROVED_REPOSITORY.url) {
    throw new Error(
      `Repository URL rejected by allowlist policy. Only ${APPROVED_REPOSITORY.url} is approved for this hackathon challenge.`,
    );
  }
}

export class FactoryConfigService {
  private readonly storage: AtomicStorage;
  private readonly baseConfig: RawFactoryConfig;

  constructor(storage: AtomicStorage, configFilePath?: string) {
    this.storage = storage;
    const resolvedConfigPath =
      configFilePath ?? path.resolve(process.cwd(), 'config', 'factory.config.json');
    const raw = fs.readFileSync(resolvedConfigPath, 'utf8');
    this.baseConfig = JSON.parse(raw) as RawFactoryConfig;
  }

  public getDefaultSettings(): ApplicationSettings {
    const envModel = process.env.GEMINI_MODEL?.trim();
    const validModelIds = AVAILABLE_GEMINI_MODELS.map((m) => m.id) as readonly string[];
    const initialModel =
      envModel && validModelIds.includes(envModel)
        ? envModel
        : this.baseConfig.gemini.defaultModel;
    const valDefaults = this.baseConfig.validationDefaults;

    return {
      schemaVersion: SCHEMA_VERSION,
      geminiModel: initialModel,
      fallbackGeminiModel: this.baseConfig.gemini.fallbackModel ?? null,
      maxConcurrentGeminiRequests: this.baseConfig.gemini.maxConcurrentRequests ?? 2,
      apiRequestBudget: this.baseConfig.gemini.requestBudget,
      tokenBudget: this.baseConfig.gemini.tokenBudget,
      requestTimeoutMs: this.baseConfig.gemini.requestTimeoutMs,
      maxRetries: this.baseConfig.gemini.maxRetries,
      workspacePath: this.storage.paths.root,
      approvedRepositoryUrl: APPROVED_REPOSITORY.url,
      validationTimeoutMs: valDefaults?.validationTimeoutMs ?? 300_000,
      harborBuildTimeoutMs: valDefaults?.harborBuildTimeoutMs ?? 600_000,
      mutationBudget: valDefaults?.mutationBudget ?? 8,
      mutationScoreThreshold:
        valDefaults?.mutationScoreThreshold ?? this.baseConfig.generationDefaults.mutationScoreThreshold ?? 0.8,
      repairBudget: valDefaults?.repairBudget ?? this.baseConfig.generationDefaults.maxRepairAttempts ?? 2,
      reproducibilityCount: valDefaults?.reproducibilityCount ?? 2,
      qualityThreshold: valDefaults?.qualityThreshold ?? 85,
      maxValidationConcurrency: valDefaults?.maxValidationConcurrency ?? 1,
      allowAlternativeImplementationCheck: valDefaults?.allowAlternativeImplementationCheck ?? true,
      updatedAt: new Date().toISOString(),
    };
  }

  public async getSettings(): Promise<ApplicationSettings> {
    const saved = await this.storage.readJson<Partial<ApplicationSettings>>('config/settings.json');
    if (saved) {
      const normalized: ApplicationSettings = {
        ...this.getDefaultSettings(),
        ...saved,
        fallbackGeminiModel: saved.fallbackGeminiModel ?? null,
        maxConcurrentGeminiRequests: saved.maxConcurrentGeminiRequests ?? this.baseConfig.gemini.maxConcurrentRequests ?? 2,
        workspacePath: this.storage.paths.root,
        approvedRepositoryUrl: APPROVED_REPOSITORY.url,
      };
      assertValidContract('ApplicationSettings', normalized);
      return normalized;
    }
    const defaults = this.getDefaultSettings();
    assertValidContract('ApplicationSettings', defaults);
    await this.storage.writeJsonAtomic('config/settings.json', defaults);
    return defaults;
  }

  public async updateSettings(
    patch: Partial<
      Pick<
        ApplicationSettings,
        | 'geminiModel'
        | 'fallbackGeminiModel'
        | 'maxConcurrentGeminiRequests'
        | 'apiRequestBudget'
        | 'tokenBudget'
        | 'requestTimeoutMs'
        | 'maxRetries'
        | 'validationTimeoutMs'
        | 'harborBuildTimeoutMs'
        | 'mutationBudget'
        | 'mutationScoreThreshold'
        | 'repairBudget'
        | 'reproducibilityCount'
        | 'qualityThreshold'
        | 'maxValidationConcurrency'
        | 'allowAlternativeImplementationCheck'
      >
    >,
  ): Promise<ApplicationSettings> {
    const current = await this.getSettings();
    const normalizedFallback =
      patch.fallbackGeminiModel === undefined
        ? current.fallbackGeminiModel
        : patch.fallbackGeminiModel && patch.fallbackGeminiModel.trim().length > 0
          ? patch.fallbackGeminiModel.trim()
          : null;

    const next: ApplicationSettings = {
      ...current,
      ...patch,
      fallbackGeminiModel: normalizedFallback,
      approvedRepositoryUrl: APPROVED_REPOSITORY.url,
      workspacePath: this.storage.paths.root,
      updatedAt: new Date().toISOString(),
    };
    assertValidContract('ApplicationSettings', next);
    await this.storage.writeJsonAtomic('config/settings.json', next);

    const genCfg = await this.getGenerationConfig();
    if (
      genCfg.aiModel !== next.geminiModel ||
      genCfg.fallbackModel !== next.fallbackGeminiModel ||
      genCfg.maxConcurrentGeminiRequests !== next.maxConcurrentGeminiRequests ||
      genCfg.apiRequestBudget !== next.apiRequestBudget ||
      genCfg.tokenBudget !== next.tokenBudget ||
      genCfg.mutationScoreThreshold !== next.mutationScoreThreshold ||
      genCfg.mutationBudget !== next.mutationBudget ||
      genCfg.reproducibilityCount !== next.reproducibilityCount ||
      genCfg.qualityThreshold !== next.qualityThreshold ||
      genCfg.validationTimeoutMs !== next.validationTimeoutMs ||
      genCfg.maxValidationConcurrency !== next.maxValidationConcurrency ||
      genCfg.allowAlternativeImplementationCheck !== next.allowAlternativeImplementationCheck
    ) {
      await this.updateGenerationConfig({
        aiModel: next.geminiModel,
        fallbackModel: next.fallbackGeminiModel,
        maxConcurrentGeminiRequests: next.maxConcurrentGeminiRequests,
        apiRequestBudget: next.apiRequestBudget,
        tokenBudget: next.tokenBudget,
        mutationScoreThreshold: next.mutationScoreThreshold,
        mutationBudget: next.mutationBudget,
        reproducibilityCount: next.reproducibilityCount,
        qualityThreshold: next.qualityThreshold,
        validationTimeoutMs: next.validationTimeoutMs,
        maxValidationConcurrency: next.maxValidationConcurrency,
        allowAlternativeImplementationCheck: next.allowAlternativeImplementationCheck,
      });
    }

    return next;
  }

  public async resetSettings(): Promise<ApplicationSettings> {
    const defaults = this.getDefaultSettings();
    assertValidContract('ApplicationSettings', defaults);
    await this.storage.writeJsonAtomic('config/settings.json', defaults);
    return defaults;
  }

  public getDefaultGenerationConfig(
    aiModel?: string,
    fallbackModel?: string | null,
    maxConcurrentGeminiRequests?: number,
  ): GenerationConfig {
    const valDefaults = this.baseConfig.validationDefaults;
    return {
      schemaVersion: SCHEMA_VERSION,
      targetTaskCount: this.baseConfig.generationDefaults.targetTaskCount,
      featureDevelopmentOnly: true,
      aiModel: aiModel ?? this.baseConfig.gemini.defaultModel,
      fallbackModel: fallbackModel ?? this.baseConfig.gemini.fallbackModel ?? null,
      maxConcurrentGeminiRequests:
        maxConcurrentGeminiRequests ?? this.baseConfig.gemini.maxConcurrentRequests ?? 2,
      maxCandidateAttempts: this.baseConfig.generationDefaults.maxCandidateAttempts,
      maxRepairAttempts: this.baseConfig.generationDefaults.maxRepairAttempts,
      apiRequestBudget: this.baseConfig.gemini.requestBudget,
      tokenBudget: this.baseConfig.gemini.tokenBudget,
      randomSeed: this.baseConfig.generationDefaults.randomSeed,
      diversityThreshold: this.baseConfig.generationDefaults.diversityThreshold,
      mutationScoreThreshold:
        valDefaults?.mutationScoreThreshold ?? this.baseConfig.generationDefaults.mutationScoreThreshold,
      mutationBudget: valDefaults?.mutationBudget ?? 8,
      reproducibilityCount: valDefaults?.reproducibilityCount ?? 2,
      qualityThreshold: valDefaults?.qualityThreshold ?? 85,
      validationTimeoutMs: valDefaults?.validationTimeoutMs ?? 300_000,
      maxValidationConcurrency: valDefaults?.maxValidationConcurrency ?? 1,
      allowAlternativeImplementationCheck: valDefaults?.allowAlternativeImplementationCheck ?? true,
      updatedAt: new Date().toISOString(),
    };
  }

  public async getGenerationConfig(): Promise<GenerationConfig> {
    const saved = await this.storage.readJson<Partial<GenerationConfig>>('config/generation.json');
    if (saved) {
      const settings = await this.getSettings();
      const normalized: GenerationConfig = {
        ...this.getDefaultGenerationConfig(
          settings.geminiModel,
          settings.fallbackGeminiModel,
          settings.maxConcurrentGeminiRequests,
        ),
        ...saved,
        featureDevelopmentOnly: true,
      };
      assertValidContract('GenerationConfig', normalized);
      return normalized;
    }
    const settings = await this.getSettings();
    const defaults = this.getDefaultGenerationConfig(
      settings.geminiModel,
      settings.fallbackGeminiModel,
      settings.maxConcurrentGeminiRequests,
    );
    assertValidContract('GenerationConfig', defaults);
    await this.storage.writeJsonAtomic('config/generation.json', defaults);
    return defaults;
  }

  public async updateGenerationConfig(
    patch: Partial<Omit<GenerationConfig, 'schemaVersion' | 'updatedAt'>>,
  ): Promise<GenerationConfig> {
    const current = await this.getGenerationConfig();
    if (patch.featureDevelopmentOnly === false) {
      throw new Error(
        'Bug-fixing or non-feature task modes are prohibited by the Coding Task Factory challenge constraints.',
      );
    }
    const next: GenerationConfig = {
      ...current,
      ...patch,
      featureDevelopmentOnly: true,
      schemaVersion: SCHEMA_VERSION,
      updatedAt: new Date().toISOString(),
    };
    assertValidContract('GenerationConfig', next);
    await this.storage.writeJsonAtomic('config/generation.json', next);
    return next;
  }

  public async getRepositoryConfig(): Promise<RepositoryConfig> {
    const saved = await this.storage.readJson<RepositoryConfig>('config/repository.json');
    if (saved) {
      return saved;
    }
    const initial: RepositoryConfig = {
      schemaVersion: SCHEMA_VERSION,
      owner: APPROVED_REPOSITORY.owner,
      name: APPROVED_REPOSITORY.name,
      url: APPROVED_REPOSITORY.url,
      cloneUrl: APPROVED_REPOSITORY.cloneUrl,
      defaultBranch: APPROVED_REPOSITORY.defaultBranch,
      expectedTestRunner: APPROVED_REPOSITORY.expectedTestRunner,
      selectedReleaseTag: null,
      pinnedCommitSha: null,
    };
    assertValidContract('RepositoryConfig', initial);
    await this.storage.writeJsonAtomic('config/repository.json', initial);
    return initial;
  }

  public async saveRepositoryConfig(
    patch: Partial<Pick<RepositoryConfig, 'selectedReleaseTag' | 'pinnedCommitSha' | 'defaultBranch'>>,
  ): Promise<RepositoryConfig> {
    const current = await this.getRepositoryConfig();
    const next: RepositoryConfig = {
      ...current,
      ...patch,
    };
    assertValidContract('RepositoryConfig', next);
    await this.storage.writeJsonAtomic('config/repository.json', next);
    return next;
  }
}
