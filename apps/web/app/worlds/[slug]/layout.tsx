import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { WikiOverview } from "@loreum/types";
import { wikiGet } from "@/lib/wiki-api";
import { WikiShell } from "@/components/wiki/wiki-shell";
import { creatorPath } from "@/lib/profile";
import { decodeRouteParams } from "@/lib/route-params";
import { toProjectTheme } from "@/lib/themes/project-themes";
import { ProjectThemeScope } from "@/lib/themes/project-theme-scope";
import { ProjectThemeScript } from "@/lib/themes/project-theme-script";

/**
 * Rendered for each request, because the wiki's API reads are made for the
 * visitor and count against their own rate limit (see wikiGet). The data
 * itself is cached and shared between visitors.
 */
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug } = decodeRouteParams(await params);
  const world = await wikiGet<WikiOverview>(`/worlds/${slug}`);
  if (!world) return { title: "World not found", robots: { index: false } };

  const description =
    world.description ?? `The ${world.name} wiki, built with Loreum.`;
  const author = world.credit
    ? world.credit.kind === "profile"
      ? { name: world.credit.name, url: creatorPath(world.credit.handle) }
      : { name: world.credit.name, url: world.credit.url ?? undefined }
    : undefined;
  return {
    title: {
      template: `%s · ${world.name}`,
      default: `${world.name} wiki`,
    },
    description,
    ...(author && { authors: [author] }),
    // Unlisted worlds are reachable by link but stay out of search engines.
    robots:
      world.visibility === "UNLISTED"
        ? { index: false, follow: false }
        : { index: true, follow: true },
    openGraph: {
      title: `${world.name} wiki`,
      description,
      type: "website",
      siteName: "Loreum",
    },
  };
}

export default async function WorldLayout({
  children,
  params,
}: Params & { children: React.ReactNode }) {
  const { slug } = decodeRouteParams(await params);
  const world = await wikiGet<WikiOverview>(`/worlds/${slug}`);
  if (!world) notFound();

  // An overview cached before themes were served has no theme; it renders
  // in Loreum rather than leaving the page waiting for one.
  const theme = toProjectTheme(world.theme) ?? "loreum";

  // The script paints the first frame in the world's theme; the scope keeps
  // it applied during client navigation and clears it when the reader leaves.
  return (
    <>
      <ProjectThemeScript slug={world.slug} theme={theme} />
      <ProjectThemeScope slug={world.slug} theme={theme} />
      <WikiShell
        world={{
          name: world.name,
          slug: world.slug,
          types: world.types,
          counts: world.counts,
          credit: world.credit,
        }}
      >
        {children}
      </WikiShell>
    </>
  );
}
