import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { EventModule } from '../events/event.module.js';
import { TenancyModule } from '../tenancy/tenancy.module.js';
import { EntitlementsModule } from '../entitlements/entitlements.module.js';
import { DocumentService } from './document.service.js';
import { DocumentsController } from './documents.controller.js';
import { CommercialDocumentRenderController } from './commercial-document-render.controller.js';
import { CommercialDocumentRenderService } from './commercial-document-render.service.js';
import { DocumentStorageReconciliationService } from './document-storage-reconciliation.service.js';
import { MemoryStorageAdapter } from './memory-storage.adapter.js';
import { STORAGE_ADAPTER } from './storage-adapter.js';
import { S3StorageAdapter } from './s3-storage.adapter.js';

export function createDocumentStorageAdapter(): MemoryStorageAdapter | S3StorageAdapter {
  const nodeEnv = process.env.NODE_ENV ?? 'development';
  const adapter = process.env.DOCUMENT_STORAGE_ADAPTER ?? (nodeEnv === 'test' || nodeEnv === 'development' ? 'memory' : undefined);
  if (adapter === 's3') {
    const bucket = process.env.DOCUMENT_S3_BUCKET?.trim();
    const region = process.env.DOCUMENT_S3_REGION?.trim();
    const tokenSecret = process.env.DOCUMENT_UPLOAD_TOKEN_SECRET;
    if (!bucket || !region || !tokenSecret || Buffer.byteLength(tokenSecret) < 32) {
      throw new Error('S3 document storage requires DOCUMENT_S3_BUCKET, DOCUMENT_S3_REGION and a 32-byte DOCUMENT_UPLOAD_TOKEN_SECRET');
    }
    const accessKeyId = process.env.DOCUMENT_S3_ACCESS_KEY_ID;
    const secretAccessKey = process.env.DOCUMENT_S3_SECRET_ACCESS_KEY;
    if (Boolean(accessKeyId) !== Boolean(secretAccessKey)) throw new Error('S3 document credentials must be configured as a pair');
    return new S3StorageAdapter({
      bucket,
      region,
      tokenSecret,
      ...(process.env.DOCUMENT_S3_ENDPOINT ? { endpoint: process.env.DOCUMENT_S3_ENDPOINT } : {}),
      ...(accessKeyId && secretAccessKey ? { accessKeyId, secretAccessKey } : {}),
    });
  }
  if (adapter === 'memory' && (nodeEnv === 'test' || nodeEnv === 'development')) {
    return new MemoryStorageAdapter();
  }
  throw new Error('A real document storage adapter must be configured; MemoryStorageAdapter is test-only');
}

@Module({
  imports: [AuthModule, EventModule, TenancyModule, EntitlementsModule],
  controllers: [DocumentsController, CommercialDocumentRenderController],
  providers: [
    {
      provide: STORAGE_ADAPTER,
      useFactory: createDocumentStorageAdapter,
    },
    DocumentService,
    CommercialDocumentRenderService,
    DocumentStorageReconciliationService,
  ],
  exports: [DocumentService],
})
export class DocumentsModule {}
