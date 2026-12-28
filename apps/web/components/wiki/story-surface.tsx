import type { StorySurface } from "@/components/storyboard/story-view";
import {
  chapterPath,
  plotlinePath,
  plotPointPath,
  scenePath,
  workPath,
  worldPath,
} from "@/lib/wiki-api";
import { EntityLink } from "./entity-link";
import { RichText } from "./rich-text";

/** The storyboard's texts and links on a world's public wiki. */
export function wikiStorySurface(worldSlug: string): StorySurface {
  return {
    text: (markdown, options) => (
      <RichText worldSlug={worldSlug} {...options}>
        {markdown}
      </RichText>
    ),
    entity: ({ slug }, label, className) => (
      <EntityLink slug={slug} className={className}>
        {label}
      </EntityLink>
    ),
    plotline: (slug) => plotlinePath(worldSlug, slug),
    plotPoint: (slug, id) => plotPointPath(worldSlug, slug, id),
    work: (slug) => workPath(worldSlug, slug),
    chapter: (slug, number) => chapterPath(worldSlug, slug, number),
    scene: (slug, id) => scenePath(worldSlug, slug, id),
    event: (id) => worldPath(worldSlug, `/timeline#event-${id}`),
  };
}
