import fs from 'fs';
import path from 'path';
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  HeadBucketCommand,
  CreateBucketCommand,
} from '@aws-sdk/client-s3';

const LOCAL_BUCKET_ROOT = path.resolve(process.cwd(), '.data', 'rustfs-local');
const DEFAULT_BUCKET = process.env.RUSTFS_BUCKET || 'grove-vision-studio';

let s3Client: S3Client | null = null;
let rustfsConfigured = false;

function sanitizeObjectKey(rawKey: string): string {
  const normalized = rawKey.replace(/^\/+/, '').replace(/\\/g, '/');
  if (!normalized || normalized.includes('..')) {
    throw new Error('Invalid object key');
  }
  return normalized;
}

function resolveLocalPath(key: string): string {
  const safeKey = sanitizeObjectKey(key);
  const resolved = path.resolve(LOCAL_BUCKET_ROOT, safeKey);
  if (!resolved.startsWith(LOCAL_BUCKET_ROOT + path.sep)) {
    throw new Error('Path traversal rejected');
  }
  return resolved;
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
    rustfsConfigured = false;
    if (!fs.existsSync(LOCAL_BUCKET_ROOT)) {
      fs.mkdirSync(LOCAL_BUCKET_ROOT, { recursive: true });
    }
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
    return { rustfsConfigured: true };
  } catch (err) {
    console.warn('[Storage] RustFS unavailable, using local S3 mirror:', (err as Error).message);
    s3Client = null;
    rustfsConfigured = false;
    if (!fs.existsSync(LOCAL_BUCKET_ROOT)) {
      fs.mkdirSync(LOCAL_BUCKET_ROOT, { recursive: true });
    }
    return { rustfsConfigured: false };
  }
}

export function isRustFsConfigured(): boolean {
  return rustfsConfigured && s3Client !== null;
}

export async function putObject(
  key: string,
  body: Buffer,
  contentType = 'application/octet-stream',
): Promise<string> {
  const safeKey = sanitizeObjectKey(key);
  if (s3Client && rustfsConfigured) {
    await s3Client.send(
      new PutObjectCommand({
        Bucket: DEFAULT_BUCKET,
        Key: safeKey,
        Body: body,
        ContentType: contentType,
      }),
    );
    return safeKey;
  }

  const localPath = resolveLocalPath(safeKey);
  fs.mkdirSync(path.dirname(localPath), { recursive: true });
  fs.writeFileSync(localPath, body);
  fs.writeFileSync(`${localPath}.meta.json`, JSON.stringify({ contentType }), 'utf8');
  return safeKey;
}

export async function getObject(
  key: string,
): Promise<{ buffer: Buffer; contentType: string } | null> {
  const safeKey = sanitizeObjectKey(key);
  if (s3Client && rustfsConfigured) {
    try {
      const resp = await s3Client.send(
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
    } catch {
      return null;
    }
  }

  const localPath = resolveLocalPath(safeKey);
  if (!fs.existsSync(localPath)) return null;
  let contentType = 'application/octet-stream';
  if (fs.existsSync(`${localPath}.meta.json`)) {
    try {
      const meta = JSON.parse(fs.readFileSync(`${localPath}.meta.json`, 'utf8')) as {
        contentType?: string;
      };
      if (meta.contentType) contentType = meta.contentType;
    } catch {
      // ignore
    }
  } else if (safeKey.endsWith('.jpg') || safeKey.endsWith('.jpeg')) {
    contentType = 'image/jpeg';
  } else if (safeKey.endsWith('.png')) {
    contentType = 'image/png';
  }
  return { buffer: fs.readFileSync(localPath), contentType };
}

export async function deleteObject(key: string): Promise<void> {
  const safeKey = sanitizeObjectKey(key);
  if (s3Client && rustfsConfigured) {
    await s3Client.send(
      new DeleteObjectCommand({
        Bucket: DEFAULT_BUCKET,
        Key: safeKey,
      }),
    );
    return;
  }

  const localPath = resolveLocalPath(safeKey);
  if (fs.existsSync(localPath)) fs.unlinkSync(localPath);
  if (fs.existsSync(`${localPath}.meta.json`)) fs.unlinkSync(`${localPath}.meta.json`);
}
