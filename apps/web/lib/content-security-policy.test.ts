import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "@/proxy";
import { contentSecurityPolicy } from "./content-security-policy";

const directivesOf = (policy: string) =>
  Object.fromEntries(
    policy.split("; ").map((directive) => {
      const [name, ...sources] = directive.split(" ");
      return [name!, sources];
    }),
  );

describe("the Content-Security-Policy", () => {
  it("allows scripts from this site, the visit counter, or with the nonce, and what the app loads", () => {
    const policy = contentSecurityPolicy({
      nonce: "abc",
      apiOrigin: "https://api.example.test",
      errorReportingDsn: "https://key@errors.example.test/12",
      development: false,
    });

    expect(directivesOf(policy)).toEqual({
      "default-src": ["'self'"],
      "script-src": [
        "'self'",
        "'nonce-abc'",
        "https://static.cloudflareinsights.com",
      ],
      "style-src": ["'self'", "'unsafe-inline'"],
      "img-src": [
        "'self'",
        "data:",
        "blob:",
        "https:",
        "https://api.example.test",
      ],
      "font-src": ["'self'", "data:"],
      "connect-src": [
        "'self'",
        "https://api.example.test",
        "wss://api.example.test",
        "https://errors.example.test",
      ],
      "worker-src": ["'self'", "blob:"],
      "object-src": ["'none'"],
      "frame-src": ["'none'"],
      "base-uri": ["'self'"],
      "form-action": ["'self'"],
      "frame-ancestors": ["'none'"],
    });
  });

  it("gives each answer a nonce of its own, and the page the same policy and nonce", () => {
    const answers = [1, 2].map(() =>
      proxy(
        new NextRequest("https://loreum.example/", {
          headers: { "x-nonce": "chosen-by-the-client" },
        }),
      ),
    );

    const nonces = answers.map((answer) => {
      const policy = answer.headers.get("content-security-policy")!;
      const nonce = /'nonce-([^']+)'/.exec(policy)![1];
      // Next passes changed request headers to the page under these names.
      expect(answer.headers.get("x-middleware-request-x-nonce")).toBe(nonce);
      expect(
        answer.headers.get("x-middleware-request-content-security-policy"),
      ).toBe(policy);
      return nonce;
    });
    expect(nonces[0]).not.toBe(nonces[1]);
  });
});
