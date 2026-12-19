import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  HeadBucketCommand,
  CreateBucketCommand,
} from '@aws-sdk/client-s3';

const DEFAULT_BUCKET = process.env.RUSTFS_BUCKET || 'grove-vision-studio';

let s3Client: S3Client | null = null;
let rustfsConfigured = false;
let rustfsLastError: string | null = null;

export class StorageUnavailableError extends Error {
  readonly statusCode = 503;
  constructor(message: string) {
    super(message);
    this.name = 'StorageUnavailableError';
  }
}

function sanitizeObjectKey(rawKey: string): string {
  const normalized = rawKey.replace(/^\/+/, '').replace(/\\/g, '/');
  if (!normalized || normalized.includes('..')) {
    throw new Error('Invalid object key');
  }
  return normalized;
}

export async function initStorage(): Promise<{ rustfsConfigured: boolean }> {
  const endpoint = process.env.RUSTFS_ENDPOINT?.trim();
  const accessKeyId = process.env.RUSTFS_ACCESS_KEY?.trim();
  const secretAccessKey = process.env.RUSTFS_SECRET_KEY?.trim();

  if (
    !endpoint ||
    endpoint.includes('example.com') ||
    !accessKeyId ||
    accessKeyId === 'YOUR_RUSTFS_ACCESS_KEY' ||
    !secretAccessKey ||
    secretAccessKey === 'YOUR_RUSTFS_SECRET_KEY'
  ) {
    s3Client = null;
    rustfsConfigured = false;
    rustfsLastError =
      'RustFS S3 is not configured. Set RUSTFS_ENDPOINT, RUSTFS_ACCESS_KEY, and RUSTFS_SECRET_KEY in .env.';
    return { rustfsConfigured: false };
  }

  try {
    s3Client = new S3Client({
      endpoint,
      region: process.env.RUSTFS_REGION || 'us-east-1',
      credentials: { accessKeyId, secretAccessKey },
      forcePathStyle: true,
    });

    try {
      await s3Client.send(new HeadBucketCommand({ Bucket: DEFAULT_BUCKET }));
    } catch {
      await s3Client.send(new CreateBucketCommand({ Bucket: DEFAULT_BUCKET }));
    }

    rustfsConfigured = true;
    rustfsLastError = null;
    return { rustfsConfigured: true };
  } catch (err) {
    s3Client = null;
    rustfsConfigured = false;
    rustfsLastError = `RustFS connection failed: ${(err as Error).message}`;
    console.error('[Storage]', rustfsLastError);
    return { rustfsConfigured: false };
  }
}

export function isRustFsConfigured(): boolean {
  return rustfsConfigured && s3Client !== null;
}

function requireRustFsClient(): S3Client {
  if (!s3Client || !rustfsConfigured) {
    throw new StorageUnavailableError(
      rustfsLastError ||
        'RustFS object storage is not connected. Configure RUSTFS_ENDPOINT, RUSTFS_ACCESS_KEY, and RUSTFS_SECRET_KEY.',
    );
  }
  return s3Client;
}

export async function putObject(
  key: string,
  body: Buffer,
  contentType = 'application/octet-stream',
): Promise<string> {
  const safeKey = sanitizeObjectKey(key);
  const client = requireRustFsClient();
  await client.send(
    new PutObjectCommand({
      Bucket: DEFAULT_BUCKET,
      Key: safeKey,
      Body: body,
      ContentType: contentType,
    }),
  );
  return safeKey;
}

export async function getObject(
  key: string,
): Promise<{ buffer: Buffer; contentType: string } | null> {
  const safeKey = sanitizeObjectKey(key);
  const client = requireRustFsClient();
  try {
    const resp = await client.send(
      new GetObjectCommand({
        Bucket: DEFAULT_BUCKET,
        Key: safeKey,
      }),
    );
    if (!resp.Body) return null;
    const bytes = await resp.Body.transformToByteArray();
    return {
      buffer: Buffer.from(bytes),
      contentType: resp.ContentType || 'application/octet-stream',
    };
  } catch (err) {
    const name = (err as { name?: string }).name;
    const code = (err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
    if (name === 'NoSuchKey' || name === 'NotFound' || code === 404) {
      return null;
    }
    throw err;
  }
}

export async function deleteObject(key: string): Promise<void> {
  const safeKey = sanitizeObjectKey(key);
  const client = requireRustFsClient();
  await client.send(
    new DeleteObjectCommand({
      Bucket: DEFAULT_BUCKET,
      Key: safeKey,
    }),
  );
}
