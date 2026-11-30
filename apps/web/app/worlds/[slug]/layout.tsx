import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { WikiOverview } from "@loreum/types";
import { wikiGet } from "@/lib/wiki-api";
import { WikiShell } from "@/components/wiki/wiki-shell";

/**
 * No worlds are rendered at build time; each page is rendered on its first
 * visit and then served from cache, refreshed with the wiki API data
 * (see WIKI_REVALIDATE_SECONDS).
 */
export function generateStaticParams() {
  return [];
}

type Params = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug } = await params;
  const world = await wikiGet<WikiOverview>(`/worlds/${slug}`);
  if (!world) return { title: "World not found", robots: { index: false } };

  const description =
    world.description ?? `The ${world.name} wiki, built with Loreum.`;
  return {
    title: {
      template: `%s · ${world.name}`,
      default: `${world.name} wiki`,
    },
    description,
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
  const { slug } = await params;
  const world = await wikiGet<WikiOverview>(`/worlds/${slug}`);
  if (!world) notFound();

  return (
    <WikiShell
      world={{
        name: world.name,
        slug: world.slug,
        types: world.types,
        counts: world.counts,
      }}
    >
      {children}
    </WikiShell>
  );
}
