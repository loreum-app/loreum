import { WORK_FORMAT_RULES, type ReferenceSource } from "@loreum/types";

const FIELD_LABEL: Record<string, string> = {
  summary: "Summary",
  description: "Description",
  backstory: "Backstory",
  notes: "Notes",
  secrets: "Secrets",
  voiceNotes: "Voice notes",
  content: "Content",
  thematicStatement: "Thematic statement",
  synopsis: "Synopsis",
  styleNotes: "Style notes",
  infobox: "Infobox",
  card: "Card",
  line: "Line",
};

const MODEL_LABEL: Record<string, string> = {
  Entity: "Entity",
  LoreArticle: "Lore",
  TimelineEvent: "Event",
  Plotline: "Plotline",
  PlotPoint: "Plot point",
  Work: "Work",
  Scene: "Scene",
  Quest: "Quest",
  Conversation: "Conversation",
};

/** What a source is; a work's format names its chapters. */
export function sourceLabel({ model, parent }: ReferenceSource): string {
  if (model === "Chapter") {
    return WORK_FORMAT_RULES[parent?.format ?? "NOVEL"].part;
  }
  return MODEL_LABEL[model] ?? model;
}

/** The text a place is in. One of several is indexed as "card.<id>". */
export function fieldLabel(field: string): string {
  return FIELD_LABEL[field.split(".")[0]!] ?? field;
}
