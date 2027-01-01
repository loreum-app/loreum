import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { FamilyTreePayload, WikiOverview } from "@loreum/types";
import { WikiFamilyTree } from "@/components/wiki/wiki-family-tree";
import { decodeRouteParams } from "@/lib/route-params";
import { wikiGet } from "@/lib/wiki-api";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = decodeRouteParams(await params);
  const world = await wikiGet<WikiOverview>(`/worlds/${slug}`);
  if (!world) return {};
  return {
    title: "Family tree",
    description: `Parents, partners, and children in ${world.name}.`,
  };
}

/**
 * The families of a world, full screen below the wiki header. The list is in
 * the server HTML; the endpoint applies the wiki's secrecy rules.
 */
export default async function FamilyTreePage({ params }: Props) {
  const { slug } = decodeRouteParams(await params);
  const payload = await wikiGet<FamilyTreePayload>(
    `/worlds/${slug}/family-tree`,
  );
  if (!payload) notFound();
  return <WikiFamilyTree payload={payload} worldSlug={slug} />;
}
