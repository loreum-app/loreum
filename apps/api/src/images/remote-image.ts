import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { BlockList, isIP, LookupFunction } from "node:net";
import {
  BadRequestException,
  HttpException,
  Inject,
  Injectable,
  PayloadTooLargeException,
} from "@nestjs/common";
import { MAX_IMAGE_BYTES } from "./image-files";

/** Redirects followed before a fetch is refused. */
export const MAX_REDIRECTS = 3;

/** Time allowed for the whole fetch, redirects and body included. */
export const FETCH_TIMEOUT_MS = 15_000;

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/**
 * IPv4 ranges that do not lead to a host on the public internet: this
 * network, private, CGNAT, loopback, link-local, IETF protocol assignments,
 * documentation, benchmarking, multicast, and reserved (with broadcast).
 */
const NON_PUBLIC_IPV4: [string, number][] = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
];

/**
 * Ranges inside 2000::/3 that are not ordinary public hosts: Teredo and 6to4
 * embed an IPv4 address the IPv4 rules would have to judge, and the
 * documentation range is never routed.
 */
const NON_PUBLIC_GLOBAL_IPV6: [string, number][] = [
  ["2001::", 32],
  ["2001:db8::", 32],
  ["2002::", 16],
];

const nonPublicIpv4 = new BlockList();
for (const [network, prefix] of NON_PUBLIC_IPV4) {
  nonPublicIpv4.addSubnet(network, prefix, "ipv4");
}
const globalUnicastIpv6 = new BlockList();
globalUnicastIpv6.addSubnet("2000::", 3, "ipv6");
const nonPublicGlobalIpv6 = new BlockList();
for (const [network, prefix] of NON_PUBLIC_GLOBAL_IPV6) {
  nonPublicGlobalIpv6.addSubnet(network, prefix, "ipv6");
}

/**
 * Whether an IP address belongs to a host on the public internet. IPv6 is
 * judged by allowlist: only global unicast (2000::/3) passes, which excludes
 * the unspecified and loopback addresses, IPv4-mapped and NAT64 addresses,
 * link-local, unique-local, and multicast. Anything that is not an IP
 * address, including a link-local address with a zone, is not public.
 */
export function isPublicAddress(address: string): boolean {
  if (address.includes("%")) return false;
  switch (isIP(address)) {
    case 4:
      return !nonPublicIpv4.check(address, "ipv4");
    case 6:
      return (
        globalUnicastIpv6.check(address, "ipv6") &&
        !nonPublicGlobalIpv6.check(address, "ipv6")
      );
    default:
      return false;
  }
}

/** One HTTP response, as much of it as the fetcher reads. */
export interface RemoteResponse {
  status: number;
  /** The Location header, for redirects. */
  location: string | null;
  body: AsyncIterable<Uint8Array>;
  /** Releases the connection without reading the rest of the body. */
  discard(): void;
}

/**
 * The network boundary of a fetch, separate so tests can stand in for it
 * while the checks in RemoteImageFetcher stay real.
 */
export interface RemoteImageTransport {
  /** Every address the host name resolves to. */
  resolve(hostname: string): Promise<string[]>;
  /**
   * Sends one GET for `url`, connecting only to `address`. TLS still
   * verifies the certificate against the URL's host name.
   */
  get(url: URL, address: string, signal: AbortSignal): Promise<RemoteResponse>;
}

export const REMOTE_IMAGE_TRANSPORT = Symbol("REMOTE_IMAGE_TRANSPORT");

/**
 * A lookup that answers with one fixed address. The connection uses the
 * address the fetcher already checked, so the host name is not resolved a
 * second time and a DNS answer that changes in between (DNS rebinding)
 * cannot send the request somewhere else.
 */
export function pinnedLookup(address: string): LookupFunction {
  const family = isIP(address);
  return (_hostname, options, callback) => {
    if (options.all) callback(null, [{ address, family }]);
    else callback(null, address, family);
  };
}

export class NodeRemoteImageTransport implements RemoteImageTransport {
  async resolve(hostname: string): Promise<string[]> {
    const found = await lookup(hostname, { all: true, verbatim: true });
    return found.map((entry) => entry.address);
  }

