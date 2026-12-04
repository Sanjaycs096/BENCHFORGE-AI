import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FactoryConfigService } from '../src/core/config/FactoryConfigService.ts';
import { EvidenceManager } from '../src/core/evidence/EvidenceManager.ts';
import { ActivityLogger } from '../src/core/logging/ActivityLogger.ts';
import { AtomicStorage } from '../src/core/storage/AtomicStorage.ts';

const tempDirs: string[] = [];

async function makeTempWorkspace(): Promise<AtomicStorage> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'bf-store-'));
  tempDirs.push(dir);
  const storage = new AtomicStorage(dir);
  await storage.ensureWorkspaceDirs();
  return storage;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    await fsp.rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Persistence, Activity Logging & Evidence Exports', () => {
  it('persists settings and generation configuration across service restarts', async () => {
    const storage = await makeTempWorkspace();
    const config1 = new FactoryConfigService(storage);
    await config1.updateSettings({ apiRequestBudget: 250, geminiModel: 'gemini-3.1-flash-lite' });
    await config1.updateGenerationConfig({ targetTaskCount: 5, randomSeed: 99 });

    const config2 = new FactoryConfigService(new AtomicStorage(storage.paths.root));
    const loadedSettings = await config2.getSettings();
    const loadedGen = await config2.getGenerationConfig();

    expect(loadedSettings.apiRequestBudget).toBe(250);
    expect(loadedSettings.geminiModel).toBe('gemini-3.1-flash-lite');
    expect(loadedGen.randomSeed).toBe(99);
    expect(loadedGen.featureDevelopmentOnly).toBe(true);
    await expect(
      config2.updateGenerationConfig({ featureDevelopmentOnly: false }),
    ).rejects.toThrow(/prohibited/i);
  });

  it('records, filters, paginates, and exports activity events and evidence artifacts', async () => {
    const storage = await makeTempWorkspace();
    const logger = new ActivityLogger(storage);
    const evidence = new EvidenceManager(storage, logger);

    await logger.log({
      operation: 'repo.resolve',
      component: 'REPOSITORY',
      severity: 'INFO',
      status: 'PASSED',
      durationMs: 120,
      message: 'Resolved 8.1.8',
    });
    await logger.log({
      operation: 'gemini.test',
      component: 'GEMINI',
      severity: 'ERROR',
      status: 'FAILED',
      durationMs: 50,
      message: 'Missing key',
      errorMessage: 'GEMINI_API_KEY missing',
    });

    const errPage = await logger.query({ severity: 'ERROR', page: 1, pageSize: 10 });
    expect(errPage.total).toBe(1);
    expect(errPage.items[0].component).toBe('GEMINI');

    const jsonDownload = await evidence.getDownloadPayload('activity-log', 'json');
    expect(jsonDownload).not.toBeNull();
    expect(jsonDownload!.filename).toBe('benchforge-activity-log.json');

    const csvDownload = await evidence.getDownloadPayload('activity-log', 'csv');
    expect(csvDownload).not.toBeNull();
    expect(csvDownload!.body).toContain('repo.resolve');

    const missing = await evidence.getDownloadPayload('baseline-manifest', 'json');
    expect(missing).toBeNull();

    const futureLocked = await evidence.getDownloadPayload('quality-passports', 'json');
    expect(futureLocked).toBeNull();
  });
});
