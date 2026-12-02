import { loadConfig } from './config/env.js';
import {
  connectDatabase,
  disconnectDatabase,
  ensureDatabaseIndexes,
  isTransactionSupported,
} from './config/database.js';
import { ALL_MODELS } from './models/index.js';
import { createApp } from './app.js';
import { logger } from './utils/logger.js';

async function startServer() {
  const config = loadConfig({}, { validateGemini: true });

  await connectDatabase(config.mongodbUri);
  await ensureDatabaseIndexes(ALL_MODELS);

  if (!isTransactionSupported()) {
    logger.warn('db.replica_set_missing', {
      message:
        'Connected MongoDB instance does not advertise a replica set. Multi-document transactions require MongoDB Atlas or a local replica set.',
    });
  }

  const app = createApp({ config });
  const server = app.listen(config.port, () => {
    logger.info('server.started', {
      port: config.port,
      nodeEnv: config.nodeEnv,
      llmProvider: config.llmProvider,
      llmModel:
        config.llmProvider === 'mock'
          ? 'mock-deterministic-v1'
          : config.geminiModel,
      devRoutesEnabled: config.enableDevRoutes,
    });
  });

  const shutdown = async (signal) => {
    logger.info('server.shutting_down', { signal });
    server.close(async () => {
      await disconnectDatabase();
      process.exit(0);
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

startServer().catch(async (err) => {
  logger.error('server.startup_failed', {
    code: err?.code || 'STARTUP_ERROR',
    message: err?.message || 'Failed to start server.',
  });
  await disconnectDatabase().catch(() => {});
  process.exit(1);
});
