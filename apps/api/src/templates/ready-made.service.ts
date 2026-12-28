import { BadRequestException, Injectable } from "@nestjs/common";
import {
  MAX_LINKED_SPECIES,
  READY_MADE_TYPES,
  SPECIES_FIELD_KEY,
  type AddReadyMadeTypesRequest,
  type AddReadyMadeTypesResponse,
  type FieldDefinition,
  type ReadyMadeDefinition,
  type ReadyMadeType,
  type ReadyMadeTypesResponse,
} from "@loreum/types";
import type { ItemType } from "../../generated/prisma/client";
import {
  AuditLedgerService,
  type LedgerWriter,
} from "../audit/audit-ledger.service";
import type { AuditContext } from "../audit/audit.types";
import { speciesName } from "../audit/describe-entry";
import { lockRecord, type Tx } from "../audit/record-snapshot";
import { sameText } from "../common/utils/same-text";
import { AppConfig } from "../config/app.config";
import { EntitiesService } from "../entities/entities.service";
import {
  characterFields,
  linkSpeciesText,
  speciesField,
  speciesLinkOf,
} from "../entities/species-link";
import { EntityFieldSchemasService } from "../entity-field-schemas/entity-field-schemas.service";
import { readFieldSchema } from "../entity-field-schemas/field-schema";
import { EntityTypesService } from "../entity-types/entity-types.service";
import { PrismaService } from "../prisma/prisma.service";
import { isReferenceSafeName } from "../references/name-rules";
import { PUBLIC_READER, Visibility } from "../world-access/visibility";
import { READY_MADE, readyMadeFields } from "./ready-made-types";

/** How many of the words written as species the app lists. */
const LISTED_SPECIES = 20;
/** The longest name an entity can have. */
const MAX_ENTITY_NAME = 100;

/** Characters that share a species as text, and may get one record. */
interface SpeciesWord {
  name: string;
  /** Whether the public can read the word on any character. */
  shown: boolean;
  characters: { entityId: string; text: string }[];
}

/** What the characters of a world have written as their species. */
interface SpeciesText {
  words: SpeciesWord[];
  /** Characters whose text can't become a record. */
  skipped: number;
}

/** Adds the ready-made types (see ready-made-types.ts) to a world. */
@Injectable()
export class ReadyMadeService {
  constructor(
    private prisma: PrismaService,
    private ledger: AuditLedgerService,
    private entityTypes: EntityTypesService,
    private fieldSchemas: EntityFieldSchemasService,
    private entities: EntitiesService,
    private config: AppConfig,
  ) {}

  /** What the world can add. For authors: it counts every character. */
  async list(projectId: string): Promise<ReadyMadeTypesResponse> {
    const types = await typesByAge(this.prisma, projectId);
    const { words, skipped } = await this.speciesText(this.prisma, projectId);
    const refOf = (type: ItemType | undefined) =>
      type ? { name: type.name, slug: type.slug } : null;
    return {
      types: READY_MADE.map((definition) => {
        const added = typeOf(types, definition.key);
        return {
          key: definition.key,
          name: definition.name,
          description: definition.description,
          icon: definition.icon,
          color: definition.color,
          fields: definition.fields.map(({ label }) => label),
          added: refOf(added),
          uses: added ? null : refOf(ownType(types, definition)),
        };
      }),
      speciesAsText: {
        characters: countOf(words),
        names: words.slice(0, LISTED_SPECIES).map(({ name }) => name),
        skipped,
      },
    };
  }

  /**
   * Adds types the world doesn't have, the links between them, and, with
   * `linkSpecies`, records for the species written on characters. All of it
   * is one entry in the world's history. A type the world already has is
   * left as it is.
   */
  async add(
    projectId: string,
    request: AddReadyMadeTypesRequest,
    audit: AuditContext,
  ): Promise<AddReadyMadeTypesResponse> {
    const { result, historyEntryId } = await this.ledger.batch(
      projectId,
      audit,
      () => this.addInBatch(projectId, request, audit),
      { lockRenames: false },
    );
    return { ...result, historyEntryId };
  }

