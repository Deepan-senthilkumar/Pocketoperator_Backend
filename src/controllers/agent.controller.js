import { runAgentChat } from '../agent/orchestrator.js';
import { resolveSessionId } from '../middleware/session-scope.js';

export function createAgentController({ config, providerOverride = null }) {
  return async (req, res) => {
    resolveSessionId(req, { required: false, allowBody: true });

    const { sessionId, message, requestId } = req.validatedBody;
    const data = await runAgentChat({
      sessionId,
      message,
      requestId,
      config,
      providerOverride,
    });

    res.status(200).json({
      success: true,
      data,
    });
  };
}
