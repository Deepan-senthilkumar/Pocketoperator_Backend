import { loadConfig } from '../src/config/env.js';
import { connectDatabase, disconnectDatabase, ensureDatabaseIndexes } from '../src/config/database.js';
import { ALL_MODELS } from '../src/models/index.js';
import { seedCatalog } from '../src/services/catalog.service.js';

async function main() {
  const config = loadConfig();
  await connectDatabase(config.mongodbUri);
  await ensureDatabaseIndexes(ALL_MODELS);

  const result = await seedCatalog(config.catalogPath);
  console.log(
    JSON.stringify(
      {
        status: 'seeded',
        catalogPath: config.catalogPath,
        ...result,
      },
      null,
      2,
    ),
  );
}

try {
  await main();
} catch (err) {
  console.error('Seed failed:', err.message);
  process.exitCode = 1;
} finally {
  await disconnectDatabase();
}
