import { Inject, Injectable } from "@nestjs/common";
import type { WorldImport } from "../../generated/prisma/client";
import { IMAGE_STORAGE, type ImageStorage } from "../images/image-storage";

const TYPE = "application/octet-stream";

type Stored = Pick<WorldImport, "id" | "files" | "pictureCount">;

export interface UploadedFile {
  name: string;
  byteSize: number;
}

export const filesOf = ({ files }: Pick<WorldImport, "files">) =>
  files as unknown as UploadedFile[];

/**
 * What an import keeps in storage: the author's files, the pictures found in
 * them, and the proposal. No route serves these objects.
 */
@Injectable()
export class ImportFiles {
  constructor(@Inject(IMAGE_STORAGE) private storage: ImageStorage) {}

  /** Stores an upload from the file at `path` on this server. */
  putFile(id: string, index: number, path: string): Promise<void> {
    return this.storage.putFile(this.key(id, `files/${index}`), path, TYPE);
  }

  file(id: string, index: number): Promise<Buffer> {
    return this.get(id, `files/${index}`);
  }

  putPicture(id: string, index: number, bytes: Buffer): Promise<void> {
    return this.put(id, `pictures/${index}`, bytes);
  }

  picture(id: string, index: number): Promise<Buffer> {
    return this.get(id, `pictures/${index}`);
  }

  /** The proposal as JSON; see ReadResult. */
  putProposal(id: string, proposal: Uint8Array): Promise<void> {
    return this.put(
      id,
      "proposal",
      Buffer.from(proposal.buffer, proposal.byteOffset, proposal.byteLength),
    );
  }

  proposal(id: string): Promise<Uint8Array> {
    return this.get(id, "proposal");
  }

  /** Deletes everything. Objects that are gone already don't matter. */
  async deleteAll(stored: Stored): Promise<void> {
    const names = [
      ...filesOf(stored).map((_file, index) => `files/${index}`),
      ...Array.from(
        { length: stored.pictureCount },
        (_, index) => `pictures/${index}`,
      ),
      "proposal",
    ];
    for (let at = 0; at < names.length; at += 20) {
      await Promise.all(
        names
          .slice(at, at + 20)
          .map((name) => this.storage.delete(this.key(stored.id, name))),
      );
    }
  }

  private key(id: string, name: string): string {
    return `${this.storage.keyPrefix}imports/${id}/${name}`;
  }

  private put(id: string, name: string, bytes: Buffer): Promise<void> {
    return this.storage.put(this.key(id, name), bytes, TYPE);
  }

  private async get(id: string, name: string): Promise<Buffer> {
    const stream = await this.storage.get(this.key(id, name));
    if (!stream) throw new Error(`Import ${id} has no stored ${name}`);
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(chunk as Buffer);
    return Buffer.concat(chunks);
  }
}
