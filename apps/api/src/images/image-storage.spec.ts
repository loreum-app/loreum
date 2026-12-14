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
