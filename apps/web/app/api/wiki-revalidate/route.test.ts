import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { revalidateTag } from "next/cache";
import { POST } from "./route";

vi.mock("next/cache", () => ({ revalidateTag: vi.fn() }));

function post(body: unknown, authorization?: string) {
  return POST(
    new Request("http://localhost/api/wiki-revalidate", {
      method: "POST",
      headers: authorization ? { authorization } : {},
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
}

describe("wiki revalidation route", () => {
  beforeEach(() => {
    vi.mocked(revalidateTag).mockClear();
    vi.stubEnv("WIKI_REVALIDATE_SECRET", "s3cret");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("drops the cached wiki data of the named world at once", async () => {
    const response = await post({ slug: "star-wars" }, "Bearer s3cret");

    expect(response.status).toBe(204);
    expect(revalidateTag).toHaveBeenCalledWith("world:star-wars", {
      expire: 0,
    });
  });

  it("refuses a request without the shared secret", async () => {
    expect((await post({ slug: "star-wars" })).status).toBe(401);
    expect((await post({ slug: "star-wars" }, "Bearer wrong!")).status).toBe(
      401,
    );
    expect(revalidateTag).not.toHaveBeenCalled();
  });

  it("is absent when no secret is configured", async () => {
    vi.stubEnv("WIKI_REVALIDATE_SECRET", "");

    expect((await post({ slug: "star-wars" }, "Bearer ")).status).toBe(404);
    expect(revalidateTag).not.toHaveBeenCalled();
  });

  it("refuses a body without a slug", async () => {
    expect((await post({}, "Bearer s3cret")).status).toBe(400);
    expect((await post("not json", "Bearer s3cret")).status).toBe(400);
    expect(revalidateTag).not.toHaveBeenCalled();
  });
});
