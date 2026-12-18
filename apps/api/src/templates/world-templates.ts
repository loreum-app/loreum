import { NotFoundException } from "@nestjs/common";
import type { WorldTemplate, WorldTemplateSummary } from "@loreum/types";
import { FIFTH_EDITION_CAMPAIGN } from "./fifth-edition-campaign";
import { FANTASY_NOVEL } from "./fantasy-novel";

/** Every template, in the order the picker lists them. */
export const WORLD_TEMPLATES: readonly WorldTemplate[] = [
  FIFTH_EDITION_CAMPAIGN,
  FANTASY_NOVEL,
];

export function findTemplate(key: string): WorldTemplate {
  const template = WORLD_TEMPLATES.find((t) => t.key === key);
  if (!template) {
    throw new NotFoundException(
      `There is no template "${key}". Templates: ${WORLD_TEMPLATES.map((t) => t.key).join(", ")}.`,
    );
  }
  return template;
}

export function summarize(template: WorldTemplate): WorldTemplateSummary {
  return {
    key: template.key,
    version: template.version,
    name: template.name,
    summary: template.summary,
    attribution: template.attribution,
    worldKind: template.worldKind,
    customTypes: template.customTypes.map(({ name, icon, color }) => ({
      name,
      icon,
      color,
    })),
    firstEntities: template.firstEntities,
  };
}
