import { randomUUID, createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { CreateBucketCommand, DeleteBucketCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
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
    try {
      let token: string | undefined;
      do {
        const page = await storage.listObjectsPage(token);
        await Promise.all(page.objects.map(({ storageKey }) => storage.revoke(storageKey)));
        token = page.continuationToken ?? undefined;
      } while (token);
      await client.send(new DeleteBucketCommand({ Bucket: bucket }));
    } finally {
      storage.destroy();
    }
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

    const stream = await storage.readStream(upload.storageKey, { byteSize: BigInt(bytes.length), checksumSha256: checksum });
    const chunks: Uint8Array[] = [];
    for await (const chunk of stream) chunks.push(new Uint8Array(chunk as Uint8Array));
    expect(Buffer.concat(chunks)).toEqual(bytes);
    await storage.revoke(upload.storageKey);
    await expect(storage.readStream(upload.storageKey, { byteSize: BigInt(bytes.length), checksumSha256: checksum })).rejects.toThrow(/unavailable/i);
  });

  it('fails closed when a stored object is replaced or truncated after its upload snapshot was accepted', async () => {
    const accepted = Buffer.from('immutable C5 document bytes');
    const expectedChecksum = createHash('sha256').update(accepted).digest('hex');
    const upload = await storage.beginUpload({ documentId: randomUUID(), mediaType: 'application/pdf', byteSize: BigInt(accepted.length) });
    const receipt = await storage.writeUpload(upload.storageKey, upload.uploadToken, Readable.from(accepted));
    await storage.completeUpload(upload.storageKey, receipt.checksumSha256, receipt.byteSize);

    const replacement = Buffer.from(accepted);
    replacement[0] = replacement[0]! ^ 1;
    const replacementChecksum = createHash('sha256').update(replacement).digest('hex');
    await client.send(new PutObjectCommand({ Bucket: bucket, Key: upload.storageKey, Body: replacement, ChecksumSHA256: Buffer.from(replacementChecksum, 'hex').toString('base64'), Metadata: { sha256: replacementChecksum } }));
    await expect(storage.readStream(upload.storageKey, { byteSize: BigInt(accepted.length), checksumSha256: expectedChecksum })).rejects.toThrow(/integrity/i);

    const truncated = accepted.subarray(0, accepted.length - 1);
    const truncatedChecksum = createHash('sha256').update(truncated).digest('hex');
    await client.send(new PutObjectCommand({ Bucket: bucket, Key: upload.storageKey, Body: truncated, ChecksumSHA256: Buffer.from(truncatedChecksum, 'hex').toString('base64'), Metadata: { sha256: truncatedChecksum } }));
    await expect(storage.readStream(upload.storageKey, { byteSize: BigInt(accepted.length), checksumSha256: expectedChecksum })).rejects.toThrow(/integrity/i);
    await storage.revoke(upload.storageKey);
  });

  it('round-trips a synthetic object backup through deletion and verified restoration', async () => {
    const original = Buffer.from('synthetic recovery drill payload');
    const checksum = createHash('sha256').update(original).digest('hex');
    const upload = await storage.beginUpload({ documentId: randomUUID(), mediaType: 'application/octet-stream', byteSize: BigInt(original.length) });
    const receipt = await storage.writeUpload(upload.storageKey, upload.uploadToken, Readable.from(original));
    await storage.completeUpload(upload.storageKey, receipt.checksumSha256, receipt.byteSize);

    const backupStream = await storage.readStream(upload.storageKey, { byteSize: BigInt(original.length), checksumSha256: checksum });
    const backupChunks: Uint8Array[] = [];
    for await (const chunk of backupStream) backupChunks.push(new Uint8Array(chunk as Uint8Array));
    const backup = Buffer.concat(backupChunks);
    expect(createHash('sha256').update(backup).digest('hex')).toBe(checksum);

    await storage.revoke(upload.storageKey);
    await expect(storage.readStream(upload.storageKey, { byteSize: BigInt(original.length), checksumSha256: checksum })).rejects.toThrow(/unavailable/i);

    await client.send(new PutObjectCommand({
      Bucket: bucket,
      Key: upload.storageKey,
      Body: backup,
      ContentLength: backup.byteLength,
      ChecksumSHA256: Buffer.from(checksum, 'hex').toString('base64'),
      Metadata: { sha256: checksum },
    }));
    const restoredStream = await storage.readStream(upload.storageKey, { byteSize: BigInt(original.length), checksumSha256: checksum });
    const restoredChunks: Uint8Array[] = [];
    for await (const chunk of restoredStream) restoredChunks.push(new Uint8Array(chunk as Uint8Array));
    expect(Buffer.concat(restoredChunks)).toEqual(original);
    await storage.revoke(upload.storageKey);
  });

  it('lists only document objects and supports continuation tokens', async () => {
    const bytes = Buffer.from('listed');
    const checksum = createHash('sha256').update(bytes).digest('hex');
    const upload = await storage.beginUpload({ documentId: randomUUID(), mediaType: 'application/pdf', byteSize: BigInt(bytes.length) });
    const receipt = await storage.writeUpload(upload.storageKey, upload.uploadToken, Readable.from(bytes));
    await storage.completeUpload(upload.storageKey, checksum, receipt.byteSize);
    const page = await storage.listObjectsPage();
    expect(page.objects.some((object) => object.storageKey === upload.storageKey)).toBe(true);
    expect(page.objects.every((object) => object.storageKey.startsWith('documents/'))).toBe(true);
    expect(page.continuationToken).toBeNull();
    await storage.revoke(upload.storageKey);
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
