import type { MetadataRoute } from "next";
import { features } from "@/components/features/data";
import { GENERATORS } from "@/lib/generators";
import { SITE_URL } from "@/lib/site";

/** Public pages that are the same for everyone. Worlds are not listed. */
const PAGES = [
  "/",
  "/features",
  "/generators",
  "/templates",
  "/pricing",
  "/compare",
  "/migrate",
  "/about",
  "/worlds",
  "/blog",
  "/blog/ai-worldbuilding-mcp",
  "/blog/organize-dnd-campaign",
  "/blog/worldbuilding-tips-for-writers",
  "/docs",
  "/docs/api-keys",
  "/docs/change-history",
  "/docs/export",
  "/docs/lore",
  "/docs/maps",
  "/docs/mcp",
  "/docs/mcp/tools",
  "/docs/members",
  "/docs/public-wiki",
  "/docs/relationships",
  "/docs/sheets",
  "/docs/storyboard",
  "/docs/style-guide",
  "/docs/timeline",
  "/docs/worlds",
  "/docs/writing-together",
  "/roadmap",
  "/whats-new",
  "/privacy",
  "/terms",
];

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    ...PAGES,
    ...features.map(({ slug }) => `/features/${slug}`),
    ...GENERATORS.map(({ slug }) => `/generators/${slug}`),
  ].map((path) => ({ url: new URL(path, SITE_URL).href }));
}
