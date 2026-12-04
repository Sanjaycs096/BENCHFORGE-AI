import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { createApp } from './src/server/app.ts';

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

async function bootstrap(): Promise<void> {
  const { app, services } = createApp();
  await services.storage.ensureWorkspaceDirs();

  await services.activity.log({
    operation: 'server.startup',
    component: 'SYSTEM',
    status: 'PASSED',
    message: `BENCHFORGE AI server started (${IS_PROD ? 'production' : 'development'}, policy=${services.policy.runtimeEnvironment}).`,
  });

  if (IS_PROD) {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir, { index: false }));
    app.use((_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(500).send('Production build missing. Run npm run build first.');
      }
    });
  } else {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`BENCHFORGE AI listening on http://0.0.0.0:${PORT} (${services.policy.runtimeEnvironment})`);
  });
}

bootstrap().catch((err) => {
  console.error('Failed to start BENCHFORGE AI server:', err);
  process.exit(1);
});
