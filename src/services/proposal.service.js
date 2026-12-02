import { Proposal, Session } from '../models/index.js';
import { runInTransaction } from '../config/database.js';
import { AppError } from '../utils/errors.js';
import { createId } from '../utils/ids.js';
import { getMenuItemWithRestaurant, searchAvailableMenuItems } from './catalog.service.js';

export function serializeProposal(proposal) {
  if (!proposal) return null;
  return {
    id: proposal.proposalId,
    sessionId: proposal.sessionId,
    runId: proposal.runId,
    itemId: proposal.itemId,
    itemName: proposal.itemName,
    restaurantId: proposal.restaurantId,
    restaurantName: proposal.restaurantName,
    vegetarian: proposal.vegetarian,
    dietaryPreference: proposal.dietaryPreference,
    maximumBudget: proposal.maximumBudget,
    quantity: proposal.quantity,
    unitPrice: proposal.unitPrice,
    total: proposal.total,
    currency: proposal.currency,
    status: proposal.status,
    sandbox: proposal.sandbox,
    catalogVersion: proposal.catalogVersion,
    directionsRequested: proposal.directionsRequested,
    latitude: proposal.latitude,
    longitude: proposal.longitude,
    staleReason: proposal.staleReason ?? null,
    replacementProposalId: proposal.replacementProposalId ?? null,
    createdAt: proposal.createdAt,
    updatedAt: proposal.updatedAt,
  };
}

/**
 * Independently verifies catalogue truth, business rules, and cheapest tie-breaking
 * outside the LLM before creating a pending proposal inside a MongoDB transaction.
 */
export async function createPendingProposal({
  sessionId,
  runId,
  itemId,
  dietaryPreference,
  maximumBudget,
  mealQuery = null,
  directionsRequested = false,
}) {
  if (!dietaryPreference || !Number.isFinite(maximumBudget) || maximumBudget <= 0) {
    throw new AppError({
      statusCode: 400,
      code: 'MISSING_ORDER_CONSTRAINTS',
      message: 'Both dietaryPreference and a positive maximumBudget are required before preparing a proposal.',
    });
  }

  return runInTransaction(async (mongoSession) => {
    const item = await getMenuItemWithRestaurant(itemId, mongoSession);
    if (!item) {
      throw new AppError({
        statusCode: 404,
        code: 'ITEM_NOT_FOUND',
        message: `Catalogue item "${itemId}" does not exist.`,
      });
    }

    if (!item.available) {
      throw new AppError({
        statusCode: 409,
        code: 'ITEM_UNAVAILABLE',
        message: `Catalogue item "${item.itemName}" (${item.itemId}) is currently unavailable.`,
      });
    }

    const wantsVegetarian = dietaryPreference === 'vegetarian';
    if (item.vegetarian !== wantsVegetarian) {
      throw new AppError({
        statusCode: 400,
        code: 'DIETARY_MISMATCH',
        message: `Catalogue item "${item.itemName}" (${item.itemId}) does not match dietaryPreference "${dietaryPreference}".`,
      });
    }

    if (item.price > maximumBudget) {
      throw new AppError({
        statusCode: 400,
        code: 'BUDGET_EXCEEDED',
        message: `Catalogue item "${item.itemName}" costs ${item.price} INR, exceeding the maximum budget of ${maximumBudget} INR.`,
      });
    }

    const validMatches = await searchAvailableMenuItems(
      { dietaryPreference, maximumBudget, mealQuery },
      mongoSession,
    );
    if (validMatches.length === 0) {
      throw new AppError({
        statusCode: 409,
        code: 'NO_MATCHING_ITEMS',
        message: 'No available menu items match the dietary preference and budget.',
      });
    }

    const cheapest = validMatches[0];
    if (cheapest.itemId !== item.itemId) {
      throw new AppError({
        statusCode: 400,
        code: 'NOT_CHEAPEST_OPTION',
        message: `Business rule violation: "${cheapest.itemId}" (${cheapest.itemName}, ${cheapest.price} INR) is cheaper or precedes "${item.itemId}" by tie-breaking.`,
        details: { expectedItemId: cheapest.itemId, expectedPrice: cheapest.price },
      });
    }

    const proposalId = createId('prop');

    await Proposal.updateMany(
      { sessionId, status: 'pending' },
      {
        $set: {
          status: 'superseded',
          replacementProposalId: proposalId,
        },
      },
      { session: mongoSession },
    );

    const [created] = await Proposal.create(
      [
        {
          proposalId,
          sessionId,
          runId,
          itemId: item.itemId,
          restaurantId: item.restaurantId,
          itemName: item.itemName,
          restaurantName: item.restaurantName,
          vegetarian: item.vegetarian,
          dietaryPreference,
          maximumBudget,
          quantity: 1,
          unitPrice: item.price,
          total: item.price,
          currency: 'INR',
          sandbox: true,
          catalogVersion: item.version,
          latitude: item.latitude,
          longitude: item.longitude,
          directionsRequested: Boolean(directionsRequested),
          status: 'pending',
        },
      ],
      { session: mongoSession },
    );

    await Session.updateOne(
      { sessionId },
      {
        $set: {
          activeProposalId: proposalId,
          conversationState: 'awaiting_approval',
        },
      },
      { session: mongoSession, upsert: true },
    );

    return serializeProposal(created);
  });
}

export async function getProposalForSession(proposalId, sessionId) {
  const proposal = await Proposal.findOne({ proposalId }).lean();
  if (!proposal) {
    throw new AppError({
      statusCode: 404,
      code: 'PROPOSAL_NOT_FOUND',
      message: `Proposal "${proposalId}" was not found.`,
    });
  }
  if (proposal.sessionId !== sessionId) {
    throw new AppError({
      statusCode: 403,
      code: 'SESSION_MISMATCH',
      message: 'Proposal does not belong to the specified session.',
    });
  }
  return serializeProposal(proposal);
}

export async function cancelProposalForSession(proposalId, sessionId) {
  return runInTransaction(async (mongoSession) => {
    const proposal = await Proposal.findOne({ proposalId }).session(mongoSession);
    if (!proposal) {
      throw new AppError({
        statusCode: 404,
        code: 'PROPOSAL_NOT_FOUND',
        message: `Proposal "${proposalId}" was not found.`,
      });
    }
    if (proposal.sessionId !== sessionId) {
      throw new AppError({
        statusCode: 403,
        code: 'SESSION_MISMATCH',
        message: 'Proposal does not belong to the specified session.',
      });
    }
    if (proposal.status === 'confirmed') {
      throw new AppError({
        statusCode: 409,
        code: 'PROPOSAL_ALREADY_CONFIRMED',
        message: 'Confirmed proposals cannot be cancelled.',
      });
    }
    if (proposal.status === 'stale' || proposal.status === 'superseded') {
      throw new AppError({
        statusCode: 409,
        code: 'PROPOSAL_NOT_PENDING',
        message: `Proposal "${proposalId}" cannot be cancelled because it is "${proposal.status}".`,
      });
    }

    if (proposal.status === 'pending') {
      proposal.status = 'cancelled';
      await proposal.save({ session: mongoSession });
    }

    await Session.updateOne(
      { sessionId, activeProposalId: proposalId },
      {
        $set: {
          activeProposalId: null,
          conversationState: 'cancelled',
        },
      },
      { session: mongoSession },
    );

    return serializeProposal(proposal.toObject());
  });
}
