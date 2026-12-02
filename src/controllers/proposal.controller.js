import { executePrivilegedConfirmOrder } from '../agent/tools/confirm-order.js';
import { resolveSessionId } from '../middleware/session-scope.js';
import {
  cancelProposalForSession,
  getProposalForSession,
} from '../services/proposal.service.js';

export function createProposalController() {
  return {
    async getById(req, res) {
      const proposal = await getProposalForSession(req.params.id, req.sessionId);
      res.status(200).json({
        success: true,
        data: { proposal },
      });
    },

    async confirm(req, res) {
      resolveSessionId(req, { required: true, allowBody: true });
      const { sessionId, idempotencyKey } = req.validatedBody;
      const result = await executePrivilegedConfirmOrder({
        proposalId: req.params.id,
        sessionId,
        idempotencyKey,
      });
      res.status(200).json({
        success: true,
        data: result,
      });
    },

    async cancel(req, res) {
      const sessionId = resolveSessionId(req, { required: true, allowBody: true });
      const proposal = await cancelProposalForSession(req.params.id, sessionId);
      res.status(200).json({
        success: true,
        data: { proposal },
      });
    },
  };
}
