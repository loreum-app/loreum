import { Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppConfig } from "../config/app.config";
import { EdgeCachePurger } from "./edge-cache-purger";

const CLOUDFLARE = {
  PUBLIC_API_URL: "https://api.loreum.test",
  CLOUDFLARE_ZONE_ID: "zone-1",
  CLOUDFLARE_API_TOKEN: "cf-token",
};

const purgerWith = (env: Record<string, string>) =>
  new EdgeCachePurger(new AppConfig(new ConfigService(env)));

function cloudflareAnswers(status: number, body: unknown) {
  return vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(
      async () => new Response(JSON.stringify(body), { status }),
    );
}

describe("EdgeCachePurger", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("purges every URL an image is served at: the original and each width", async () => {
    const fetch = cloudflareAnswers(200, { success: true });

    await purgerWith(CLOUDFLARE).purge(["img1"]);

    expect(
      fetch.mock.calls.map(([url, init]) => [
        url,
        init?.method,
        init?.headers,
        JSON.parse(String(init?.body)),
      ]),
    ).toEqual([
      [
        "https://api.cloudflare.com/client/v4/zones/zone-1/purge_cache",
        "POST",
        {
          Authorization: "Bearer cf-token",
          "Content-Type": "application/json",
        },
        {
          files: [
            "https://api.loreum.test/v1/images/img1",
            "https://api.loreum.test/v1/images/img1?w=160",
            "https://api.loreum.test/v1/images/img1?w=640",
            "https://api.loreum.test/v1/images/img1?w=1600",
          ],
        },
      ],
    ]);
  });

  it("sends at most 30 URLs per request", async () => {
    const fetch = cloudflareAnswers(200, { success: true });
    const ids = Array.from({ length: 10 }, (_, i) => `img${i}`);

    await purgerWith(CLOUDFLARE).purge(ids);

    expect(
      fetch.mock.calls.map(
        ([, init]) => JSON.parse(String(init?.body)).files.length,
      ),
    ).toEqual([30, 10]);
  });

  it("skips with a log line when the zone and token are not set", async () => {
    const fetch = vi.spyOn(globalThis, "fetch");
    const logged = vi
      .spyOn(Logger.prototype, "log")
      .mockImplementation(() => undefined);

    await purgerWith({ PUBLIC_API_URL: "https://api.loreum.test" }).purge([
      "img1",
    ]);

    expect(fetch).not.toHaveBeenCalled();
    expect(logged.mock.calls).toEqual([
      [
        "Skipped purging 1 images from the edge cache: CLOUDFLARE_ZONE_ID and CLOUDFLARE_API_TOKEN are not set",
      ],
    ]);
  });

  it("throws when Cloudflare refuses, so the queue tries again", async () => {
    cloudflareAnswers(403, { success: false, errors: [{ code: 10000 }] });

    await expect(purgerWith(CLOUDFLARE).purge(["img1"])).rejects.toThrow(
      "Cloudflare answered 403 to a cache purge",
    );
  });
});
