import { SPECIES_FIELD_KEY, type FieldDefinition } from "@loreum/types";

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
