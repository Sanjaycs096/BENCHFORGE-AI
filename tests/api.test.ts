import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createBenchforgeServices } from '../src/core/BenchforgeContainer.ts';
import { createApp } from '../src/server/app.ts';

const tempDirs: string[] = [];

afterEach(async () => {
  delete process.env.APP_URL;
  delete process.env.BENCHFORGE_ALLOW_LOCAL_EXECUTION;
  while (tempDirs.length > 0) {
    await fsp.rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

async function startTestServer() {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'bf-api-'));
  tempDirs.push(dir);
  const services = createBenchforgeServices({ workspaceRoot: dir });
  const { app } = createApp(services);

  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Unexpected server address');
  }
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return { server, baseUrl };
}

describe('HTTP Backend API Endpoints & Security Policies', () => {
  it('serves /api/health, /api/tasks, /api/generation/config, and rejects cross-origin PUT', async () => {
    const { server, baseUrl } = await startTestServer();
    try {
      const healthRes = await fetch(`${baseUrl}/api/health`);
      expect(healthRes.status).toBe(200);
      const healthJson = (await healthRes.json()) as { ok: boolean; data: { phase: string } };
      expect(healthJson.ok).toBe(true);
      expect(healthJson.data.phase).toBe('PHASE_4');

      const tasksRes = await fetch(`${baseUrl}/api/tasks`);
      expect(tasksRes.status).toBe(200);
      const tasksJson = (await tasksRes.json()) as { data: unknown[] };
      expect(tasksJson.data).toEqual([]);

      // Cross-origin state-changing request must be blocked
      const crossOrigin = await fetch(`${baseUrl}/api/generation/config`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://malicious.example.com',
        },
        body: JSON.stringify({ targetTaskCount: 5 }),
      });
      expect(crossOrigin.status).toBe(403);

      // Same-origin / loopback PUT persists config
      const updateRes = await fetch(`${baseUrl}/api/generation/config`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetTaskCount: 5, randomSeed: 777 }),
      });
      expect(updateRes.status).toBe(200);
      const updated = (await updateRes.json()) as { data: { randomSeed: number } };
      expect(updated.data.randomSeed).toBe(777);
    } finally {
      server.close();
    }
  });

  it('disables privileged local preparation in hosted preview mode', async () => {
    process.env.APP_URL = 'https://ais-dev-example.run.app';
    const { server, baseUrl } = await startTestServer();
    try {
      const res = await fetch(`${baseUrl}/api/repository/prepare`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      expect(res.status).toBe(501);
      const body = (await res.json()) as { ok: boolean; error: { code: string } };
      expect(body.ok).toBe(false);
      expect(body.error.code).toBe('LOCAL_EXECUTION_DISABLED_IN_HOSTED_PREVIEW');
    } finally {
      server.close();
    }
  });

  it('returns clean 412 NO_TASKS_TO_VALIDATE on POST /api/validation/runs when workspace/tasks is empty', async () => {
    const { server, baseUrl } = await startTestServer();
    try {
      const res = await fetch(`${baseUrl}/api/validation/runs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ awaitCompletion: true }),
      });
      expect(res.status).toBe(412);
      const body = (await res.json()) as { ok: boolean; error: { code: string; message: string } };
      expect(body.ok).toBe(false);
      expect(body.error.code).toBe('NO_TASKS_TO_VALIDATE');
    } finally {
      server.close();
    }
  });
});

