import { useEffect, useState } from "react";
import { SPECIES_FIELD_KEY, type FieldDefinition } from "@loreum/types";
import { api } from "@/lib/api";

/** The field that links characters to a species record, when the world has it. */
export function speciesLinkField(
  schema: readonly FieldDefinition[] | null,
): FieldDefinition | null {
  return (
    schema?.find(
      (field) => field.key === SPECIES_FIELD_KEY && field.type === "entity_ref",
    ) ?? null
  );
}

/**
 * Whether a character's page shows the species written as text. Once the
 * world has the link field, the text shows only where it is still written.
 */
export function showsSpeciesText(
  schema: readonly FieldDefinition[] | null,
  character: {
    species: string | null;
    customFields?: Record<string, unknown>;
  } | null,
): boolean {
  if (!speciesLinkField(schema)) return true;
  return (
    Boolean(character?.species) && !character?.customFields?.[SPECIES_FIELD_KEY]
  );
}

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
