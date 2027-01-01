import { Injectable, Logger } from "@nestjs/common";
import {
  WORLD_KIND_RULES,
  type BuiltInEntityType,
  type FieldDefinition,
  type TemplateField,
  type WorldTemplate,
} from "@loreum/types";
import { AuditLedgerService } from "../audit/audit-ledger.service";
import { AuditContext } from "../audit/audit.types";
import { AppConfig } from "../config/app.config";
import { EntityFieldSchemasService } from "../entity-field-schemas/entity-field-schemas.service";
import { EntityTypesService } from "../entity-types/entity-types.service";
import { ProjectsService } from "../projects/projects.service";
import { CreateProjectDto } from "../projects/dto/create-project.dto";
import { TagsService } from "../tags/tags.service";
import { findTemplate, worldTemplates } from "./world-templates";
import { WorldAccessService } from "../world-access/world-access.service";
import type { WorldViewer } from "../world-access/world-viewer";

/** The order built-in types are set up in, as the app lists them. */
const BUILT_IN_ORDER: BuiltInEntityType[] = [
  "CHARACTER",
  "LOCATION",
  "ORGANIZATION",
];

@Injectable()
export class TemplatesService {
  private readonly logger = new Logger(TemplatesService.name);

  constructor(
    private projects: ProjectsService,
    private entityTypes: EntityTypesService,
    private fieldSchemas: EntityFieldSchemasService,
    private tags: TagsService,
    private ledger: AuditLedgerService,
    private worldAccess: WorldAccessService,
    private config: AppConfig,
  ) {}

  /** The templates as a world of their own kind gets them. */
  list(): readonly WorldTemplate[] {
    return worldTemplates(this.config.quests.enabled);
  }

  find(key: string): WorldTemplate {
    return findTemplate(key, this.config.quests.enabled);
  }

  /**
   * Creates a world and sets it up from a template. The world's creation
   * and the template's setup are two history entries: undoing the second
   * takes the template's types, fields, tags, and calendar back out. They
   * can't share a transaction (a ledger batch needs a project that exists),
   * so when the setup fails the new, still empty world is deleted.
   */
  async createWorld(
    userId: string,
    templateKey: string,
    dto: CreateProjectDto,
    audit: AuditContext,
  ) {
    // The owner's answer wins; the template's kind is the default.
    const kind = dto.kind ?? this.find(templateKey).worldKind;
    const template = findTemplate(
      templateKey,
      this.config.quests.enabled && WORLD_KIND_RULES[kind].hasQuests,
    );
    const project = await this.projects.create(userId, { ...dto, kind }, audit);
    const viewer = await this.worldAccess.resolveById(
      project.id,
      { userId },
      "owner",
    );
    try {
      await this.apply(viewer, template, audit);
    } catch (err) {
      try {
        await this.projects.delete(viewer);
      } catch (cleanup) {
        this.logger.error(
          `Couldn't delete world ${project.id} after its "${template.key}" setup failed`,
          cleanup instanceof Error ? cleanup.stack : String(cleanup),
        );
      }
      throw err;
    }
    return project;
  }

  /**
   * Applies a template to a world in one ledger batch, through the same
   * services and checks as any other edit. Custom types are created first,
   * in the template's order, so a field can refer to one by its key.
   */
  async apply(
    viewer: WorldViewer,
    template: WorldTemplate,
    audit: AuditContext,
  ): Promise<{ historyEntryId: string | null }> {
    const { project } = viewer;
    const { historyEntryId } = await this.ledger.batch(
      project.id,
      audit,
      // The ledger runs this again after a conflict, so all state starts here.
      async () => {
        const typeIds = new Map<string, string>();
        for (const type of template.customTypes) {
          const created = await this.entityTypes.create(
            project.id,
            {
              name: type.name,
              description: type.description,
              icon: type.icon,
              color: type.color,
              fieldSchema: resolveFields(type.fields, typeIds),
              showSheetOnWiki: type.showSheetOnWiki,
              actsAsCharacter: type.actsAsCharacter,
              readyMade: type.readyMade,
            },
            audit,
          );
          typeIds.set(type.key, created.id);
        }
        for (const entityType of BUILT_IN_ORDER) {
          const builtIn = template.builtInTypes[entityType];
          if (!builtIn) continue;
          await this.fieldSchemas.saveSchema(
            project.id,
            entityType,
            {
              kinds: builtIn.kinds,
              fieldSchema: resolveFields(builtIn.fields, typeIds),
            },
            audit,
          );
        }
        for (const tag of template.tags) {
          await this.tags.create(project.id, tag, audit);
        }
        if (template.timeline) {
          await this.projects.saveTimelineConfig(
            viewer,
            {
              timelineMode: template.timeline.mode,
              timelineLabelPrefix: template.timeline.labelPrefix ?? null,
            },
            audit,
          );
        }
      },
      { lockRenames: false, setsCalendar: template.timeline !== null },
    );
    return { historyEntryId };
  }
}

/** A template's fields as definitions, with reference targets as type ids. */
export function resolveFields(
  fields: TemplateField[],
  typeIds: ReadonlyMap<string, string>,
): FieldDefinition[] {
  return fields.map(({ refersTo, ...field }) => {
    if (refersTo === undefined) return field;
    if (typeof refersTo === "string") {
      return { ...field, entityTypeId: refersTo };
    }
    const id = typeIds.get(refersTo.customType);
    if (id === undefined) {
      throw new Error(
        `Template field "${field.key}" refers to the custom type "${refersTo.customType}", which the template doesn't create before it.`,
      );
    }
    return { ...field, entityTypeId: id };
  });
}
