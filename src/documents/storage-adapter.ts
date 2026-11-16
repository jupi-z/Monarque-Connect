import type { Readable } from 'node:stream';

export interface UploadSession {
  storageKey: string;
  uploadToken: string;
  expiresAt: Date;
}

export interface UploadReceipt {
  byteSize: bigint;
  checksumSha256: string;
}

export interface StoredObject {
  storageKey: string;
  lastModified: Date | null;
}

export interface StoredObjectPage {
  objects: StoredObject[];
  continuationToken: string | null;
}

export interface StorageAdapter {
  beginUpload(input: { documentId: string; mediaType: string; byteSize: bigint }): Promise<UploadSession>;
  writeUpload(storageKey: string, uploadToken: string, content: Readable): Promise<UploadReceipt>;
  completeUpload(storageKey: string, checksumSha256: string, byteSize: bigint): Promise<void>;
  readStream(storageKey: string, expected: { byteSize: bigint; checksumSha256: string }): Promise<Readable>;
  revoke(storageKey: string): Promise<void>;
  listObjectsPage(continuationToken?: string): Promise<StoredObjectPage>;
}

export type DurableStorageAdapterConfig = {
  bucket: string;
  region: string;
  endpoint?: string;
  forcePathStyle?: boolean;
  tokenSecret: string;
  accessKeyId?: string;
  secretAccessKey?: string;
};

export const STORAGE_ADAPTER = 'DOCUMENT_STORAGE_ADAPTER';
