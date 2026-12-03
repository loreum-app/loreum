import { describe, it, expect } from "vitest";
import type { LookupAddress } from "node:dns";
import {
  isPublicAddress,
  pinnedLookup,
  RemoteImageFetcher,
  RemoteImageTransport,
  RemoteResponse,
} from "./remote-image";

describe("isPublicAddress", () => {
  it.each([
    ["8.8.8.8", true],
    ["100.128.0.1", true],
    ["172.32.0.1", true],
    ["2606:4700::1111", true],
    ["0.0.0.0", false],
    ["10.1.2.3", false],
    ["100.64.0.1", false],
    ["127.0.0.1", false],
    ["169.254.169.254", false],
    ["172.16.0.1", false],
    ["192.168.1.1", false],
    ["198.18.0.1", false],
    ["224.0.0.1", false],
    ["255.255.255.255", false],
    ["::", false],
    ["::1", false],
    ["fe80::1", false],
    ["fe80::1%eth0", false],
    ["fc00::1", false],
    ["fd12:3456::1", false],
    ["ff02::1", false],
    ["::ffff:127.0.0.1", false],
    ["::ffff:7f00:1", false],
    ["::ffff:10.0.0.1", false],
    ["64:ff9b::a00:1", false],
    ["2001:db8::1", false],
    ["2002:a00:1::", false],
    ["2001:0:4136:e378::1", false],
    ["example.com", false],
  ])("judges %s public: %s", (address, expected) => {
    expect(isPublicAddress(address)).toBe(expected);
  });
});

describe("pinnedLookup", () => {
  it("answers every lookup with the checked address, whatever host is asked", () => {
    const lookup = pinnedLookup("93.184.215.14");
    const single: unknown[] = [];
    const all: unknown[] = [];

    lookup("rebound.example", {}, (err, address, family) =>
      single.push(err, address, family),
    );
    lookup("rebound.example", { all: true }, (err, address) =>
      all.push(err, address),
    );

    expect(single).toEqual([null, "93.184.215.14", 4]);
    expect(all).toEqual([
      null,
      [{ address: "93.184.215.14", family: 4 }] satisfies LookupAddress[],
    ]);
  });
});

describe("RemoteImageFetcher", () => {
  function response(
    status: number,
    options: { location?: string; body?: Buffer } = {},
  ): RemoteResponse {
    return {
      status,
      location: options.location ?? null,
      body: (async function* () {
        if (options.body) yield options.body;
      })(),
      discard: () => {},
    };
  }

  /** DNS answers and responses by URL; records where each request went. */
  function transport(
    dns: Record<string, string[]>,
    pages: Record<string, RemoteResponse>,
  ) {
    const requests: [string, string][] = [];
    const fake: RemoteImageTransport = {
      resolve: async (host) => dns[host] ?? [],
      get: async (url, address) => {
        requests.push([url.href, address]);
        return pages[url.href] ?? response(404);
      },
    };
    return { fake, requests };
  }

  it("follows redirects to public hosts and connects to each checked address", async () => {
    const { fake, requests } = transport(
      {
        "img.example": ["93.184.215.14"],
        "cdn.example": ["2606:4700::1111"],
      },
      {
        "https://img.example/a.png": response(302, {
          location: "https://cdn.example/a.png",
        }),
        "https://cdn.example/a.png": response(200, {
          body: Buffer.from("bytes"),
        }),
      },
    );

    const body = await new RemoteImageFetcher(fake).fetch(
      "https://img.example/a.png",
    );

    expect(body).toEqual(Buffer.from("bytes"));
    expect(requests).toEqual([
      ["https://img.example/a.png", "93.184.215.14"],
      ["https://cdn.example/a.png", "2606:4700::1111"],
    ]);
  });

  it("refuses a host whose DNS answer mixes public and private addresses", async () => {
    const { fake, requests } = transport(
      { "mixed.example": ["93.184.215.14", "10.0.0.5"] },
      {},
    );

    await expect(
      new RemoteImageFetcher(fake).fetch("https://mixed.example/a.png"),
    ).rejects.toThrow(
      "The image URL leads to a private or reserved network address, which cannot be fetched.",
    );
    expect(requests).toEqual([]);
  });

  it("refuses a fourth redirect", async () => {
    const hop = (n: number) =>
      response(301, { location: `https://img.example/${n + 1}` });
    const { fake, requests } = transport(
      { "img.example": ["93.184.215.14"] },
      {
        "https://img.example/0": hop(0),
        "https://img.example/1": hop(1),
        "https://img.example/2": hop(2),
        "https://img.example/3": hop(3),
      },
    );

    await expect(
      new RemoteImageFetcher(fake).fetch("https://img.example/0"),
    ).rejects.toThrow("The image URL redirected more than 3 times.");
    expect(requests.map(([url]) => url)).toEqual([
      "https://img.example/0",
      "https://img.example/1",
      "https://img.example/2",
      "https://img.example/3",
    ]);
  });

  it("refuses an error status", async () => {
    const { fake } = transport({ "img.example": ["93.184.215.14"] }, {});

    await expect(
      new RemoteImageFetcher(fake).fetch("https://img.example/missing.png"),
    ).rejects.toThrow("The image URL answered with HTTP status 404.");
  });
});
