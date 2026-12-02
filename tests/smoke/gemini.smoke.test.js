import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import { fullDevReset } from '../../src/services/catalog.service.js';
import { startMongoTestEnvironment } from '../helpers/mongo-test-env.js';

const envConfig = loadConfig();
const hasGeminiCredentials = Boolean(
  envConfig.geminiApiKey &&
    envConfig.geminiApiKey.trim() &&
    envConfig.geminiModel &&
    envConfig.geminiModel.trim() &&
    envConfig.geminiModel.trim() !== 'GEMINI_API_KEY',
);

test(
  'Real Gemini function-calling smoke test (requires GEMINI_API_KEY and GEMINI_MODEL)',
  {
    skip: !hasGeminiCredentials
      ? 'Skipped: set GEMINI_API_KEY and GEMINI_MODEL to run real Gemini smoke tests.'
      : false,
  },
  async () => {
    const mongoEnv = await startMongoTestEnvironment();
    try {
      const config = loadConfig(
        {
          NODE_ENV: 'test',
          MONGODB_URI: mongoEnv.uri,
          LLM_PROVIDER: 'gemini',
          ENABLE_DEV_ROUTES: 'true',
        },
        { validateGemini: true },
      );

      await fullDevReset(config.catalogPath);
      const app = createApp({ config });

      const chatRes = await request(app)
        .post('/api/agent/chat')
        .send({
          sessionId: 'sess-gemini-smoke',
          requestId: 'req-gemini-smoke-1',
          message:
            'Find me the cheapest vegetarian lunch for no more than 200 rupees and prepare an order.',
        });

      assert.equal(chatRes.status, 200);
      assert.equal(chatRes.body.data.meta.isMock, false);
      assert.equal(chatRes.body.data.meta.provider, 'gemini');
      assert.equal(chatRes.body.data.type, 'proposal');
      assert.equal(chatRes.body.data.proposal.itemId, 'm4');
      assert.equal(chatRes.body.data.proposal.total, 160);
      assert.equal(chatRes.body.data.proposal.status, 'pending');

      const traceRes = await request(app)
        .get(`/api/runs/${chatRes.body.data.runId}`)
        .set('X-Session-Id', 'sess-gemini-smoke');

      assert.equal(traceRes.status, 200);
      const toolNames = traceRes.body.data.trace.toolLogs.map((t) => t.toolName);
      assert.ok(toolNames.includes('search_menu'));
      assert.ok(toolNames.includes('prepare_order'));
    } finally {
      await mongoEnv.stop();
    }
  },
);
