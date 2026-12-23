import { NotFoundException } from "@nestjs/common";
import type { WorldTemplate, WorldTemplateSummary } from "@loreum/types";
import {
  FIFTH_EDITION_CAMPAIGN,
  FIFTH_EDITION_CAMPAIGN_WITHOUT_QUESTS,
} from "./fifth-edition-campaign";
import { FANTASY_NOVEL } from "./fantasy-novel";

/**
 * Every template, in the order the picker lists them. `hasQuests` is whether
 * the worlds made from them can have quests; without them, a template keeps
 * its quests in a custom type.
 */
export function worldTemplates(hasQuests: boolean): readonly WorldTemplate[] {
  return [
    hasQuests ? FIFTH_EDITION_CAMPAIGN : FIFTH_EDITION_CAMPAIGN_WITHOUT_QUESTS,
    FANTASY_NOVEL,
  ];
}

export function findTemplate(key: string, hasQuests: boolean): WorldTemplate {
  const templates = worldTemplates(hasQuests);
  const template = templates.find((t) => t.key === key);
  if (!template) {
    throw new NotFoundException(
      `There is no template "${key}". Templates: ${templates.map((t) => t.key).join(", ")}.`,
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
