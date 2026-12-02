import fs from 'node:fs/promises';
import { z } from 'zod';
import { Restaurant, MenuItem, Proposal, Order, Session, AgentRun, ToolLog } from '../models/index.js';
import { AppError } from '../utils/errors.js';
import { sanitizeCatalogText } from '../utils/sanitize.js';

const catalogFileSchema = z.object({
  schema_version: z.number().int().positive(),
  currency: z.literal('INR'),
  restaurants: z
    .array(
      z.object({
        id: z.string().trim().min(1),
        name: z.string().trim().min(1),
        latitude: z.number().finite().min(-90).max(90),
        longitude: z.number().finite().min(-180).max(180),
      }),
    )
    .min(1),
  items: z
    .array(
      z.object({
        id: z.string().trim().min(1),
        restaurant_id: z.string().trim().min(1),
        name: z.string().trim().min(1),
        vegetarian: z.boolean(),
        price: z.number().finite().positive(),
        available: z.boolean(),
        description: z.string().default(''),
      }),
    )
    .min(1),
});

export async function loadCatalogSeedFile(catalogPath) {
  let rawText;
  try {
    rawText = await fs.readFile(catalogPath, 'utf8');
  } catch (err) {
    throw new AppError({
      statusCode: 500,
      code: 'CATALOG_FILE_READ_ERROR',
      message: `Unable to read catalog seed file at ${catalogPath}.`,
      cause: err,
    });
  }

  let json;
  try {
    json = JSON.parse(rawText);
  } catch (err) {
    throw new AppError({
      statusCode: 500,
      code: 'CATALOG_FILE_PARSE_ERROR',
      message: 'Catalog seed file contains invalid JSON.',
      cause: err,
    });
  }

  const parsed = catalogFileSchema.safeParse(json);
  if (!parsed.success) {
    throw new AppError({
      statusCode: 500,
      code: 'CATALOG_SCHEMA_ERROR',
      message: 'Catalog seed file failed schema validation.',
      details: { issues: parsed.error.issues },
    });
  }

  const restaurantIds = new Set(parsed.data.restaurants.map((r) => r.id));
  for (const item of parsed.data.items) {
    if (!restaurantIds.has(item.restaurant_id)) {
      throw new AppError({
        statusCode: 500,
        code: 'CATALOG_REFERENTIAL_ERROR',
        message: `Menu item "${item.id}" references unknown restaurant "${item.restaurant_id}".`,
      });
    }
  }

  return parsed.data;
}

/**
 * Safely seeds restaurants and menu items from catalog.json without duplicating records
 * or clobbering already-existing items when repeated.
 */
export async function seedCatalog(catalogPath) {
  const seed = await loadCatalogSeedFile(catalogPath);

  let restaurantsInserted = 0;
  let itemsInserted = 0;

  for (const r of seed.restaurants) {
    const res = await Restaurant.updateOne(
      { catalogId: r.id },
      {
        $setOnInsert: {
          catalogId: r.id,
          name: r.name,
          latitude: r.latitude,
          longitude: r.longitude,
        },
      },
      { upsert: true },
    );
    if (res.upsertedCount > 0) {
      restaurantsInserted += 1;
    }
  }

  for (const item of seed.items) {
    const res = await MenuItem.updateOne(
      { catalogId: item.id },
      {
        $setOnInsert: {
          catalogId: item.id,
          restaurantId: item.restaurant_id,
          name: item.name,
          vegetarian: item.vegetarian,
          price: item.price,
          available: item.available,
          description: item.description,
          version: 1,
        },
      },
      { upsert: true },
    );
    if (res.upsertedCount > 0) {
      itemsInserted += 1;
    }
  }

  return {
    restaurantsTotal: seed.restaurants.length,
    itemsTotal: seed.items.length,
    restaurantsInserted,
    itemsInserted,
  };
}

/**
 * Restores restaurants and menu items to exact catalog.json seed values and increments
 * version on changed items, while preserving confirmed orders, proposals, sessions, and traces.
 */
