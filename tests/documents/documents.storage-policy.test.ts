import { afterEach, describe, expect, it } from 'vitest';
import { createDocumentStorageAdapter } from '../../src/documents/documents.module.js';

const originalNodeEnv = process.env.NODE_ENV;
const originalAdapter = process.env.DOCUMENT_STORAGE_ADAPTER;
const originalAllowMemory = process.env.DOCUMENT_STORAGE_ALLOW_MEMORY;
const originalS3 = {
  adapter: process.env.DOCUMENT_STORAGE_ADAPTER,
  bucket: process.env.DOCUMENT_S3_BUCKET,
  region: process.env.DOCUMENT_S3_REGION,
  tokenSecret: process.env.DOCUMENT_UPLOAD_TOKEN_SECRET,
  accessKeyId: process.env.DOCUMENT_S3_ACCESS_KEY_ID,
  secretAccessKey: process.env.DOCUMENT_S3_SECRET_ACCESS_KEY,
};

describe('document storage runtime policy', () => {
  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
    if (originalAdapter === undefined) delete process.env.DOCUMENT_STORAGE_ADAPTER; else process.env.DOCUMENT_STORAGE_ADAPTER = originalAdapter;
    if (originalAllowMemory === undefined) delete process.env.DOCUMENT_STORAGE_ALLOW_MEMORY; else process.env.DOCUMENT_STORAGE_ALLOW_MEMORY = originalAllowMemory;
    for (const [name, value] of Object.entries({
      DOCUMENT_STORAGE_ADAPTER: originalS3.adapter,
      DOCUMENT_S3_BUCKET: originalS3.bucket,
      DOCUMENT_S3_REGION: originalS3.region,
      DOCUMENT_UPLOAD_TOKEN_SECRET: originalS3.tokenSecret,
      DOCUMENT_S3_ACCESS_KEY_ID: originalS3.accessKeyId,
      DOCUMENT_S3_SECRET_ACCESS_KEY: originalS3.secretAccessKey,
    })) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  });

  it('allows the memory adapter in tests', () => {
    process.env.NODE_ENV = 'test';
    delete process.env.DOCUMENT_STORAGE_ADAPTER;
    expect(createDocumentStorageAdapter()).toBeDefined();
  });

  it('refuses the demonstration adapter in production-like environments', () => {
    process.env.NODE_ENV = 'production';
    process.env.DOCUMENT_STORAGE_ADAPTER = 'memory';
    delete process.env.DOCUMENT_STORAGE_ALLOW_MEMORY;
    expect(() => createDocumentStorageAdapter()).toThrow(/test-only|real document storage/i);
    process.env.NODE_ENV = 'staging';
    expect(() => createDocumentStorageAdapter()).toThrow(/test-only|real document storage/i);
  });

  it('requires durable S3 configuration outside development and tests', () => {
    process.env.NODE_ENV = 'production';
    process.env.DOCUMENT_STORAGE_ADAPTER = 's3';
    process.env.DOCUMENT_S3_BUCKET = 'private-documents';
    process.env.DOCUMENT_S3_REGION = 'us-east-1';
    process.env.DOCUMENT_UPLOAD_TOKEN_SECRET = 'a-production-only-secret-value-with-at-least-32-bytes';
    delete process.env.DOCUMENT_S3_ACCESS_KEY_ID;
    delete process.env.DOCUMENT_S3_SECRET_ACCESS_KEY;
    expect(createDocumentStorageAdapter()).toBeDefined();

    delete process.env.DOCUMENT_UPLOAD_TOKEN_SECRET;
    expect(() => createDocumentStorageAdapter()).toThrow(/DOCUMENT_UPLOAD_TOKEN_SECRET/i);
  });
});
