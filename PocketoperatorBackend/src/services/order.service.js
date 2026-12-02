import { MenuItem, Order, Proposal, Session } from '../models/index.js';
import { runInTransaction } from '../config/database.js';
import { AppError } from '../utils/errors.js';
import { createId } from '../utils/ids.js';
import { getMenuItemWithRestaurant, searchAvailableMenuItems } from './catalog.service.js';
import { serializeProposal } from './proposal.service.js';

export function serializeOrder(order) {
  if (!order) return null;
  return {
    id: order.orderId,
    proposalId: order.proposalId,
    sessionId: order.sessionId,
    runId: order.runId,
    itemId: order.itemId,
    itemName: order.itemName,
    restaurantId: order.restaurantId,
    restaurantName: order.restaurantName,
    vegetarian: order.vegetarian,
    quantity: order.quantity,
    unitPrice: order.unitPrice,
    total: order.total,
    currency: order.currency,
    sandbox: order.sandbox,
    status: order.status,
    idempotencyKey: order.idempotencyKey,
    latitude: order.latitude,
    longitude: order.longitude,
    directionsRequested: order.directionsRequested,
    confirmedAt: order.confirmedAt,
    createdAt: order.createdAt,
  };
}

export function buildDirectionsAction(order) {
  if (!order) return null;
  return {
    type: 'open_directions',
    orderId: order.orderId ?? order.id,
    restaurantName: order.restaurantName,
    latitude: order.latitude,
    longitude: order.longitude,
  };
}

function detectStaleReason(proposal, currentItem, lang = 'en') {
  if (!currentItem) {
    if (lang === 'ta') return `"${proposal.itemName}" இப்போது மெனுவில் இல்லை.`;
    if (lang === 'tanglish') return `"${proposal.itemName}" ippo menu-la illa.`;
    return 'The proposed menu item is no longer in the catalogue.';
  }
  if (!currentItem.available) {
    if (lang === 'ta') return `"${proposal.itemName}" உறுதிப்படுத்துவதற்கு முன் கிடைக்கவில்லை.`;
    if (lang === 'tanglish') return `"${proposal.itemName}" confirm panrathukku munnadi unavailable aayiduchu.`;
    return `"${proposal.itemName}" became unavailable before confirmation.`;
  }
  if (currentItem.price !== proposal.unitPrice) {
    if (lang === 'ta') return `"${proposal.itemName}" விலை ₹${proposal.unitPrice} இலிருந்து ₹${currentItem.price} ஆக மாறியுள்ளது.`;
    if (lang === 'tanglish') return `"${proposal.itemName}" price ₹${proposal.unitPrice}-la irundhu ₹${currentItem.price}-ku maariduchu.`;
    return `Price for "${proposal.itemName}" changed from ${proposal.unitPrice} INR to ${currentItem.price} INR.`;
  }
  const wantsVegetarian = proposal.dietaryPreference === 'vegetarian';
  if (currentItem.vegetarian !== wantsVegetarian) {
    if (lang === 'ta') return `"${proposal.itemName}" உணவு வகை மாற்றப்பட்டுள்ளது.`;
    if (lang === 'tanglish') return `"${proposal.itemName}" dietary details maariduchu.`;
    return `Dietary classification for "${proposal.itemName}" changed.`;
  }
  if (currentItem.price > proposal.maximumBudget) {
    if (lang === 'ta') return `தற்போதைய விலை (₹${currentItem.price}) உங்கள் பட்ஜெட்டை (₹${proposal.maximumBudget}) விட அதிகம்.`;
    if (lang === 'tanglish') return `Ippo price (₹${currentItem.price}) unga budget (₹${proposal.maximumBudget}) vida athigam.`;
    return `Current price (${currentItem.price} INR) exceeds your budget (${proposal.maximumBudget} INR).`;
  }
  if (currentItem.version !== proposal.catalogVersion) {
    if (lang === 'ta') return `"${proposal.itemName}" விவரம் மாற்றப்பட்டுள்ளது.`;
    if (lang === 'tanglish') return `"${proposal.itemName}" details maariduchu.`;
    return `Catalogue entry for "${proposal.itemName}" changed since the proposal was prepared.`;
  }
  return null;
}

async function resolveDuplicateConfirmation({ proposalId, sessionId, idempotencyKey }) {
  const byKey = await Order.findOne({ sessionId, idempotencyKey }).lean();
  if (byKey) {
    if (byKey.proposalId !== proposalId) {
      throw new AppError({
        statusCode: 409,
        code: 'IDEMPOTENCY_CONFLICT',
        message: 'This idempotencyKey was already used for a different proposal.',
      });
    }
    return {
      order: serializeOrder(byKey),
      deviceAction: buildDirectionsAction(byKey),
      autoLaunchDirections: Boolean(byKey.directionsRequested),
      idempotentReplay: true,
    };
  }

  const byProposal = await Order.findOne({ proposalId }).lean();
  if (byProposal) {
    throw new AppError({
      statusCode: 409,
      code: 'PROPOSAL_ALREADY_CONFIRMED',
      message: `Proposal "${proposalId}" has already been confirmed with a different idempotencyKey.`,
      details: {
        existingOrder: serializeOrder(byProposal),
      },
    });
  }

  return null;
}

