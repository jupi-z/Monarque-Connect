import { createHmac, createHash, timingSafeEqual, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { ConflictException, NotFoundException, ServiceUnavailableException, type OnModuleDestroy } from '@nestjs/common';
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type { DurableStorageAdapterConfig, StorageAdapter, StoredObjectPage, UploadReceipt, UploadSession } from './storage-adapter.js';

type SignedUpload = { key: string; mediaType: string; byteSize: string; expiresAt: string };
const MAX_SINGLE_PUT_BYTES = 5_000_000_000n;

export class S3StorageAdapter implements StorageAdapter, OnModuleDestroy {
  private readonly client: S3Client;

  constructor(private readonly config: DurableStorageAdapterConfig, client?: S3Client) {
    if (!config.bucket.trim() || !config.region.trim() || Buffer.byteLength(config.tokenSecret) < 32) {
      throw new Error('S3 document storage requires a bucket, region and a token secret of at least 32 bytes');
    }
    if (Boolean(config.accessKeyId) !== Boolean(config.secretAccessKey)) {
      throw new Error('S3 document storage credentials must be supplied as a pair');
    }
    this.client = client ?? new S3Client({
      region: config.region,
      ...(config.endpoint ? { endpoint: config.endpoint } : {}),
      forcePathStyle: config.forcePathStyle ?? Boolean(config.endpoint),
      ...(config.accessKeyId && config.secretAccessKey ? { credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey } } : {}),
    });
  }

  beginUpload(input: { documentId: string; mediaType: string; byteSize: bigint }): Promise<UploadSession> {
    if (input.byteSize < 1n || input.byteSize > MAX_SINGLE_PUT_BYTES || !input.mediaType.trim()) {
      return Promise.reject(new ConflictException('Invalid object upload declaration'));
    }
    const storageKey = `documents/${randomUUID()}`;
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
    const payload: SignedUpload = { key: storageKey, mediaType: input.mediaType, byteSize: input.byteSize.toString(), expiresAt: expiresAt.toISOString() };
    return Promise.resolve({ storageKey, uploadToken: this.sign(payload), expiresAt });
  }

  async writeUpload(storageKey: string, uploadToken: string, content: Readable): Promise<UploadReceipt> {
    const session = this.verify(uploadToken, storageKey);
    const directory = await mkdtemp(join(tmpdir(), 'monarque-document-'));
    const filePath = join(directory, randomUUID());
    const hash = createHash('sha256');
    let byteSize = 0n;
    const meter = new Transform({
      transform(chunk: Buffer | string, _encoding, callback) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        byteSize += BigInt(buffer.byteLength);
        if (byteSize > BigInt(session.byteSize)) return callback(new ConflictException('Uploaded content exceeds the declared size'));
        hash.update(buffer);
        callback(null, buffer);
      },
    });
    try {
      await pipeline(content, meter, createWriteStream(filePath, { flags: 'wx', mode: 0o600 }));
      if (byteSize !== BigInt(session.byteSize)) throw new ConflictException('Uploaded content byte size does not match the declaration');
      const checksumSha256 = hash.digest('hex');
      try {
        await this.client.send(new PutObjectCommand({
          Bucket: this.config.bucket,
          Key: storageKey,
          Body: createReadStream(filePath),
          ContentLength: Number(byteSize),
          ContentType: session.mediaType,
          Metadata: { sha256: checksumSha256 },
          ChecksumSHA256: Buffer.from(checksumSha256, 'hex').toString('base64'),
          IfNoneMatch: '*',
        }));
      } catch (error) {
        if (!this.isPreconditionFailed(error)) throw error;
        const existing = await this.head(storageKey);
        if (BigInt(existing.ContentLength ?? -1) !== byteSize || existing.Metadata?.sha256?.toLowerCase() !== checksumSha256) {
          throw new ConflictException('Upload retry contains different content');
        }
      }
      return { byteSize, checksumSha256 };
    } catch (error) {
      if (error instanceof ConflictException) throw error;
      throw new ServiceUnavailableException('Document object storage upload failed');
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }

  async completeUpload(storageKey: string, checksumSha256: string, byteSize: bigint): Promise<void> {
    const head = await this.head(storageKey);
    if (BigInt(head.ContentLength ?? -1) !== byteSize) throw new ConflictException('Uploaded byte size does not match the declaration');
    const expectedBase64 = Buffer.from(checksumSha256, 'hex').toString('base64');
    if (head.Metadata?.sha256?.toLowerCase() !== checksumSha256.toLowerCase() || head.ChecksumSHA256 !== expectedBase64) {
      throw new ConflictException('Uploaded content checksum does not match');
    }
  }

  async readStream(storageKey: string, expected: { byteSize: bigint; checksumSha256: string }): Promise<Readable> {
    try {
      if (expected.byteSize < 1n || !/^[a-f\d]{64}$/i.test(expected.checksumSha256)) {
        throw new ServiceUnavailableException('Document integrity metadata is invalid');
      }
      const result = await this.client.send(new GetObjectCommand({ Bucket: this.config.bucket, Key: storageKey, ChecksumMode: 'ENABLED' }));
      if (!result.Body || typeof (result.Body as Readable).pipe !== 'function') throw new NotFoundException('Document content unavailable');
      const body = result.Body as Readable;
      const expectedChecksum = expected.checksumSha256.toLowerCase();
      if (BigInt(result.ContentLength ?? -1) !== expected.byteSize
        || !result.ChecksumSHA256
        || Buffer.from(result.ChecksumSHA256, 'base64').toString('hex') !== expectedChecksum) {
        body.destroy();
        throw new ServiceUnavailableException('Document content integrity verification failed');
      }
      const hash = createHash('sha256');
      let byteSize = 0n;
      const verify = new Transform({
        transform(chunk: Buffer | string, _encoding, callback) {
          const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          byteSize += BigInt(bytes.byteLength);
          if (byteSize > expected.byteSize) return callback(new ServiceUnavailableException('Document content integrity verification failed'));
          hash.update(bytes);
          callback(null, bytes);
        },
        flush(callback) {
          if (byteSize !== expected.byteSize || hash.digest('hex') !== expectedChecksum) {
            return callback(new ServiceUnavailableException('Document content integrity verification failed'));
          }
          callback();
        },
      });
      body.once('error', () => verify.destroy(new ServiceUnavailableException('Document content integrity verification failed')));
      body.pipe(verify);
      return verify;
    } catch (error) {
      if (error instanceof NotFoundException) throw error;
      if (error instanceof ServiceUnavailableException) throw error;
      if (this.isNotFound(error)) throw new NotFoundException('Document content unavailable');
      throw new ServiceUnavailableException('Document object storage read failed');
    }
  }

  async revoke(storageKey: string): Promise<void> {
    try {
      await this.client.send(new DeleteObjectCommand({ Bucket: this.config.bucket, Key: storageKey }));
    } catch {
      throw new ServiceUnavailableException('Document object storage revocation failed');
    }
  }

  async listObjectsPage(continuationToken?: string): Promise<StoredObjectPage> {
    try {
      const page = await this.client.send(new ListObjectsV2Command({
        Bucket: this.config.bucket,
        Prefix: 'documents/',
        MaxKeys: 1000,
        ...(continuationToken ? { ContinuationToken: continuationToken } : {}),
      }));
      if (page.IsTruncated && !page.NextContinuationToken) throw new Error('S3 object listing omitted its continuation token');
      return {
        objects: (page.Contents ?? []).flatMap((object) => object.Key?.startsWith('documents/') ? [{ storageKey: object.Key, lastModified: object.LastModified ?? null }] : []),
        continuationToken: page.IsTruncated ? page.NextContinuationToken ?? null : null,
      };
    } catch {
      throw new ServiceUnavailableException('Document object storage listing failed');
    }
  }

  onModuleDestroy(): void { this.client.destroy(); }

  destroy(): void { this.client.destroy(); }

  private async head(storageKey: string) {
    try { return await this.client.send(new HeadObjectCommand({ Bucket: this.config.bucket, Key: storageKey, ChecksumMode: 'ENABLED' })); }
    catch (error) {
      if (this.isNotFound(error)) throw new NotFoundException('Document content unavailable');
      throw new ServiceUnavailableException('Document object storage verification failed');
    }
  }

  private sign(payload: SignedUpload): string {
    const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const signature = createHmac('sha256', this.config.tokenSecret).update(encoded).digest('base64url');
    return `${encoded}.${signature}`;
  }

  private verify(token: string, expectedKey: string): SignedUpload {
    const [encoded, signature, extra] = token.split('.');
    if (!encoded || !signature || extra !== undefined) throw new NotFoundException('Upload session not found');
    const expected = createHmac('sha256', this.config.tokenSecret).update(encoded).digest();
    let supplied: Buffer;
    try { supplied = Buffer.from(signature, 'base64url'); } catch { throw new NotFoundException('Upload session not found'); }
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) throw new NotFoundException('Upload session not found');
    let payload: SignedUpload;
    try { payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SignedUpload; } catch { throw new NotFoundException('Upload session not found'); }
    if (payload.key !== expectedKey || !Number.isFinite(Date.parse(payload.expiresAt)) || Date.parse(payload.expiresAt) <= Date.now() || !/^\d+$/.test(payload.byteSize)) {
      throw new ConflictException('Upload session expired or does not match the object');
    }
    return payload;
  }

  private isNotFound(error: unknown): boolean {
    return typeof error === 'object' && error !== null && ('$metadata' in error || 'name' in error)
      && ['NotFound', 'NoSuchKey', 'NoSuchBucket', '404'].includes(String((error as { name?: unknown }).name ?? (error as { $metadata?: { httpStatusCode?: unknown } }).$metadata?.httpStatusCode));
  }

  private isPreconditionFailed(error: unknown): boolean {
    return typeof error === 'object' && error !== null && ['PreconditionFailed', '412'].includes(String((error as { name?: unknown }).name ?? (error as { $metadata?: { httpStatusCode?: unknown } }).$metadata?.httpStatusCode));
  }
}
