import { confirmProposalOrder } from '../../services/order.service.js';
import { AppError } from '../../utils/errors.js';
import { confirmOrderArgsSchema } from '../tool-schemas.js';

/**
 * Privileged backend confirmation operation.
 * NEVER exposed to LLM function calling; only callable through the authorized
 * REST confirmation route after explicit user approval.
 */
export const confirmOrderTool = {
  name: 'confirm_order',
  exposedToLlm: false,
  schema: confirmOrderArgsSchema,
  async execute() {
    throw new AppError({
      statusCode: 403,
      code: 'PRIVILEGED_TOOL_FORBIDDEN',
      message: 'confirm_order cannot be invoked by the LLM agent; explicit user approval via the confirmation API is required.',
    });
  },
};

export async function executePrivilegedConfirmOrder(input) {
  const parsed = confirmOrderArgsSchema.safeParse(input);
  if (!parsed.success) {
    throw new AppError({
      statusCode: 400,
      code: 'VALIDATION_ERROR',
      message: 'Invalid confirmation parameters.',
      details: { issues: parsed.error.issues },
    });
  }
  return confirmProposalOrder(parsed.data);
}
