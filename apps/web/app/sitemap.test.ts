import { existsSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import sitemap from "./sitemap";

const DYNAMIC: [RegExp, string][] = [
  [/^\/features\/[^/]+$/, "/features/[slug]"],
  [/^\/generators\/[^/]+$/, "/generators/[kind]"],
];

it("lists only addresses that have a page", () => {
  const missing = sitemap()
    .map(({ url }) => new URL(url).pathname)
    .filter((address) => {
      const route =
        DYNAMIC.find(([pattern]) => pattern.test(address))?.[1] ?? address;
      return !existsSync(path.join(__dirname, route, "page.tsx"));
    });
  expect(missing).toEqual([]);
});

it("lists every generator", () => {
  const addresses = sitemap().map(({ url }) => new URL(url).pathname);
  expect(addresses.filter((one) => one.startsWith("/generators"))).toEqual([
    "/generators",
    "/generators/names",
    "/generators/characters",
    "/generators/places",
    "/generators/organizations",
    "/generators/items",
    "/generators/creatures",
    "/generators/quests",
  ]);
});
