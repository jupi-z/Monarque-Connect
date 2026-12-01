import 'reflect-metadata';
import { setTimeout as delay } from 'node:timers/promises';
import { createEventWorkerApplication } from './event-worker.application.js';

const { application, worker } = await createEventWorkerApplication();
let stopping = false;
let activeBatch: Promise<number> | undefined;

async function stop(): Promise<void> {
  if (stopping) return;
  stopping = true;
  if (activeBatch) await activeBatch;
  await application.close();
}

process.once('SIGINT', () => void stop());
process.once('SIGTERM', () => void stop());

try {
  while (!stopping) {
    try {
      activeBatch = worker.processBatch();
      await activeBatch;
    } catch {
      console.error(JSON.stringify({ code: 'EVENT_WORKER_CYCLE_FAILED' }));
    } finally {
      activeBatch = undefined;
    }
    if (!stopping) await delay(1000);
  }
} finally {
  await stop();
}
