import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import mongoose from 'mongoose';
import {
  connectDatabase,
  disconnectDatabase,
  ensureDatabaseIndexes,
} from '../../src/config/database.js';
import { ALL_MODELS } from '../../src/models/index.js';

const WINDOWS_DEFAULT_MONGOD = 'C:\\Program Files\\MongoDB\\Server\\8.2\\bin\\mongod.exe';

async function findMongodBinary() {
  if (process.env.MONGOD_PATH) {
    return process.env.MONGOD_PATH;
  }
  try {
    await fs.access(WINDOWS_DEFAULT_MONGOD);
    return WINDOWS_DEFAULT_MONGOD;
  } catch {
    return 'mongod';
  }
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : null;
      server.close(() => resolve(port));
    });
  });
}

async function waitForPortOpen(port, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      await new Promise((resolve, reject) => {
        const socket = net.createConnection({ port, host: '127.0.0.1' }, () => {
          socket.end();
          resolve();
        });
        socket.on('error', reject);
      });
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 150));
    }
  }
  throw new Error(`Timed out waiting for mongod on port ${port}`);
}

async function initiateReplicaSet(port) {
  const { MongoClient } = mongoose.mongo;
  const adminClient = new MongoClient(`mongodb://127.0.0.1:${port}/admin`, {
    directConnection: true,
    serverSelectionTimeoutMS: 10000,
  });

  await adminClient.connect();
  try {
    const adminDb = adminClient.db('admin');
    try {
      await adminDb.command({
        replSetInitiate: {
          _id: 'rs0',
          members: [{ _id: 0, host: `127.0.0.1:${port}` }],
        },
      });
    } catch (err) {
      if (!/already initialized/i.test(err.message)) {
        throw err;
      }
    }

    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
      const hello = await adminDb.command({ hello: 1 });
      if (hello.isWritablePrimary && hello.setName === 'rs0') {
        return;
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    throw new Error('Timed out waiting for single-node replica set to elect primary');
  } finally {
    await adminClient.close();
  }
}

export async function startMongoTestEnvironment() {
  if (process.env.TEST_MONGODB_URI) {
    await connectDatabase(process.env.TEST_MONGODB_URI);
    await ensureDatabaseIndexes(ALL_MODELS);
    return {
      uri: process.env.TEST_MONGODB_URI,
      async restartConnection() {
        await disconnectDatabase();
        await connectDatabase(process.env.TEST_MONGODB_URI);
        await ensureDatabaseIndexes(ALL_MODELS);
      },
      async stop() {
        await disconnectDatabase();
      },
    };
  }

  const mongodBin = await findMongodBinary();
  const port = await getFreePort();
  const dbDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pocket-op-rs-'));

  const child = spawn(
    mongodBin,
    [
      '--port',
      String(port),
      '--dbpath',
      dbDir,
      '--replSet',
      'rs0',
      '--bind_ip',
      '127.0.0.1',
      '--quiet',
    ],
    {
      stdio: 'ignore',
      windowsHide: true,
    },
  );

  let exitedEarly = false;
  let exitError = null;
  child.on('error', (err) => {
    exitedEarly = true;
    exitError = err;
  });
  child.on('exit', (code) => {
    if (code !== null && code !== 0) {
      exitedEarly = true;
      exitError = new Error(`mongod exited with code ${code}`);
    }
  });

  try {
    await waitForPortOpen(port);
    if (exitedEarly) {
      throw exitError || new Error('mongod exited unexpectedly');
    }
    await initiateReplicaSet(port);

    const uri = `mongodb://127.0.0.1:${port}/pocket_operator_test?replicaSet=rs0`;
    await connectDatabase(uri);
    await ensureDatabaseIndexes(ALL_MODELS);

    return {
      uri,
      async restartConnection() {
        await disconnectDatabase();
        await connectDatabase(uri);
        await ensureDatabaseIndexes(ALL_MODELS);
      },
      async stop() {
        await disconnectDatabase();
        if (!child.killed) {
          child.kill('SIGTERM');
          await new Promise((resolve) => {
            const timer = setTimeout(() => {
              try {
                child.kill('SIGKILL');
              } catch {
                // ignore
              }
              resolve();
            }, 3000);
            child.once('exit', () => {
              clearTimeout(timer);
              resolve();
            });
          });
        }
        await fs.rm(dbDir, { recursive: true, force: true }).catch(() => {});
      },
    };
  } catch (err) {
    try {
      child.kill('SIGKILL');
    } catch {
      // ignore
    }
    await fs.rm(dbDir, { recursive: true, force: true }).catch(() => {});
    throw err;
  }
}
