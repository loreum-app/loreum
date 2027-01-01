import { readFile } from "fs/promises";
import { Readable } from "stream";
import { ImageStorage } from "../images/image-storage";

/** Image storage held in memory, standing in for R2 in integration tests. */
export class InMemoryImageStorage implements ImageStorage {
  readonly keyPrefix = "test/";
  readonly objects = new Map<string, { body: Buffer; contentType: string }>();

  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    this.objects.set(key, { body: Buffer.from(body), contentType });
  }

  async putFile(key: string, path: string, contentType: string): Promise<void> {
    await this.put(key, await readFile(path), contentType);
  }

  async get(key: string): Promise<Readable | null> {
    const object = this.objects.get(key);
    return object ? Readable.from([object.body]) : null;
  }

  async delete(key: string): Promise<void> {
    this.objects.delete(key);
  }

  /** Shaped like an R2 presigned link, so tests can read the key and expiry. */
  async signedGetUrl(key: string, expiresInSeconds: number): Promise<string> {
    return `https://storage.test/${key}?X-Amz-Expires=${expiresInSeconds}&X-Amz-Signature=test`;
  }
}
