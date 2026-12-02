import fs from 'node:fs/promises';
import path from 'node:path';
import { loadConfig } from '../src/config/env.js';
import { connectDatabase, disconnectDatabase } from '../src/config/database.js';
import { AgentRun, Order, Proposal } from '../src/models/index.js';
import { getRunTraceForSession } from '../src/services/trace.service.js';
import { serializeOrder } from '../src/services/order.service.js';
import { serializeProposal } from '../src/services/proposal.service.js';

function parseArgs(argv) {
  let runId = null;
  let outPath = null;
  let latest = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--latest') {
      latest = true;
    } else if (arg === '--out' && argv[i + 1]) {
      outPath = argv[i + 1];
      i += 1;
    } else if (!arg.startsWith('-') && !runId) {
      runId = arg;
    }
  }
  return { runId, outPath, latest };
}

async function main() {
  const { runId: requestedRunId, outPath, latest } = parseArgs(process.argv.slice(2));
  if (!requestedRunId && !latest) {
    console.error('Usage: npm run trace:export -- <RUN_ID> [--out <path.json>] | --latest');
    process.exitCode = 1;
    return;
  }

  const config = loadConfig();
  await connectDatabase(config.mongodbUri);

  let targetRunId = requestedRunId;
  if (!targetRunId && latest) {
    const latestRun = await AgentRun.findOne({}).sort({ startedAt: -1 }).lean();
    if (!latestRun) {
      throw new Error('No agent runs exist in the database.');
    }
    targetRunId = latestRun.runId;
  }

  const trace = await getRunTraceForSession(targetRunId, null);
  const relatedProposals = await Proposal.find({ runId: targetRunId })
    .sort({ createdAt: 1 })
    .lean();
  const relatedOrders = await Order.find({ runId: targetRunId })
    .sort({ confirmedAt: 1 })
    .lean();

  const exportPayload = {
    exportedAt: new Date().toISOString(),
    trace,
    relatedProposals: relatedProposals.map(serializeProposal),
    relatedOrders: relatedOrders.map(serializeOrder),
  };

  const jsonOutput = JSON.stringify(exportPayload, null, 2);

  if (outPath) {
    const resolved = path.resolve(process.cwd(), outPath);
    await fs.mkdir(path.dirname(resolved), { recursive: true });
    await fs.writeFile(resolved, `${jsonOutput}\n`, 'utf8');
    console.error(`Exported trace ${targetRunId} to ${resolved}`);
  } else {
    console.log(jsonOutput);
  }
}

try {
  await main();
} catch (err) {
  console.error('Trace export failed:', err.message);
  process.exitCode = 1;
} finally {
  await disconnectDatabase();
}