export async function resetCatalog(catalogPath) {
  const seed = await loadCatalogSeedFile(catalogPath);
  const seedRestaurantIds = seed.restaurants.map((r) => r.id);
  const seedItemIds = seed.items.map((i) => i.id);

  await Restaurant.deleteMany({ catalogId: { $nin: seedRestaurantIds } });
  await MenuItem.deleteMany({ catalogId: { $nin: seedItemIds } });

  for (const r of seed.restaurants) {
    await Restaurant.updateOne(
      { catalogId: r.id },
      {
        $set: {
          name: r.name,
          latitude: r.latitude,
          longitude: r.longitude,
        },
        $setOnInsert: {
          catalogId: r.id,
        },
      },
      { upsert: true },
    );
  }

  let itemsUpdated = 0;
  for (const item of seed.items) {
    const existing = await MenuItem.findOne({ catalogId: item.id }).lean();
    if (!existing) {
      await MenuItem.create({
        catalogId: item.id,
        restaurantId: item.restaurant_id,
        name: item.name,
        vegetarian: item.vegetarian,
        price: item.price,
        available: item.available,
        description: item.description,
        version: 1,
      });
      itemsUpdated += 1;
    } else {
      await MenuItem.updateOne(
        { catalogId: item.id },
        {
          $set: {
            restaurantId: item.restaurant_id,
            name: item.name,
            vegetarian: item.vegetarian,
            price: item.price,
            available: item.available,
            description: item.description,
          },
          $inc: { version: 1 },
        },
      );
      itemsUpdated += 1;
    }
  }

  return {
    restaurantsRestored: seed.restaurants.length,
    itemsRestored: itemsUpdated,
    ordersPreserved: true,
  };
}

/**
 * Destructive development reset that removes all orders, proposals, sessions, and run logs,
 * then restores fresh version=1 seed data. Requires explicit invocation.
 */
export async function fullDevReset(catalogPath) {
  await Promise.all([
    Order.deleteMany({}),
    Proposal.deleteMany({}),
    Session.deleteMany({}),
    AgentRun.deleteMany({}),
    ToolLog.deleteMany({}),
    MenuItem.deleteMany({}),
    Restaurant.deleteMany({}),
  ]);

  const seeded = await seedCatalog(catalogPath);
  return {
    ...seeded,
    ordersCleared: true,
    proposalsCleared: true,
    sessionsCleared: true,
    tracesCleared: true,
  };
}

function formatCatalogItem(item, restaurant) {
  return {
    itemId: item.catalogId,
    restaurantId: item.restaurantId,
    itemName: sanitizeCatalogText(item.name, 160),
    restaurantName: restaurant ? sanitizeCatalogText(restaurant.name, 160) : 'Unknown Restaurant',
    vegetarian: Boolean(item.vegetarian),
    price: item.price,
    currency: 'INR',
    available: Boolean(item.available),
    description: sanitizeCatalogText(item.description, 240),
    version: item.version,
    latitude: restaurant ? restaurant.latitude : null,
    longitude: restaurant ? restaurant.longitude : null,
  };
}