  /** The work of `add`, for a caller that runs a ledger batch of its own. */
  addInBatch(
    projectId: string,
    request: AddReadyMadeTypesRequest,
    audit: AuditContext,
  ): Promise<Omit<AddReadyMadeTypesResponse, "historyEntryId">> {
    return this.ledger.transact(audit, async (tx, ledger) => {
      // One request at a time, so two of them can't add a type twice.
      await lockRecord(tx, {
        projectId,
        model: "ItemType",
        targetId: "ready-made",
      });
      await this.addTypes(tx, projectId, request.types, audit);
      const linkedCharacters = request.linkSpecies
        ? await this.linkSpecies(tx, ledger, projectId, audit)
        : 0;
      const types = await typesByAge(tx, projectId);
      const left = await this.speciesText(tx, projectId);
      return {
        types: [...new Set(request.types)].map((key) => {
          const { id, name, slug } = typeOf(types, key)!;
          return { key, id, name, slug };
        }),
        linkedCharacters,
        remainingCharacters: countOf(left.words),
        skippedCharacters: left.skipped,
      };
    });
  }

  private async addTypes(
    tx: Tx,
    projectId: string,
    keys: readonly ReadyMadeType[],
    audit: AuditContext,
  ) {
    const existing = await typesByAge(tx, projectId);
    const ids = new Map<ReadyMadeType, string>();
    for (const key of READY_MADE_TYPES) {
      const type = typeOf(existing, key);
      if (type) ids.set(key, type.id);
    }
    const added = READY_MADE.filter(
      ({ key }) => keys.includes(key) && !ids.has(key),
    );
    if (!added.length) return;

    const created = new Set<ReadyMadeType>();
    for (const definition of added) {
      const own = ownType(existing, definition);
      const type = own
        ? await this.entityTypes.update(
            projectId,
            own.slug,
            { readyMade: definition.key },
            audit,
          )
        : await this.entityTypes.create(
            projectId,
            {
              name: definition.name,
              description: definition.description,
              icon: definition.icon,
              color: definition.color,
              readyMade: definition.key,
            },
            audit,
          );
      ids.set(definition.key, type.id);
      if (!own) created.add(definition.key);
    }

    // Fields come last, when every type a link can name exists.
    const isAdded = (key: ReadyMadeType) =>
      added.some((definition) => definition.key === key);
    const types = await typesByAge(tx, projectId);
    for (const definition of READY_MADE) {
      const type = types.find(({ id }) => id === ids.get(definition.key));
      if (!type) continue;
      const stored = readFieldSchema(type.fieldSchema);
      const fields = created.has(definition.key)
        ? readyMadeFields(definition.fields, ids)
        : [
            ...stored,
            ...missingFields(
              stored,
              readyMadeFields(
                definition.fields.filter(
                  ({ refersTo }) =>
                    typeof refersTo === "object" &&
                    (isAdded(definition.key) || isAdded(refersTo.readyMade)),
                ),
                ids,
              ),
            ),
          ];
      if (fields.length > stored.length) {
        await this.entityTypes.update(
          projectId,
          type.slug,
          { fieldSchema: fields },
          audit,
        );
      }
    }

    const stored = await characterFields(tx, projectId);
    const links = missingFields(
      stored,
      added.flatMap(({ key, characterField }): FieldDefinition[] =>
        characterField
          ? [
              {
                ...characterField,
                type: "entity_ref",
                entityTypeId: ids.get(key)!,
              },
            ]
          : [],
      ),
    );
    if (links.length) {
      await this.fieldSchemas.saveSchema(
        projectId,
        "CHARACTER",
        { fieldSchema: [...links, ...stored] },
        audit,
      );
    }
  }

  /**
   * Links characters whose species is text to a species record of that name,
   * and makes the records that are missing. Returns how many were linked.
   */
  private async linkSpecies(
    tx: Tx,
    ledger: LedgerWriter,
    projectId: string,
    audit: AuditContext,
  ): Promise<number> {
    const type = typeOf(await typesByAge(tx, projectId), "species");
    const field = speciesField(await characterFields(tx, projectId));
    if (!type || field?.entityTypeId !== type.id) {
      throw new BadRequestException(
        `Characters have no "${SPECIES_FIELD_KEY}" field that links to this world's species, so their species stays text.`,
      );
    }
    const links: { entityId: string; text: string; species: string }[] = [];
    const { words } = await this.speciesText(tx, projectId);
    for (const word of words) {
      const characters = word.characters.slice(
        0,
        MAX_LINKED_SPECIES - links.length,
      );
      if (!characters.length) break;
      let species = await lockedRecord(tx, projectId, type.id, word.name);
      if (species === null) {
        const created = await this.entities.create(
          projectId,
          {
            type: "ITEM",
            name: word.name,
            // Readers can't know of a species from hidden characters alone.
            secret: !word.shown,
            item: { itemTypeId: type.id },
          },
          audit,
        );
        species = created.id;
      }
      for (const character of characters) {
        links.push({ ...character, species });
      }
    }
    // In id order, the order undo locks them in.
    links.sort((a, b) => (a.entityId < b.entityId ? -1 : 1));
    let linked = 0;
    for (const link of links) {
      if (await linkSpeciesText(tx, ledger, { projectId, ...link }))
        linked += 1;
    }
    return linked;
  }

