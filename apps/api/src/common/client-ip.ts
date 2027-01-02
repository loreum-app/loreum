import { BlockList, isIP } from "net";
import type { INestApplication } from "@nestjs/common";
import type { Express, Request } from "express";

/**
 * Cloudflare's edge ranges, as published at https://www.cloudflare.com/ips/
 * (checked 2026-12-12). Cloudflare announces changes there in advance; update
 * this list when it does.
 */
export const CLOUDFLARE_RANGES = [
  "173.245.48.0/20",
  "103.21.244.0/22",
  "103.22.200.0/22",
  "103.31.4.0/22",
  "141.101.64.0/18",
  "108.162.192.0/18",
  "190.93.240.0/20",
  "188.114.96.0/20",
  "197.234.240.0/22",
  "198.41.128.0/17",
  "162.158.0.0/15",
  "104.16.0.0/13",
  "104.24.0.0/14",
  "172.64.0.0/13",
  "131.0.72.0/22",
  "2400:cb00::/32",
  "2606:4700::/32",
  "2803:f800::/32",
  "2405:b500::/32",
  "2405:8100::/32",
  "2a06:98c0::/29",
  "2c0f:f248::/32",
];

const CLOUDFLARE_LISTS = [
  "https://www.cloudflare.com/ips-v4/",
  "https://www.cloudflare.com/ips-v6/",
];

/**
 * Compares CLOUDFLARE_RANGES with the lists Cloudflare publishes and warns
 * through `warn` when they differ, so an operator knows to update the
 * compiled list. Run in the background at startup; it never throws and
 * never changes which ranges are trusted.
 */
export async function checkCloudflareRanges(
  warn: (message: string) => void,
  fetchList: (url: string) => Promise<Response> = (url) =>
    fetch(url, { signal: AbortSignal.timeout(10_000) }),
): Promise<void> {
  let published: Set<string>;
  try {
    const lists = await Promise.all(
      CLOUDFLARE_LISTS.map(async (url) => {
        const response = await fetchList(url);
        if (!response.ok) throw new Error(`${url} answered ${response.status}`);
        return response.text();
      }),
    );
    published = new Set(
      lists
        .join("\n")
        .split(/\s+/)
        .filter((range) => range && isProxyTrustEntry(range)),
    );
  } catch (error) {
    warn(
      `Could not check Cloudflare's published IP ranges: ${(error as Error).message}`,
    );
    return;
  }
  const compiled = new Set(CLOUDFLARE_RANGES);
  const added = [...published].filter((range) => !compiled.has(range));
  const removed = CLOUDFLARE_RANGES.filter((range) => !published.has(range));
  if (added.length || removed.length) {
    warn(
      `Cloudflare's published IP ranges differ from CLOUDFLARE_RANGES in common/client-ip.ts. ` +
        `New: ${added.join(", ") || "none"}. Withdrawn: ${removed.join(", ") || "none"}. ` +
        `Requests from new ranges count against the edge's address until the list is updated.`,
    );
  }
}

const LOOPBACK = ["127.0.0.0/8", "::1/128"];

// A longer chain is not a real deployment; stop reading it.
const MAX_FORWARDED_HOPS = 20;

/** Proxies whose forwarding headers the API believes. See TRUST_PROXY. */
export interface ProxyTrust {
  isProxy(address: string): boolean;
  isCloudflare(address: string): boolean;
}

/**
 * Builds the trust test from TRUST_PROXY entries (already validated by
 * AppConfig): "loopback", "cloudflare", IP addresses, and CIDR ranges.
 */
export function compileProxyTrust(entries: string[]): ProxyTrust {
  const proxies = new BlockList();
  const cloudflare = new BlockList();
  let trustCloudflare = false;
  for (const entry of entries) {
    if (entry === "cloudflare") {
      trustCloudflare = true;
      CLOUDFLARE_RANGES.forEach((range) => addRange(cloudflare, range));
    } else if (entry === "loopback") {
      LOOPBACK.forEach((range) => addRange(proxies, range));
    } else {
      addRange(proxies, entry);
    }
  }
  return {
    isProxy: (address) => contains(proxies, address),
    isCloudflare: (address) => trustCloudflare && contains(cloudflare, address),
  };
}