export function matchesMealQuery(itemName, mealQuery) {
  if (!mealQuery || typeof mealQuery !== 'string' || !mealQuery.trim()) {
    return true;
  }
  const normalizedQuery = mealQuery.trim().toLowerCase().replace(/\s+/g, ' ');
  const normalizedName = String(itemName || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (normalizedName.includes(normalizedQuery)) {
    return true;
  }
  const tokens = normalizedQuery
    .split(' ')
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
  if (tokens.length === 0) return true;
  return tokens.every((token) => normalizedName.includes(token));
}

/**
 * Searches available menu items matching exact dietary preference, inclusive budget,
 * and optional mealQuery, sorted by ascending price and then ascending catalogue item ID.
 */
export async function searchAvailableMenuItems(
  { dietaryPreference, maximumBudget, mealQuery = null },
  session = null,
) {
  const vegetarianOnly = dietaryPreference === 'vegetarian';

  const query = MenuItem.find({
    available: true,
    vegetarian: vegetarianOnly,
    price: { $lte: maximumBudget },
  })
    .sort({ price: 1, catalogId: 1 })
    .lean();

  if (session) {
    query.session(session);
  }

  const rawItems = await query;
  const items = mealQuery
    ? rawItems.filter((item) => matchesMealQuery(item.name, mealQuery))
    : rawItems;

  if (items.length === 0) {
    return [];
  }

  const restaurantIds = [...new Set(items.map((item) => item.restaurantId))];
  const restaurantQuery = Restaurant.find({ catalogId: { $in: restaurantIds } }).lean();
  if (session) {
    restaurantQuery.session(session);
  }
  const restaurants = await restaurantQuery;
  const restaurantMap = new Map(restaurants.map((r) => [r.catalogId, r]));

  return items.map((item) => formatCatalogItem(item, restaurantMap.get(item.restaurantId)));
}

/**
 * Explains why an explicit mealQuery returned zero available in-budget matches
 * so the agent never silently substitutes an unrelated meal.
 */
export async function diagnoseZeroMealMatches(
  { dietaryPreference, maximumBudget, mealQuery },
  session = null,
) {
  if (!mealQuery) {
    return { unavailableMatches: [], overBudgetMatches: [], dietMismatchMatches: [] };
  }
  const vegetarianOnly = dietaryPreference === 'vegetarian';
  const allQuery = MenuItem.find({}).sort({ price: 1, catalogId: 1 }).lean();
  if (session) {
    allQuery.session(session);
  }
  const allItems = await allQuery;
  const matchingByName = allItems.filter((item) => matchesMealQuery(item.name, mealQuery));

  const summarize = (item) => ({
    itemId: item.catalogId,
    itemName: item.name,
    vegetarian: item.vegetarian,
    price: item.price,
    available: item.available,
  });

  return {
    unavailableMatches: matchingByName
      .filter((item) => item.vegetarian === vegetarianOnly && !item.available)
      .map(summarize),
    overBudgetMatches: matchingByName
      .filter((item) => item.vegetarian === vegetarianOnly && item.available && item.price > maximumBudget)
      .map(summarize),
    dietMismatchMatches: matchingByName
      .filter((item) => item.vegetarian !== vegetarianOnly)
      .map(summarize),
  };
}

export async function getMenuItemWithRestaurant(itemId, session = null) {
  const itemQuery = MenuItem.findOne({ catalogId: itemId }).lean();
  if (session) {
    itemQuery.session(session);
  }
  const item = await itemQuery;
  if (!item) {
    return null;
  }

  const restaurantQuery = Restaurant.findOne({ catalogId: item.restaurantId }).lean();
  if (session) {
    restaurantQuery.session(session);
  }
  const restaurant = await restaurantQuery;
  if (!restaurant) {
    throw new AppError({
      statusCode: 500,
      code: 'CATALOG_REFERENTIAL_ERROR',
      message: `Restaurant "${item.restaurantId}" for item "${itemId}" was not found.`,
    });
  }

  return formatCatalogItem(item, restaurant);
}

/**
 * Updates price and/or availability of a menu item for development testing,
 * incrementing the catalogue version on every update.
 */
export async function updateMenuItemForDev(itemId, updates) {
  const setFields = {};
  if (typeof updates.available === 'boolean') {
    setFields.available = updates.available;
  }
  if (typeof updates.price === 'number') {
    setFields.price = updates.price;
  }

  const updated = await MenuItem.findOneAndUpdate(
    { catalogId: itemId },
    {
      $set: setFields,
      $inc: { version: 1 },
    },
    { returnDocument: 'after' },
  ).lean();

  if (!updated) {
    throw new AppError({
      statusCode: 404,
      code: 'ITEM_NOT_FOUND',
      message: `Menu item "${itemId}" was not found.`,
      retryable: false,
    });
  }

  const restaurant = await Restaurant.findOne({ catalogId: updated.restaurantId }).lean();
  return formatCatalogItem(updated, restaurant);
}
