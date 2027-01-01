import type { WorldTemplate } from "@loreum/types";

export const FANTASY_NOVEL: WorldTemplate = {
  key: "fantasy-novel",
  version: 1,
  name: "Fantasy novel",
  summary:
    "A world for a fantasy story: kinds of places and groups, a magic system type, artifacts, and a numbered calendar.",
  attribution: null,
  worldKind: "STORY",
  builtInTypes: {
    LOCATION: {
      kinds: ["Kingdom", "City", "Landmark", "Wilds"],
      fields: [],
    },
    ORGANIZATION: {
      kinds: ["House", "Order", "Guild", "Cult"],
      fields: [],
    },
  },
  customTypes: [
    {
      key: "magic-systems",
      readyMade: "magic_system",
      name: "Magic systems",
      description:
        "How magic works in this world: where it comes from, what it costs, and what it can't do.",
      icon: "wand-sparkles",
      color: "#8b5cf6",
      fields: [
        { key: "source", label: "Source", type: "text" },
        { key: "cost", label: "Cost", type: "textarea" },
        { key: "limits", label: "Limits", type: "textarea" },
      ],
    },
    {
      key: "artifacts",
      name: "Artifacts",
      description: "Objects of power and the stories attached to them.",
      icon: "gem",
      color: "#d97706",
      fields: [
        { key: "powers", label: "Powers", type: "textarea" },
        {
          key: "magic_system",
          label: "Magic system",
          type: "entity_ref",
          refersTo: { customType: "magic-systems" },
        },
      ],
    },
  ],
  tags: [
    { name: "Prophecy", color: "#7c3aed" },
    { name: "Foreshadowing", color: "#0891b2" },
  ],
  relationships: [],
  timeline: { mode: "custom", labelPrefix: "Year " },
  firstEntities: [
    {
      type: "CHARACTER",
      prompt: "Who are your main characters?",
      placeholder: "Type a name, then press Enter",
    },
    {
      type: "LOCATION",
      kind: "Kingdom",
      prompt: "Where does the story take place?",
      placeholder: "Type a place, then press Enter",
    },
  ],
};
