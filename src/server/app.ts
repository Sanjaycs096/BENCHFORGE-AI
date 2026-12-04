import express, { type Express } from 'express';
import { createBenchforgeServices, type BenchforgeServices } from '../core/BenchforgeContainer.ts';
import { safeErrorHandler, validateOriginMiddleware } from './middleware/security.ts';
import { createApiRouter } from './routes/api.ts';

export function createApp(customServices?: BenchforgeServices): {
  app: Express;
  services: BenchforgeServices;
} {
  const services = customServices ?? createBenchforgeServices();
  const app = express();

  app.disable('x-powered-by');
  app.use((req, res, next) => {
    if (req.path === '/api/evidence/import') {
      next();
      return;
    }
    express.json({ limit: '256kb' })(req, res, next);
  });
  app.use('/api', validateOriginMiddleware);
  app.use('/api', createApiRouter(services));
  app.use(safeErrorHandler);

  return { app, services };
}
