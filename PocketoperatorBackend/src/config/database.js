import mongoose from 'mongoose';
import { AppError } from '../utils/errors.js';
import { logger } from '../utils/logger.js';

let supportsTransactions = false;

export async function detectTransactionSupport() {
  if (mongoose.connection.readyState !== 1 || !mongoose.connection.db) {
    supportsTransactions = false;
    return false;
  }
  try {
    const hello = await mongoose.connection.db.admin().command({ hello: 1 });
    supportsTransactions = Boolean(hello.setName || hello.msg === 'isdbgrid');
    return supportsTransactions;
  } catch {
    supportsTransactions = false;
    return false;
  }
}

export function isTransactionSupported() {
  return supportsTransactions;
}

export function assertTransactionSupport() {
  if (!supportsTransactions) {
    throw new AppError({
      statusCode: 503,
      code: 'DATABASE_TRANSACTION_UNSUPPORTED',
      message:
        'MongoDB multi-document transactions require a replica set or MongoDB Atlas cluster. Configure a replica set (e.g. ?replicaSet=rs0) and restart.',
      retryable: false,
    });
  }
}

export async function connectDatabase(mongodbUri, { serverSelectionTimeoutMS = 5000 } = {}) {
  if (mongoose.connection.readyState === 1) {
    await detectTransactionSupport();
    return mongoose.connection;
  }

  await mongoose.connect(mongodbUri, {
    serverSelectionTimeoutMS,
  });

  const txSupported = await detectTransactionSupport();
  logger.info('db.connected', {
    database: mongoose.connection.name,
    transactionsSupported: txSupported,
  });

  return mongoose.connection;
}

export async function ensureDatabaseIndexes(models) {
  await Promise.all(models.map((model) => model.createIndexes()));
}

export async function runInTransaction(work) {
  if (!supportsTransactions) {
    return work(undefined);
  }
  const session = await mongoose.startSession();
  let result;
  try {
    await session.withTransaction(
      async () => {
        result = await work(session);
      },
      {
        readConcern: { level: 'snapshot' },
        writeConcern: { w: 'majority' },
      },
    );
    return result;
  } finally {
    await session.endSession();
  }
}

export async function disconnectDatabase() {
  supportsTransactions = false;
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}

export function getDatabaseHealth() {
  const states = ['disconnected', 'connected', 'connecting', 'disconnecting'];
  const state = states[mongoose.connection.readyState] || 'unknown';
  return {
    connected: mongoose.connection.readyState === 1,
    state,
    transactionsSupported: supportsTransactions,
  };
}
