import { useState } from "react";
import type { SpeciesCharacters } from "@loreum/types";
import { api } from "@/lib/api";

/**
 * The characters of a species: the ones its page came with, and on request
 * the next ones. `path` is the address the rest is read from.
 */
export function useSpeciesCharacters(first: SpeciesCharacters, path: string) {
  // What was read further belongs to the list it was read for. Once the page
  // reloads its record, the list starts over.
  const [further, setFurther] = useState<{
    of: SpeciesCharacters;
    total: number;
    characters: SpeciesCharacters["characters"];
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  const added = further?.of === first ? further : null;
  const characters = [...first.characters, ...(added?.characters ?? [])];
  const total = added?.total ?? first.total;

  const showMore = async () => {
    setLoading(true);
    setFailed(false);
    try {
      const next = await api<SpeciesCharacters | null>(
        `${path}?offset=${characters.length}`,
      );
      const listed = new Set(characters.map(({ id }) => id));
      const fresh = (next?.characters ?? []).filter(
        ({ id }) => !listed.has(id),
      );
      setFurther({
        of: first,
        // An empty page means the list became shorter since the first read.
        total: fresh.length ? next!.total : characters.length,
        characters: [...(added?.characters ?? []), ...fresh],
      });
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  };

  return {
    characters,
    total,
    more: characters.length < total,
    loading,
    failed,
    showMore,
  };
}
