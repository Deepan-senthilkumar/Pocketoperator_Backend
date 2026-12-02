import { loadConfig } from '../src/config/env.js';
import { connectDatabase, disconnectDatabase, ensureDatabaseIndexes } from '../src/config/database.js';
import { ALL_MODELS } from '../src/models/index.js';
import { fullDevReset, resetCatalog } from '../src/services/catalog.service.js';

async function main() {
  const args = new Set(process.argv.slice(2));
  const isFullReset = args.has('--full');
  const confirmedDestructive = args.has('--confirm-destructive');

  if (isFullReset && !confirmedDestructive) {
    console.error(
      'Refusing destructive full reset without --confirm-destructive. Run `npm run reset` to restore the catalogue safely while preserving orders, or pass `-- --full --confirm-destructive` to clear all collections.',
    );
    process.exitCode = 1;
    return;
  }

  const config = loadConfig();
  await connectDatabase(config.mongodbUri);
  await ensureDatabaseIndexes(ALL_MODELS);

  const result = isFullReset
    ? await fullDevReset(config.catalogPath)
    : await resetCatalog(config.catalogPath);

  console.log(
    JSON.stringify(
      {
        status: isFullReset ? 'full_dev_reset_complete' : 'catalog_reset_complete',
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
  console.error('Reset failed:', err.message);
  process.exitCode = 1;
} finally {
  await disconnectDatabase();
}
