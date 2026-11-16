import { NestFactory } from '@nestjs/core';
import { AppModule } from '../dist/src/app.module.js';
import { DocumentStorageReconciliationService } from '../dist/src/documents/document-storage-reconciliation.service.js';

function parseArgs(args) {
  const options = {};
  for (const arg of args) {
    if (arg === '--apply') options.apply = true;
    else if (arg.startsWith('--older-than-hours=')) options.olderThanHours = Number(arg.slice('--older-than-hours='.length));
    else if (arg.startsWith('--max-objects=')) options.maxObjects = Number(arg.slice('--max-objects='.length));
    else throw new Error(`Unknown option: ${arg}`);
  }
  return options;
}

const app = await NestFactory.createApplicationContext(AppModule, { logger: false });
try {
  const service = app.get(DocumentStorageReconciliationService);
  const result = await service.reconcile(parseArgs(process.argv.slice(2)));
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  if (result.failures || !result.complete) process.exitCode = 2;
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : 'Document storage reconciliation failed'}\n`);
  process.exitCode = 1;
} finally {
  await app.close();
}