  get(url: URL, address: string, signal: AbortSignal): Promise<RemoteResponse> {
    return new Promise((resolve, reject) => {
      const req = request(
        url,
        {
          method: "GET",
          // A fresh connection per request: a pooled socket could have been
          // opened to an address this request did not check.
          agent: false,
          lookup: pinnedLookup(address),
          signal,
          headers: { accept: "image/*", "user-agent": "Loreum image import" },
        },
        (res) =>
          resolve({
            status: res.statusCode ?? 0,
            location: res.headers.location ?? null,
            body: res,
            discard: () => res.destroy(),
          }),
      );
      req.on("error", reject);
      req.end();
    });
  }
}

/**
 * Downloads an image from a public https URL for an upload. It refuses
 * other schemes, hosts that resolve to non-public addresses (checked again
 * on every redirect), more than MAX_REDIRECTS redirects, bodies over
 * MAX_IMAGE_BYTES, and fetches slower than FETCH_TIMEOUT_MS. Refusals are
 * HttpExceptions with a message for the caller. It does not judge the
 * bytes: the upload detects the image type from them.
 */
@Injectable()
export class RemoteImageFetcher {
  constructor(
    @Inject(REMOTE_IMAGE_TRANSPORT) private transport: RemoteImageTransport,
  ) {}

  async fetch(rawUrl: string): Promise<Buffer> {
    const signal = AbortSignal.timeout(FETCH_TIMEOUT_MS);
    let url = httpsUrl(rawUrl);
    try {
      for (let redirects = 0; ; redirects++) {
        const address = await this.publicAddressOf(url);
        const res = await this.transport.get(url, address, signal);
        if (REDIRECT_STATUSES.has(res.status)) {
          res.discard();
          if (redirects === MAX_REDIRECTS) {
            throw new BadRequestException(
              `The image URL redirected more than ${MAX_REDIRECTS} times.`,
            );
          }
          if (!res.location) {
            throw new BadRequestException(
              "The image URL answered with a redirect but no Location header.",
            );
          }
          url = httpsUrl(res.location, url);
          continue;
        }
        if (res.status < 200 || res.status > 299) {
          res.discard();
          throw new BadRequestException(
            `The image URL answered with HTTP status ${res.status}.`,
          );
        }
        return await readCapped(res);
      }
    } catch (err) {
      if (err instanceof HttpException) throw err;
      if (signal.aborted) {
        throw new BadRequestException(
          `Downloading the image took longer than ${FETCH_TIMEOUT_MS / 1000} seconds.`,
        );
      }
      const code = (err as NodeJS.ErrnoException).code;
      throw new BadRequestException(
        `Could not download the image${code ? ` (${code})` : ""}.`,
      );
    }
  }

  /**
   * The address to connect to. Every address the host resolves to must be
   * public: the operating system could otherwise pick a private one. The
   * address itself is left out of refusals so they do not reveal internal
   * DNS records.
   */
  private async publicAddressOf(url: URL): Promise<string> {
    const host = url.hostname.replace(/^\[(.*)\]$/, "$1");
    let addresses: string[];
    if (isIP(host)) {
      addresses = [host];
    } else {
      try {
        addresses = await this.transport.resolve(host);
      } catch {
        throw new BadRequestException(`Could not find the host ${host}.`);
      }
    }
    const [first] = addresses;
    if (first === undefined) {
      throw new BadRequestException(`Could not find the host ${host}.`);
    }
    if (!addresses.every(isPublicAddress)) {
      throw new BadRequestException(
        "The image URL leads to a private or reserved network address, which cannot be fetched.",
      );
    }
    return first;
  }
}

/** Parses a URL (relative to `base` for redirects) that must use https. */
function httpsUrl(raw: string, base?: URL): URL {
  let url: URL;
  try {
    url = new URL(raw, base);
  } catch {
    throw new BadRequestException(
      base
        ? "The image URL redirected to an invalid URL."
        : "The image URL is not a valid URL.",
    );
  }
  if (url.protocol !== "https:") {
    throw new BadRequestException(
      base
        ? "The image URL redirected to a URL that is not https, which cannot be fetched."
        : "Only https URLs can be fetched.",
    );
  }
  return url;
}

/** Reads the body, giving up as soon as it passes MAX_IMAGE_BYTES. */
async function readCapped(res: RemoteResponse): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of res.body) {
    total += chunk.byteLength;
    if (total > MAX_IMAGE_BYTES) {
      res.discard();
      throw new PayloadTooLargeException("Images can be at most 8 MB.");
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, total);
}
