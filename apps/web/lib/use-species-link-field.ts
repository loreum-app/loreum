import { useEffect, useState } from "react";
import type { FieldDefinition } from "@loreum/types";
import { api } from "@/lib/api";
import { speciesLinkField } from "@/lib/species";

/**
 * The species link field, loaded while `needed`. Null while it loads, in a
 * world without it, and when the fields can't be loaded: species is then
 * written as text, which the API accepts or explains.
 */
export function useSpeciesLinkField(
  projectSlug: string,
  needed: boolean,
): FieldDefinition | null {
  const [field, setField] = useState<FieldDefinition | null>(null);
  useEffect(() => {
    if (!needed) return;
    let stale = false;
    api<FieldDefinition[]>(`/projects/${projectSlug}/entity-schemas/CHARACTER`)
      .then((schema) => {
        if (!stale) {
          setField(speciesLinkField(Array.isArray(schema) ? schema : null));
        }
      })
      .catch(() => {
        if (!stale) setField(null);
      });
    return () => {
      stale = true;
    };
  }, [projectSlug, needed]);
  return field;
}
