import process from "node:process";

const apiUrl = new URL(
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:3021/v1",
);
const apiPath = apiUrl.pathname.replace(/\/+$/, "");

/** @type {import('next').NextConfig} */
const nextConfig = {
  images: {
    // Uploaded images are served by the API at <API_URL>/images/<id>. The
    // optimiser fetches them without cookies, so only public worlds' images
    // (the wiki) use it; workspace images load directly.
    remotePatterns: [
      {
        protocol: apiUrl.protocol.replace(":", ""),
        hostname: apiUrl.hostname,
        port: apiUrl.port,
        pathname: `${apiPath}/images/**`,
      },
    ],
    // The optimiser refuses local addresses by default (SSRF protection).
    // Allow them only when the configured API itself is local, as in
    // development; a deployed API has a public host and keeps the default.
    dangerouslyAllowLocalIP: ["localhost", "127.0.0.1", "[::1]"].includes(
      apiUrl.hostname,
    ),
  },
};

export default nextConfig;