  /**
   * The species written as text that can become records, with the characters
   * that have each, by name. There are none when characters have no field for
   * the link and adding Species wouldn't give them one. Characters whose words
   * can't name an entity, whose kind doesn't have the field, or whose species
   * would show that they exist are counted as skipped.
   */
  private async speciesText(db: Tx, projectId: string): Promise<SpeciesText> {
    const fields = await characterFields(db, projectId);
    const field = speciesField(fields);
    const types = await typesByAge(db, projectId);
    const added = typeOf(types, "species");
    const type =
      added ??
      ownType(
        types,
        READY_MADE.find(({ key }) => key === "species")!,
      );
    const canLink = field
      ? field.entityTypeId === type?.id
      : !added &&
        !fields.some(
          ({ key, entityTypeId }) =>
            key === SPECIES_FIELD_KEY ||
            (type !== undefined && entityTypeId === type.id),
        );
    if (!canLink) return { words: [], skipped: 0 };
    const characters = await db.character.findMany({
      where: { entity: { projectId }, species: { not: null } },
      select: {
        entityId: true,
        species: true,
        customFields: true,
        entity: { select: { kind: true } },
      },
      orderBy: { entityId: "asc" },
    });
    if (!characters.length) return { words: [], skipped: 0 };
    const reader = await Visibility.load(db, projectId, PUBLIC_READER);
    const found = new Map<string, SpeciesWord>();
    let skipped = 0;
    for (const { entityId, species, customFields, entity } of characters) {
      const text = species!.trim();
      if (!text || (field && speciesLinkOf(customFields))) continue;
      const name = speciesName(text);
      if (
        name.length > MAX_ENTITY_NAME ||
        !isReferenceSafeName(name) ||
        (field?.kind !== undefined && field.kind !== entity.kind)
      ) {
        skipped += 1;
        continue;
      }
      const word = found.get(wordKey(name)) ?? {
        name,
        shown: false,
        characters: [],
      };
      word.shown ||= !reader.hides(entityId);
      word.characters.push({ entityId, text: species! });
      found.set(wordKey(name), word);
    }
    // Without secret records, a species that only hidden characters have
    // would become public.
    const all = [...found.values()];
    const words = all.filter(
      ({ shown }) => shown || this.config.collaboration.enabled,
    );
    return {
      words: words.sort((a, b) => a.name.localeCompare(b.name)),
      skipped: skipped + countOf(all) - countOf(words),
    };
  }
}

const wordKey = (name: string) => name.trim().toLowerCase();

/**
 * The record of a custom type with this name, ignoring case, or null. It is
 * locked, so an undo that would delete it waits and then sees the characters
 * linked to it.
 */
async function lockedRecord(
  tx: Tx,
  projectId: string,
  itemTypeId: string,
  name: string,
): Promise<string | null> {
  const find = () =>
    tx.entity.findFirst({
      where: {
        projectId,
        type: "ITEM",
        name: sameText(name),
        item: { is: { itemTypeId } },
      },
      select: { id: true },
    });
  const found = await find();
  if (!found) return null;
  await lockRecord(tx, { projectId, model: "Entity", targetId: found.id });
  // An undo that held the lock may have deleted it.
  return (await find())?.id ?? null;
}

const countOf = (words: readonly SpeciesWord[]) =>
  words.reduce((sum, { characters }) => sum + characters.length, 0);

function typesByAge(db: Tx, projectId: string): Promise<ItemType[]> {
  return db.itemType.findMany({
    where: { projectId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
}

const typeOf = (types: readonly ItemType[], key: ReadyMadeType) =>
  types.find((type) => type.readyMade === key);

/** The author's own type that adding a ready-made one uses. */
const ownType = (
  types: readonly ItemType[],
  { sameAs }: Pick<ReadyMadeDefinition, "sameAs">,
) =>
  types.find((type) => type.readyMade === null && sameAs.includes(type.slug));

/** The fields whose key, and whose link's type, `stored` doesn't have. */
const missingFields = (
  stored: readonly FieldDefinition[],
  fields: readonly FieldDefinition[],
) =>
  fields.filter(
    ({ key, entityTypeId }) =>
      !stored.some(
        (field) =>
          field.key === key ||
          (field.type === "entity_ref" && field.entityTypeId === entityTypeId),
      ),
  );
