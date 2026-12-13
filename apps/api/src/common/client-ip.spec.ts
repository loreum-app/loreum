import { describe, expect, it } from "vitest";
import {
  CLOUDFLARE_RANGES,
  checkCloudflareRanges,
  compileProxyTrust,
  resolveClientIp,
} from "./client-ip";

const CLIENT = "198.51.100.23";
const ATTACKER = "203.0.113.66";
const SPOOFED = "192.0.2.1";
const CF_EDGE = "172.70.1.5";

function request(peer: string, headers: Record<string, string> = {}) {
  return { socket: { remoteAddress: peer }, headers };
}

describe("resolveClientIp", () => {
  const behindNginx = compileProxyTrust(["loopback"]);
  const behindCloudflare = compileProxyTrust(["loopback", "cloudflare"]);

  it("uses the connecting address when no proxy sits in front", () => {
    expect(resolveClientIp(request(CLIENT), behindNginx)).toBe(CLIENT);
  });

  it("ignores X-Forwarded-For and CF-Connecting-IP from a peer that is not a trusted proxy", () => {
    const req = request(ATTACKER, {
      "x-forwarded-for": SPOOFED,
      "cf-connecting-ip": SPOOFED,
    });

    expect(resolveClientIp(req, behindCloudflare)).toBe(ATTACKER);
  });

  it("takes the address a trusted local proxy received the request from", () => {
    const req = request("127.0.0.1", {
      "x-forwarded-for": `${SPOOFED}, ${CLIENT}`,
    });

    expect(resolveClientIp(req, behindNginx)).toBe(CLIENT);
  });

  it("takes the client Cloudflare names when the request came through a Cloudflare edge", () => {
    const req = request("127.0.0.1", {
      "x-forwarded-for": `${SPOOFED}, ${CLIENT}, ${CF_EDGE}`,
      "cf-connecting-ip": CLIENT,
    });

    expect(resolveClientIp(req, behindCloudflare)).toBe(CLIENT);
  });

  it("takes CF-Connecting-IP when a Cloudflare edge connects directly", () => {
    const req = request(CF_EDGE, { "cf-connecting-ip": CLIENT });

    expect(resolveClientIp(req, behindCloudflare)).toBe(CLIENT);
  });

  it("ignores CF-Connecting-IP from a client that reached the origin's proxy without Cloudflare", () => {
    const req = request("127.0.0.1", {
      "x-forwarded-for": ATTACKER,
      "cf-connecting-ip": SPOOFED,
    });

    expect(resolveClientIp(req, behindCloudflare)).toBe(ATTACKER);
  });

  it("treats a Cloudflare edge as an ordinary client unless cloudflare is trusted", () => {
    const req = request("127.0.0.1", {
      "x-forwarded-for": `${CLIENT}, ${CF_EDGE}`,
      "cf-connecting-ip": CLIENT,
    });

    expect(resolveClientIp(req, behindNginx)).toBe(CF_EDGE);
  });

  it("walks through proxies in a configured range", () => {
    const trust = compileProxyTrust(["loopback", "10.0.0.0/8"]);
    const req = request("127.0.0.1", {
      "x-forwarded-for": `${SPOOFED}, ${CLIENT}, 10.1.2.3`,
    });

    expect(resolveClientIp(req, trust)).toBe(CLIENT);
  });

  it("stops at a forwarded entry that is not an address", () => {
    const req = request("127.0.0.1", { "x-forwarded-for": "unknown" });

    expect(resolveClientIp(req, behindNginx)).toBe("127.0.0.1");
  });

  it("reports IPv4 clients on a dual-stack socket in IPv4 form", () => {
    expect(resolveClientIp(request(`::ffff:${CLIENT}`), behindNginx)).toBe(
      CLIENT,
    );
  });
});

describe("checkCloudflareRanges", () => {
  const v4 = CLOUDFLARE_RANGES.filter((range) => !range.includes(":"));
  const v6 = CLOUDFLARE_RANGES.filter((range) => range.includes(":"));

  function serving(lists: { v4: string[]; v6: string[] }) {
    return async (url: string) =>
      new Response(
        (url.includes("v6") ? lists.v6 : lists.v4).join("\n") + "\n",
      );
  }

  it("says nothing when the published ranges match the compiled list", async () => {
    const warnings: string[] = [];

    await checkCloudflareRanges((m) => warnings.push(m), serving({ v4, v6 }));

    expect(warnings).toEqual([]);
  });

  it("warns with the ranges added and withdrawn", async () => {
    const warnings: string[] = [];
    const published = {
      v4: [...v4.filter((range) => range !== "131.0.72.0/22"), "198.18.0.0/15"],
      v6,
    };

    await checkCloudflareRanges((m) => warnings.push(m), serving(published));

    expect(warnings).toEqual([
      "Cloudflare's published IP ranges differ from CLOUDFLARE_RANGES in common/client-ip.ts. New: 198.18.0.0/15. Withdrawn: 131.0.72.0/22. Requests from new ranges count against the edge's address until the list is updated.",
    ]);
  });

  it("warns, without throwing, when the lists cannot be fetched", async () => {
    const warnings: string[] = [];

    await checkCloudflareRanges(
      (m) => warnings.push(m),
      async () => new Response("unavailable", { status: 503 }),
    );

    expect(warnings).toEqual([
      "Could not check Cloudflare's published IP ranges: https://www.cloudflare.com/ips-v4/ answered 503",
    ]);
  });
});