/** Whether a TRUST_PROXY entry is one compileProxyTrust understands. */
export function isProxyTrustEntry(entry: string): boolean {
  if (entry === "loopback" || entry === "cloudflare") return true;
  const [address, prefix, extra] = entry.split("/");
  const family = isIP(address ?? "");
  if (!family || extra !== undefined) return false;
  if (prefix === undefined) return true;
  const bits = Number(prefix);
  return /^\d+$/.test(prefix) && bits <= (family === 4 ? 32 : 128);
}

/**
 * The address of the client that sent a request. Starting from the peer
 * that opened the connection, each trusted proxy hands over to the address
 * it received the request from, the last X-Forwarded-For entry it added.
 * When that walk reaches a Cloudflare edge (with "cloudflare" trusted), the
 * client is the one Cloudflare names in CF-Connecting-IP. Headers sent by
 * anyone else are ignored, so a client cannot choose its own address.
 */
export function resolveClientIp(
  req: Pick<Request, "headers"> & { socket?: { remoteAddress?: string } },
  trust: ProxyTrust,
): string | undefined {
  let hop = normalize(req.socket?.remoteAddress);
  if (!hop) return undefined;
  const forwarded = headerValues(req.headers["x-forwarded-for"]).slice(
    -MAX_FORWARDED_HOPS,
  );
  for (let next = forwarded.length; ; next--) {
    if (trust.isCloudflare(hop)) {
      const client = normalize(
        headerValues(req.headers["cf-connecting-ip"])[0],
      );
      return client && isIP(client) ? client : hop;
    }
    if (!trust.isProxy(hop) || next === 0) return hop;
    const previous = normalize(forwarded[next - 1]);
    if (!previous || !isIP(previous)) return hop;
    hop = previous;
  }
}

/**
 * Makes req.ip the resolved client address for every reader: the rate
 * limiter, sessions, and logs. Express defines req.ip as a getter on its
 * request prototype, which an app may override; Express's own "trust proxy"
 * setting stays off.
 */
export function installClientIp(
  app: INestApplication,
  trustedProxies: string[],
): void {
  const trust = compileProxyTrust(trustedProxies);
  const express = app.getHttpAdapter().getInstance() as Express;
  Object.defineProperty(express.request, "ip", {
    configurable: true,
    enumerable: true,
    get(this: Request) {
      return resolveClientIp(this, trust);
    },
  });
}

/**
 * What a limit per client counts an address as: an IPv4 address itself, and
 * the /64 network of an IPv6 address, which is the least a provider gives one
 * customer, who may send from any address in it.
 */
export function clientNetwork(address: string): string {
  if (isIP(address) !== 6) return address;
  const [head = "", tail] = address.replace(/%.*$/, "").split("::");
  const groups = head ? head.split(":") : [];
  if (tail !== undefined) {
    const after = tail ? tail.split(":") : [];
    // An IPv4 tail such as ::192.0.2.1 is written in place of two groups.
    const written =
      groups.length + after.length + (address.includes(".") ? 1 : 0);
    groups.push(...Array<string>(8 - written).fill("0"), ...after);
  }
  const network = groups.slice(0, 4).map((g) => parseInt(g, 16).toString(16));
  return `${network.join(":")}::/64`;
}

function addRange(list: BlockList, range: string) {
  const [address = "", prefix] = range.split("/");
  const type = isIP(address) === 6 ? "ipv6" : "ipv4";
  if (prefix === undefined) list.addAddress(address, type);
  else list.addSubnet(address, Number(prefix), type);
}

function contains(list: BlockList, address: string): boolean {
  const family = isIP(address);
  return family !== 0 && list.check(address, family === 6 ? "ipv6" : "ipv4");
}

/** Trims an address and unwraps IPv4-mapped IPv6 (::ffff:203.0.113.9). */
function normalize(address: string | undefined): string | undefined {
  const trimmed = address?.trim();
  if (!trimmed) return undefined;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(trimmed);
  return mapped?.[1] ?? trimmed;
}

function headerValues(value: string | string[] | undefined): string[] {
  const joined = Array.isArray(value) ? value.join(",") : (value ?? "");
  return joined
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}
