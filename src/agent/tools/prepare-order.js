import { createPendingProposal } from '../../services/proposal.service.js';
import { AppError } from '../../utils/errors.js';
import { prepareOrderArgsSchema } from '../tool-schemas.js';

export const prepareOrderTool = {
  name: 'prepare_order',
  exposedToLlm: true,
  schema: prepareOrderArgsSchema,
  async execute(args, context) {
    if (!context.hasSearchedMenu || !context.searchConstraints) {
      throw new AppError({
        statusCode: 400,
        code: 'SEARCH_REQUIRED_FIRST',
        message: 'You must call search_menu with dietaryPreference and maximumBudget before calling prepare_order.',
      });
    }

    const proposal = await createPendingProposal({
      sessionId: context.sessionId,
      runId: context.runId,
      itemId: args.itemId,
      dietaryPreference: context.searchConstraints.dietaryPreference,
      maximumBudget: context.searchConstraints.maximumBudget,
      mealQuery: context.searchConstraints.mealQuery ?? null,
      directionsRequested: Boolean(context.directionsRequested),
    });

    context.preparedProposal = proposal;

    return {
      proposalCreated: true,
      orderCreated: false,
      requiresExplicitUserApproval: true,
      proposal,
    };
  },
};
