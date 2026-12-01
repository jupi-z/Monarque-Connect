import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module.js';
import { EventWorker } from './event-worker.js';

export async function createEventWorkerApplication() {
  const application = await NestFactory.createApplicationContext(AppModule, { logger: false });
  return { application, worker: application.get(EventWorker) };
}
