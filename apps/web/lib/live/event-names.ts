/** What the fields of a timeline event's update are called in the event. */
export const EVENT_NAMES: Record<string, string | null> = {
  eraSlug: "era",
  locationSlug: "location",
  travelledFromSlug: "travelledFrom",
  entitySlugs: "entities",
  // Grants merge by recipient on the server.
  knowledge: null,
};
