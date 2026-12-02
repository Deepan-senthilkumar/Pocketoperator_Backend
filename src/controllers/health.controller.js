import { getDatabaseHealth } from '../config/database.js';

export function createHealthController({ config }) {
  return (_req, res) => {
    const db = getDatabaseHealth();
    const isHealthy = db.connected && db.transactionsSupported;
    const model =
      config.llmProvider === 'mock'
        ? 'mock-deterministic-v1'
        : config.geminiModel || 'unconfigured';

    res.status(db.connected ? 200 : 503).json({
      success: db.connected,
      data: {
        status: isHealthy ? 'ok' : 'degraded',
        sandbox: true,
        database: db,
        llm: {
          provider: config.llmProvider,
          model,
          isMock: config.llmProvider === 'mock',
        },
        devRoutesEnabled: config.enableDevRoutes,
        uptimeSeconds: Math.round(process.uptime()),
      },
    });
  };
}
