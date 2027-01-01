import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { R2ImageStorage } from "./image-storage";

describe("R2ImageStorage.signedGetUrl", () => {
  it("signs a link to the object that expires when asked, without a request", async () => {
    const storage = new R2ImageStorage({
      endpoint: "https://account.r2.cloudflarestorage.com",
      accessKeyId: "test-access-key",
      secretAccessKey: "test-secret-key",
      bucket: "loreum-images",
      keyPrefix: "",
    });

    const link = new URL(
      await storage.signedGetUrl("projects/p1/images/i1", 120),
    );

    expect(`${link.origin}${link.pathname}`).toBe(
      "https://loreum-images.account.r2.cloudflarestorage.com/projects/p1/images/i1",
    );
    expect(link.searchParams.get("X-Amz-Expires")).toBe("120");
    expect(link.searchParams.get("X-Amz-Signature")).toMatch(/^[0-9a-f]{64}$/);
    expect(link.toString()).not.toContain("test-secret-key");
  });
});

describe("R2ImageStorage.putFile", () => {
  it("sends a file with its size, its type, and its bytes as they are", async () => {
    const received: unknown[] = [];
    const server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        received.push({
          request: `${request.method} ${request.url?.split("?")[0]}`,
          type: request.headers["content-type"],
          size: request.headers["content-length"],
          body: Buffer.concat(chunks).toString("utf8"),
        });
        response.end();
      });
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const { port } = server.address() as AddressInfo;
    const folder = await mkdtemp(join(tmpdir(), "loreum-storage-"));
    try {
      await writeFile(join(folder, "upload"), "Name,Age\nMara,34");
      const storage = new R2ImageStorage({
        endpoint: `http://127.0.0.1:${port}`,
        accessKeyId: "key",
        secretAccessKey: "secret",
        bucket: "worlds",
        keyPrefix: "",
      });

      await storage.putFile(
        "imports/i1/files/0",
        join(folder, "upload"),
        "text/csv",
      );

      expect(received).toEqual([
        {
          request: "PUT /worlds/imports/i1/files/0",
          type: "text/csv",
          size: "16",
          body: "Name,Age\nMara,34",
        },
      ]);
    } finally {
      server.close();
      await rm(folder, { recursive: true });
    }
  });
});
