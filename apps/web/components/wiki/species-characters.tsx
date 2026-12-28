"use client";

import type { SpeciesCharacters } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { useSpeciesCharacters } from "@/lib/use-species-characters";
import { WikiSection } from "./parts";
import { RefRow } from "./ref-row";

/** The characters of a species, on the species' article. */
export function WikiSpeciesCharacters({
  worldSlug,
  entitySlug,
  first,
}: {
  worldSlug: string;
  entitySlug: string;
  /** The characters the article came with. */
  first: SpeciesCharacters;
}) {
  const list = useSpeciesCharacters(
    first,
    `/worlds/${encodeURIComponent(worldSlug)}/entities/${encodeURIComponent(entitySlug)}/species-characters`,
  );
  return (
    <WikiSection id="characters" title="Characters" meta={`${list.total}`}>
      <ul className="divide-y">
        {list.characters.map((character) => (
          <RefRow key={character.id} entity={character} />
        ))}
      </ul>
      {list.failed && (
        <p role="alert" className="mt-3 text-sm text-destructive">
          Couldn&apos;t load more characters. Try again.
        </p>
      )}
      {list.more && (
        <Button
          variant="outline"
          size="sm"
          className="mt-3"
          disabled={list.loading}
          onClick={() => void list.showMore()}
        >
          {list.loading ? "Loading..." : "Show more"}
        </Button>
      )}
    </WikiSection>
  );
}
