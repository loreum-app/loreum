import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowUpRight, Globe } from "lucide-react";
import type { PublicProfile } from "@loreum/types";
import { cn } from "@/lib/utils";
import { tileGridClass } from "@/lib/tile-grid";
import { markdownPlainText } from "@/lib/article-outline";
import { TileGridFillers } from "@/components/tile-grid-fillers";
import { wikiGet } from "@/lib/wiki-api";
import { PageHeader } from "@/components/page-header";
import { ProfileAvatar } from "@/components/world-byline";

/**
 * Rendered for each request, because the wiki's API reads are made for the
 * visitor and count against their own rate limit (see wikiGet). The data
 * itself is cached and shared between visitors.
 */
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ handle: string }> };

function getProfile(handle: string) {
  return wikiGet<PublicProfile>(`/creators/${encodeURIComponent(handle)}`);
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { handle } = await params;
  const profile = await getProfile(handle);
  if (!profile) return { title: "Profile not found", robots: { index: false } };

  const description =
    profile.bio ?? `Worlds by ${profile.displayName} on Loreum.`;
  return {
    title: `${profile.displayName} (@${profile.handle})`,
    description,
    openGraph: {
      title: profile.displayName,
      description,
      type: "profile",
      siteName: "Loreum",
    },
  };
}

export default async function CreatorPage({ params }: Params) {
  const { handle } = await params;
  const profile = await getProfile(handle);
  if (!profile) notFound();

  return (
    <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 sm:py-24">
      <PageHeader
        eyebrow={`@${profile.handle}`}
        title={
          <span className="flex items-center gap-4">
            <ProfileAvatar
              avatar={profile.avatar}
              className="size-14 text-lg"
            />
            {profile.displayName}
          </span>
        }
        lede={profile.bio}
      >
        {profile.links.length > 0 && (
          <ul className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
            {profile.links.map((link) => (
              <li key={`${link.label}-${link.url}`}>
                <a
                  href={link.url}
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                  className="inline-flex items-center gap-1 font-medium underline decoration-signal decoration-2 underline-offset-4"
                >
                  {link.label}
                  <ArrowUpRight aria-hidden className="size-3.5" />
                </a>
              </li>
            ))}
          </ul>
        )}
      </PageHeader>

      <section className="mt-16">
        <p className="eyebrow text-muted-foreground">
          <span className="mr-3 text-signal-text">01</span>Worlds
        </p>
        {profile.worlds.length === 0 ? (
          <div className="mt-6 flex flex-col items-center justify-center rounded-xl border border-dashed py-16 text-center">
            <Globe aria-hidden className="mb-4 size-10 text-muted-foreground" />
            <p className="text-lg font-medium">No public worlds yet</p>
          </div>
        ) : (
          <ul
            className={cn(
              "mt-6 grid gap-px overflow-hidden rounded-xl border bg-border",
              tileGridClass(profile.worlds.length),
            )}
          >
            {profile.worlds.map((world) => (
              <li key={world.slug} className="bg-card">
                <Link
                  href={`/worlds/${world.slug}`}
                  className="group flex h-full flex-col p-6 transition-colors hover:bg-muted/50"
                >
                  <span className="flex items-start justify-between gap-4">
                    <span className="font-display text-lg font-semibold tracking-[-0.02em]">
                      {world.name}
                    </span>
                    <ArrowUpRight
                      aria-hidden
                      className="size-4 shrink-0 text-muted-foreground transition-colors group-hover:text-signal"
                    />
                  </span>
                  {world.description && (
                    <span className="mt-2 line-clamp-2 text-sm leading-relaxed text-muted-foreground">
                      {markdownPlainText(world.description)}
                    </span>
                  )}
                </Link>
              </li>
            ))}
            <TileGridFillers count={profile.worlds.length} />
          </ul>
        )}
      </section>
    </div>
  );
}
