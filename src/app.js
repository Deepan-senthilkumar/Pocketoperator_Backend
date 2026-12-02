import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { loadConfig } from './config/env.js';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';
import { requestLogger } from './middleware/request-logger.js';
import { createAgentRouter } from './routes/agent.routes.js';
import { createDevRouter } from './routes/dev.routes.js';
import { createHealthRouter } from './routes/health.routes.js';
import { createOrderRouter } from './routes/order.routes.js';
import { createProposalRouter } from './routes/proposal.routes.js';
import { createRunRouter } from './routes/run.routes.js';

export function createApp({ config = loadConfig(), providerOverride = null } = {}) {
  const app = express();

  app.disable('x-powered-by');
  app.use(helmet());
  app.use(cors());
  app.use(express.json({ limit: config.jsonBodyLimit }));
  app.use(requestLogger);

  app.use('/api/health', createHealthRouter({ config }));
  app.use('/api/agent', createAgentRouter({ config, providerOverride }));
  app.use('/api/proposals', createProposalRouter());
  app.use('/api/orders', createOrderRouter());
  app.use('/api/runs', createRunRouter());

  if (config.enableDevRoutes && config.nodeEnv !== 'production') {
    app.use('/api/dev', createDevRouter({ config }));
  }

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
