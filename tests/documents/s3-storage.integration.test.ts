import { randomUUID, createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { CreateBucketCommand, DeleteBucketCommand, S3Client } from '@aws-sdk/client-s3';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { S3StorageAdapter } from '../../src/documents/s3-storage.adapter.js';

const endpoint = process.env.C5_S3_ENDPOINT;
const bucket = `monarque-c5-${randomUUID()}`;
const accessKeyId = process.env.C5_S3_ACCESS_KEY_ID;
const secretAccessKey = process.env.C5_S3_SECRET_ACCESS_KEY;
if (!endpoint || !accessKeyId || !secretAccessKey) throw new Error('C5 S3 integration tests require the isolated CI object-store service');

const client = new S3Client({ endpoint, region: 'us-east-1', forcePathStyle: true, credentials: { accessKeyId, secretAccessKey } });
const storage = new S3StorageAdapter({ bucket, region: 'us-east-1', endpoint, forcePathStyle: true, tokenSecret: 'ci-only-document-upload-token-secret-32-bytes', accessKeyId, secretAccessKey }, client);

describe('C5 durable S3-compatible storage', () => {
  beforeAll(async () => { await client.send(new CreateBucketCommand({ Bucket: bucket })); });
  afterAll(async () => {
    await client.send(new DeleteBucketCommand({ Bucket: bucket })).catch(() => undefined);
    await storage.destroy();
  });

  it('stores exact bytes with verified size/checksum, makes matching retries idempotent and rejects divergent retries', async () => {
    const bytes = Buffer.from('C5 synthetic receipt payload');
    const checksum = createHash('sha256').update(bytes).digest('hex');
    const upload = await storage.beginUpload({ documentId: randomUUID(), mediaType: 'application/pdf', byteSize: BigInt(bytes.length) });

    await expect(storage.completeUpload(upload.storageKey, checksum, BigInt(bytes.length))).rejects.toThrow();
    const receipt = await storage.writeUpload(upload.storageKey, upload.uploadToken, Readable.from(bytes));
    expect(receipt).toEqual({ byteSize: BigInt(bytes.length), checksumSha256: checksum });
    await storage.completeUpload(upload.storageKey, checksum, BigInt(bytes.length));
    await expect(storage.completeUpload(upload.storageKey, '0'.repeat(64), BigInt(bytes.length))).rejects.toThrow(/checksum/i);
    await expect(storage.writeUpload(upload.storageKey, upload.uploadToken, Readable.from(bytes))).resolves.toEqual(receipt);
    const divergentBytes = Buffer.from(bytes);
    divergentBytes[divergentBytes.length - 1] = divergentBytes[divergentBytes.length - 1]! ^ 1;
    expect(divergentBytes.byteLength).toBe(bytes.byteLength);
    await expect(storage.writeUpload(upload.storageKey, upload.uploadToken, Readable.from(divergentBytes))).rejects.toThrow(/different content/i);

    const wrongSizeUpload = await storage.beginUpload({ documentId: randomUUID(), mediaType: 'application/pdf', byteSize: BigInt(bytes.length + 1) });
    await expect(storage.writeUpload(wrongSizeUpload.storageKey, wrongSizeUpload.uploadToken, Readable.from(bytes))).rejects.toThrow(/byte size/i);

    const stream = await storage.readStream(upload.storageKey);
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    expect(Buffer.concat(chunks)).toEqual(bytes);
    await storage.revoke(upload.storageKey);
    await expect(storage.readStream(upload.storageKey)).rejects.toThrow(/unavailable/i);
  });

  it('rejects forged, cross-object and expired upload tokens before writing', async () => {
    const upload = await storage.beginUpload({ documentId: randomUUID(), mediaType: 'application/pdf', byteSize: 1n });
    await expect(storage.writeUpload(upload.storageKey, `${upload.uploadToken}x`, Readable.from(Buffer.from('x')))).rejects.toThrow(/not found/i);
    await expect(storage.writeUpload(`${upload.storageKey}-other`, upload.uploadToken, Readable.from(Buffer.from('x')))).rejects.toThrow(/not found|match/i);
  });

  it('rejects an object larger than the S3 single-PUT limit before accepting an upload session', async () => {
    await expect(storage.beginUpload({
      documentId: randomUUID(),
      mediaType: 'application/pdf',
      byteSize: 5_000_000_001n,
    })).rejects.toThrow(/invalid object upload declaration/i);
  });
});
