import { createHash, randomUUID } from 'node:crypto';
import { DeleteBucketCommand, DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client, CreateBucketCommand } from '@aws-sdk/client-s3';

const bucket = required('DOCUMENT_S3_BUCKET');
const region = required('DOCUMENT_S3_REGION');
const tokenSecret = required('DOCUMENT_UPLOAD_TOKEN_SECRET');
const endpoint = process.env.DOCUMENT_S3_ENDPOINT?.trim();
const accessKeyId = process.env.DOCUMENT_S3_ACCESS_KEY_ID?.trim();
const secretAccessKey = process.env.DOCUMENT_S3_SECRET_ACCESS_KEY?.trim();
const ephemeral = process.env.DOCUMENT_S3_EPHEMERAL === 'true';

if (Buffer.byteLength(tokenSecret) < 32) throw new Error('DOCUMENT_UPLOAD_TOKEN_SECRET must be at least 32 bytes');
if (Boolean(accessKeyId) !== Boolean(secretAccessKey)) throw new Error('DOCUMENT_S3 credentials must be configured as a pair');
if (ephemeral && !endpoint) throw new Error('DOCUMENT_S3_EPHEMERAL requires DOCUMENT_S3_ENDPOINT');

const client = new S3Client({
  region,
  ...(endpoint ? { endpoint, forcePathStyle: true } : {}),
  ...(accessKeyId && secretAccessKey ? { credentials: { accessKeyId, secretAccessKey } } : {}),
});
const probeKey = `readiness-probes/${randomUUID()}`;
const payload = Buffer.from(`monarque-connect-storage-readiness:v1:${randomUUID()}`);
const checksum = createHash('sha256').update(payload).digest('hex');
let bucketCreated = false;

try {
  if (ephemeral) {
    await client.send(new CreateBucketCommand({ Bucket: bucket }));
    bucketCreated = true;
  }
  await client.send(new PutObjectCommand({
    Bucket: bucket,
    Key: probeKey,
    Body: payload,
    ContentLength: payload.byteLength,
    ContentType: 'application/octet-stream',
    Metadata: { sha256: checksum },
    ChecksumSHA256: Buffer.from(checksum, 'hex').toString('base64'),
  }));
  const result = await client.send(new GetObjectCommand({ Bucket: bucket, Key: probeKey, ChecksumMode: 'ENABLED' }));
  if (!result.Body) throw new Error('storage probe returned no object body');
  const chunks = [];
  for await (const chunk of result.Body) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  const restored = Buffer.concat(chunks);
  const restoredChecksum = createHash('sha256').update(restored).digest('hex');
  if (restored.byteLength !== payload.byteLength || restoredChecksum !== checksum || result.Metadata?.sha256?.toLowerCase() !== checksum) {
    throw new Error('storage probe integrity verification failed');
  }
  console.log(JSON.stringify({ status: 'ready', bucket, probeKey, byteSize: restored.byteLength, checksumSha256: restoredChecksum, ephemeral }));
} finally {
  try {
    await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: probeKey }));
  } finally {
    if (bucketCreated) await client.send(new DeleteBucketCommand({ Bucket: bucket }));
    client.destroy();
  }
}

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}
