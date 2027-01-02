import { readFileSync } from "node:fs";

const { version } = JSON.parse(
  readFileSync(new URL("./package.json", import.meta.url), "utf8"),
);

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Uploaded images do not go through the Next image optimiser, so no remote
  // pattern is configured: the API stores resized copies at upload and
  // serves them at <API_URL>/images/<id>?w=<width> (see lib/images.ts), and
  // browsers load them directly, which also sends the session cookie a
  // private world's images need. next/image is used only for files under
  // /public.

  // The same for every answer. The Content-Security-Policy differs for each
  // page, so proxy.ts sets it.
  headers: async () => [
    {
      source: "/:path*",
      headers: [
        { key: "Strict-Transport-Security", value: "max-age=31536000" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        {
          key: "Permissions-Policy",
          value: "camera=(), microphone=(), geolocation=()",
        },
      ],
    },
  ],

  // The release name in error reports (see lib/error-reporting.ts).
  env: { NEXT_PUBLIC_APP_VERSION: version },
};

export default nextConfig;
