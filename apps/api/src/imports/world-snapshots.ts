import { Injectable } from "@nestjs/common";
import type { ImportKind } from "@loreum/types";
import { readFieldSchema } from "../entity-field-schemas/field-schema";
import { PrismaService } from "../prisma/prisma.service";
import {
  EMPTY_WORLD,
  type BuiltInKind,
  type WorldSnapshot,
  type WorldTypes,
} from "./plan/world-snapshot";

/** Reads what planning an import needs to know of a world. */
@Injectable()
export class WorldSnapshots {
  constructor(private prisma: PrismaService) {}

  async of(projectId: string | null): Promise<WorldSnapshot> {
    if (projectId === null) return EMPTY_WORLD;
    const [world, entities, articles, tags] = await Promise.all([
      this.typesOf(projectId),
      this.prisma.entity.findMany({
        where: { projectId },
        select: {
          id: true,
          slug: true,
          name: true,
          type: true,
          secret: true,
          item: { select: { itemTypeId: true } },
        },
        orderBy: { createdAt: "asc" },
      }),
      this.prisma.loreArticle.findMany({
        where: { projectId },
        select: { id: true, slug: true, title: true, secret: true },
        orderBy: { createdAt: "asc" },
      }),
      this.prisma.tag.findMany({
        where: { projectId },
        select: { name: true },
        orderBy: { name: "asc" },
      }),
    ]);
    const typeNames = new Map(world.types.map(({ id, name }) => [id, name]));
    return {
      ...world,
      records: [
        ...entities.map(({ id, slug, name, type, secret, item }) => {
          const typeName = typeNames.get(item?.itemTypeId ?? "");
          const kind: ImportKind | null =
            type !== "ITEM" ? type : typeName ? `TYPE:${typeName}` : null;
          return { id, slug, name, kind, secret };
        }),
        ...articles.map(({ id, slug, title, secret }) => ({
          id,
          slug,
          name: title,
          kind: "ARTICLE" as const,
          secret,
        })),
      ],
      tags: tags.map(({ name }) => name),
    };
  }

  /** The world's types, always in the same order, as sheets are named by it. */
  async typesOf(projectId: string | null): Promise<WorldTypes> {
    if (projectId === null) return EMPTY_WORLD;
    const [project, schemas, types] = await Promise.all([
      this.prisma.project.findUniqueOrThrow({
        where: { id: projectId },
        select: { kind: true, usePronouns: true },
      }),
      this.prisma.entityFieldSchema.findMany({
        where: { projectId },
        select: { entityType: true, fieldSchema: true },
      }),
      this.prisma.itemType.findMany({
        where: { projectId },
        select: { id: true, slug: true, name: true, fieldSchema: true },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      }),
    ]);
    const fieldsOf = (kind: BuiltInKind) =>
      readFieldSchema(
        schemas.find(({ entityType }) => entityType === kind)?.fieldSchema,
      );
    return {
      kind: project.kind,
      usePronouns: project.usePronouns,
      fields: {
        CHARACTER: fieldsOf("CHARACTER"),
        LOCATION: fieldsOf("LOCATION"),
        ORGANIZATION: fieldsOf("ORGANIZATION"),
      },
      types: types.map(({ fieldSchema, ...type }) => ({
        ...type,
        fields: readFieldSchema(fieldSchema),
      })),
    };
  }
}
