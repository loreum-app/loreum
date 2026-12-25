import { createReadStream } from "fs";
import { stat } from "fs/promises";
import { Readable } from "stream";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  NoSuchKey,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

/**
 * Where image bytes are kept. The API is the only writer, and clients read
 * images through GET /v1/images/:id. The one exception is a project export,
 * which hands its owner short-lived signed links so a backup can download
 * many images straight from storage; the credentials never leave the API.
 */
export interface ImageStorage {
  /** Prefix prepended to every new object key, e.g. "dev/" or "". */
  readonly keyPrefix: string;
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  /** As put, for a file on this server, without holding it in memory. */
  putFile(key: string, path: string, contentType: string): Promise<void>;
  /** The object's bytes, or null when no object has that key. */
  get(key: string): Promise<Readable | null>;
  /** Deletes the object; deleting a missing key succeeds. */
  delete(key: string): Promise<void>;
  /**
   * A link that downloads the object for `expiresInSeconds`, signed locally
   * (no request is made). It grants access to whoever holds it, so it must
   * not be logged.
   */
  signedGetUrl(key: string, expiresInSeconds: number): Promise<string>;
}

export const IMAGE_STORAGE = Symbol("IMAGE_STORAGE");

const REQUIRED_ENV = [
  "R2_ENDPOINT",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
  "R2_BUCKET",
] as const;

export interface R2Settings {
  endpoint: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  keyPrefix: string;
}

/**
 * Reads the R2 settings, failing with the names (never the values) of any
 * that are missing, so a misconfigured deploy stops at startup rather than at
 * the first upload.
 */
export function r2SettingsFromEnv(
  env: Record<string, string | undefined>,
): R2Settings {
  const missing = REQUIRED_ENV.filter((name) => !env[name]?.trim());
  if (missing.length) {
    throw new Error(
      `Image storage is not configured: set ${missing.join(", ")} (see apps/api/.env.example).`,
    );
  }
  const keyPrefix = env.R2_KEY_PREFIX?.trim() ?? "";
  if (keyPrefix && !/^[a-z0-9-]+\/$/.test(keyPrefix)) {
    throw new Error(
      'R2_KEY_PREFIX must be empty or a lowercase folder name ending in "/", e.g. "dev/".',
    );
  }
  return {
    endpoint: env.R2_ENDPOINT!.trim(),
    accessKeyId: env.R2_ACCESS_KEY_ID!.trim(),
    secretAccessKey: env.R2_SECRET_ACCESS_KEY!.trim(),
    bucket: env.R2_BUCKET!.trim(),
    keyPrefix,
  };
}

/**
 * Cloudflare R2 through its S3-compatible API, using the official AWS SDK v3
 * client: R2 documents it as a supported client, and it handles request
 * signing (SigV4), retries, and streaming, which are not worth reimplementing.
 */
export class R2ImageStorage implements ImageStorage {
  readonly keyPrefix: string;
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(settings: R2Settings) {
    this.keyPrefix = settings.keyPrefix;
    this.bucket = settings.bucket;
    this.client = new S3Client({
      region: "auto",
      endpoint: settings.endpoint,
      credentials: {
        accessKeyId: settings.accessKeyId,
        secretAccessKey: settings.secretAccessKey,
      },
      // R2 does not support every checksum algorithm the SDK adds by default;
      // send and verify checksums only where an operation requires them.
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED",
    });
  }

  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
        ContentLength: body.byteLength,
      }),
    );
  }

  async putFile(key: string, path: string, contentType: string): Promise<void> {
    const { size } = await stat(path);
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: createReadStream(path),
        ContentType: contentType,
        ContentLength: size,
      }),
    );
  }

  async get(key: string): Promise<Readable | null> {
    try {
      const result = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      );
      if (!(result.Body instanceof Readable)) {
        throw new Error(`Image storage returned no readable body for ${key}`);
      }
      return result.Body;
    } catch (err) {
      if (err instanceof NoSuchKey) return null;
      throw err;
    }
  }

  async delete(key: string): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({ Bucket: this.bucket, Key: key }),
    );
  }

  signedGetUrl(key: string, expiresInSeconds: number): Promise<string> {
    return getSignedUrl(
      this.client,
      new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      { expiresIn: expiresInSeconds },
    );
  }
}