/**
 * Confirms an explicitly approved pending proposal inside a MongoDB transaction.
 * Re-checks catalogue freshness with version verification, enforces idempotency,
 * and marks invalidated proposals as stale while creating a fresh replacement when possible.
 */
export async function confirmProposalOrder({ proposalId, sessionId, idempotencyKey }) {
  let txResult;
  try {
    txResult = await runInTransaction(async (mongoSession) => {
      const existingByKey = await Order.findOne({ sessionId, idempotencyKey })
        .session(mongoSession)
        .lean();

      if (existingByKey) {
        if (existingByKey.proposalId !== proposalId) {
          throw new AppError({
            statusCode: 409,
            code: 'IDEMPOTENCY_CONFLICT',
            message: 'This idempotencyKey was already used for a different proposal.',
          });
        }
        return {
          outcome: 'confirmed',
          idempotentReplay: true,
          order: serializeOrder(existingByKey),
          deviceAction: buildDirectionsAction(existingByKey),
          autoLaunchDirections: Boolean(existingByKey.directionsRequested),
        };
      }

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

      const existingByProposal = await Order.findOne({ proposalId })
        .session(mongoSession)
        .lean();
      if (existingByProposal) {
        if (existingByProposal.idempotencyKey === idempotencyKey) {
          return {
            outcome: 'confirmed',
            idempotentReplay: true,
            order: serializeOrder(existingByProposal),
            deviceAction: buildDirectionsAction(existingByProposal),
            autoLaunchDirections: Boolean(existingByProposal.directionsRequested),
          };
        }
        throw new AppError({
          statusCode: 409,
          code: 'PROPOSAL_ALREADY_CONFIRMED',
          message: `Proposal "${proposalId}" has already been confirmed.`,
          details: {
            existingOrder: serializeOrder(existingByProposal),
          },
        });
      }

      if (proposal.status !== 'pending') {
        throw new AppError({
          statusCode: 409,
          code: 'PROPOSAL_NOT_PENDING',
          message: `Proposal "${proposalId}" cannot be confirmed because its status is "${proposal.status}".`,
          details: {
            status: proposal.status,
            replacementProposalId: proposal.replacementProposalId ?? null,
          },
        });
      }

      // Perform a version-matched touch on MenuItem inside the transaction so concurrent
      // catalogue updates trigger a WiredTiger write conflict and retry with the latest state.
      const versionLock = await MenuItem.updateOne(
        { catalogId: proposal.itemId, version: proposal.catalogVersion },
        { $set: { updatedAt: new Date() } },
        { session: mongoSession },
      );

      const sessionDoc = await Session.findOne({ sessionId }).session(mongoSession).lean();
      const lang = sessionDoc?.preferredLanguage || 'en';
      const currentItem = await getMenuItemWithRestaurant(proposal.itemId, mongoSession);
      const staleReason =
        versionLock.matchedCount === 0
          ? detectStaleReason(proposal, currentItem, lang) ||
            (lang === 'ta'
              ? `"${proposal.itemName}" விவரம் மாற்றப்பட்டுள்ளது.`
              : lang === 'tanglish'
                ? `"${proposal.itemName}" details maariduchu.`
                : `Catalogue entry for "${proposal.itemName}" changed since the proposal was prepared.`)
          : detectStaleReason(proposal, currentItem, lang);

      if (staleReason) {
        const matches = await searchAvailableMenuItems(
          {
            dietaryPreference: proposal.dietaryPreference,
            maximumBudget: proposal.maximumBudget,
          },
          mongoSession,
        );

        let replacementProposal = null;
        let replacementId = null;

        if (matches.length > 0) {
          const cheapest = matches[0];
          replacementId = createId('prop');
          const [createdReplacement] = await Proposal.create(
            [
              {
                proposalId: replacementId,
                sessionId,
                runId: proposal.runId,
                itemId: cheapest.itemId,
                restaurantId: cheapest.restaurantId,
                itemName: cheapest.itemName,
                restaurantName: cheapest.restaurantName,
                vegetarian: cheapest.vegetarian,
                dietaryPreference: proposal.dietaryPreference,
                maximumBudget: proposal.maximumBudget,
                quantity: 1,
                unitPrice: cheapest.price,
                total: cheapest.price,
                currency: 'INR',
                sandbox: true,
                catalogVersion: cheapest.version,
                latitude: cheapest.latitude,
                longitude: cheapest.longitude,
                directionsRequested: proposal.directionsRequested,
                status: 'pending',
              },
            ],
            { session: mongoSession },
          );
          replacementProposal = serializeProposal(createdReplacement);
        }

        proposal.status = 'stale';
        proposal.staleReason = staleReason;
        proposal.replacementProposalId = replacementId;
        await proposal.save({ session: mongoSession });

        await Session.updateOne(
          { sessionId },
          {
            $set: {
              activeProposalId: replacementId,
              conversationState: replacementId ? 'awaiting_approval' : 'idle',
            },
          },
          { session: mongoSession, upsert: true },
        );

        return {
          outcome: 'stale',
          lang,
          staleReason,
          originalProposal: serializeProposal(proposal.toObject()),
          replacementProposal,
        };
      }

      const claimedProposal = await Proposal.findOneAndUpdate(
        { proposalId, status: 'pending' },
        { $set: { status: 'confirmed' } },
        { session: mongoSession, returnDocument: 'after' },
      );

      if (!claimedProposal) {
        throw new AppError({
          statusCode: 409,
          code: 'PROPOSAL_NOT_PENDING',
          message: `Proposal "${proposalId}" is no longer pending confirmation.`,
        });
      }

      const confirmedAt = new Date();
      const orderId = createId('ord');
      const [createdOrder] = await Order.create(
        [
          {
            orderId,
            proposalId: claimedProposal.proposalId,
            sessionId,
            runId: claimedProposal.runId,
            itemId: claimedProposal.itemId,
            restaurantId: claimedProposal.restaurantId,
            itemName: claimedProposal.itemName,
            restaurantName: claimedProposal.restaurantName,
            vegetarian: claimedProposal.vegetarian,
            quantity: 1,
            unitPrice: claimedProposal.unitPrice,
            total: claimedProposal.total,
            currency: 'INR',
            sandbox: true,
            status: 'sandbox_order_saved',
            idempotencyKey,
            latitude: claimedProposal.latitude,
            longitude: claimedProposal.longitude,
            directionsRequested: claimedProposal.directionsRequested,
            confirmedAt,
          },
        ],
        { session: mongoSession },
      );

      await Session.updateOne(
        { sessionId },
        {
          $set: {
            activeProposalId: null,
            conversationState: 'completed',
          },
        },
        { session: mongoSession, upsert: true },
      );

      const serializedOrder = serializeOrder(createdOrder);
      return {
        outcome: 'confirmed',
        idempotentReplay: false,
        order: serializedOrder,
        deviceAction: buildDirectionsAction(serializedOrder),
        autoLaunchDirections: Boolean(createdOrder.directionsRequested),
      };
    });
  } catch (err) {
    if (err?.code === 11000) {
      const recovered = await resolveDuplicateConfirmation({
        proposalId,
        sessionId,
        idempotencyKey,
      });
      if (recovered) {
        return recovered;
      }
    }
    throw err;
  }

  if (txResult.outcome === 'stale') {
    const lang = txResult.lang || 'en';
    const alternativeNote = txResult.replacementProposal
      ? lang === 'ta'
        ? `மாற்றாக "${txResult.replacementProposal.itemName}" (₹${txResult.replacementProposal.total}) தயாராக உள்ளது; உறுதிப்படுத்த Confirm அழுத்தவும்.`
        : lang === 'tanglish'
          ? `Alternative-ah "${txResult.replacementProposal.itemName}" (₹${txResult.replacementProposal.total}) ready pannirukkom; confirm panna Confirm tap pannunga.`
          : `Prepared replacement proposal "${txResult.replacementProposal.itemName}" for ${txResult.replacementProposal.total} INR; explicit approval is required.`
      : lang === 'ta'
        ? 'உங்கள் விருப்பத்திற்கும் பட்ஜெட்டுக்கும் ஏற்ற வேறு உணவுகள் தற்போது இல்லை.'
        : lang === 'tanglish'
          ? 'Unga dietary preference matrum budget-ku vera meals ippo illa.'
          : 'No other available menu items match your dietary preference and budget.';

    throw new AppError({
      statusCode: 409,
      code: 'STALE_PROPOSAL',
      message: `${txResult.staleReason} ${alternativeNote}`,
      retryable: false,
      details: {
        staleReason: txResult.staleReason,
        originalProposal: txResult.originalProposal,
        replacementProposal: txResult.replacementProposal,
      },
    });
  }

  return {
    idempotentReplay: txResult.idempotentReplay,
    order: txResult.order,
    deviceAction: txResult.deviceAction,
    autoLaunchDirections: txResult.autoLaunchDirections,
  };
}

export async function listOrdersForSession(sessionId, limit = 50) {
  const orders = await Order.find({ sessionId })
    .sort({ confirmedAt: -1, createdAt: -1 })
    .limit(limit)
    .lean();
  return orders.map(serializeOrder);
}

export async function getLastOrderForSession(sessionId) {
  const order = await Order.findOne({ sessionId })
    .sort({ confirmedAt: -1, createdAt: -1 })
    .lean();
  return serializeOrder(order);
}
