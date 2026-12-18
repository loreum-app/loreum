import { ForbiddenException, NotFoundException } from "@nestjs/common";
import type { Tx } from "../audit/record-snapshot";
import type { WorldViewer } from "./world-viewer";

/*
 * What a player may change: only the characters assigned to them, and on
 * those only the fields the spec's "Player edits" lists. Status changes,
 * relationships, timeline participation, the secret flag, the character's
 * type and kind, and deleting it stay with the authors. Checked before the
 * ledger transaction, so a refused edit writes nothing.
 */

/** Entity update fields a player may send for their own character. */
const PLAYER_ENTITY_FIELDS = new Set([
  "name",
  "summary",
  "description",
  "backstory",
  "secrets",
  "names",
  "namesPatch",
  "character",
]);

/** Character fields a player may send: the custom fields and sheet values. */
const PLAYER_CHARACTER_FIELDS = new Set(["customFields"]);

/** One other name as a player sends it (EntityNameDto's shape). */
interface NameInput {
  id?: string;
  name: string;
  secret?: boolean;
  start?: unknown;
  end?: unknown;
}

interface NamesPatchInput {
  add?: NameInput[];
  update?: (Partial<NameInput> & { id: string })[];
  remove?: string[];
}

/**
 * The entity id of the player's own character with this current slug.
 * Throws NotFoundException when the reader can't see it and
 * ForbiddenException when it isn't theirs.
 */
export async function assertOwnCharacter(
  db: Tx,
  viewer: WorldViewer,
  slug: string,
): Promise<string> {
  const visibility = await viewer.visibility();
  const entity = await db.entity.findUnique({
    where: { projectId_slug: { projectId: viewer.project.id, slug } },
    select: { id: true },
  });
  if (!entity || visibility.hides(entity.id)) {
    throw new NotFoundException("Entity not found");
  }
  if (!visibility.ownCharacters.has(entity.id)) {
    throw new ForbiddenException(
      "Players can change only the characters assigned to them",
    );
  }
  return entity.id;
}

function refuse(fields: string[]): never {
  throw new ForbiddenException(
    `Players can't change ${fields.join(", ")}; ask a GM in a comment`,
  );
}

/**
 * A player's update of their own character, checked and with other names
 * rewritten as a patch: the player never sees secret names or those the
 * story cutoff hides, so a full list from them must not remove those. A
 * full `names` list becomes add, update, and remove of the names they see.
 */
export async function playerEntityUpdate<T extends Record<string, unknown>>(
  db: Tx,
  viewer: WorldViewer,
  slug: string,
  dto: T,
): Promise<T> {
  const entityId = await assertOwnCharacter(db, viewer, slug);
  const refused = Object.entries(dto)
    .filter(
      ([key, value]) => value !== undefined && !PLAYER_ENTITY_FIELDS.has(key),
    )
    .map(([key]) => key);
  const character = dto.character as Record<string, unknown> | undefined;
  if (character) {
    for (const [key, value] of Object.entries(character)) {
      if (value !== undefined && !PLAYER_CHARACTER_FIELDS.has(key)) {
        refused.push(`character.${key}`);
      }
    }
  }
  if (refused.length) refuse(refused);
  if (dto.names === undefined && dto.namesPatch === undefined) return dto;

  const visibility = await viewer.visibility();
  const stored = await db.entityName.findMany({
    where: { entityId },
    select: { id: true, secret: true },
  });
  const seen = new Set(
    stored
      .filter((row) => !row.secret && !visibility.hides(row.id))
      .map((row) => row.id),
  );
  const assertSeen = (id: string) => {
    if (!seen.has(id)) throw new NotFoundException(`Name ${id} not found`);
  };
  const assertNotSecret = (name: { secret?: boolean }) => {
    if (name.secret) refuse(["whether a name is secret"]);
  };

  if (dto.namesPatch !== undefined) {
    const patch = dto.namesPatch as NamesPatchInput;
    for (const name of patch.add ?? []) assertNotSecret(name);
    for (const change of patch.update ?? []) {
      assertSeen(change.id);
      if (change.secret !== undefined) assertNotSecret(change);
    }
    for (const id of patch.remove ?? []) assertSeen(id);
  }
  if (dto.names === undefined) return dto;

  const names = dto.names as NameInput[];
  for (const name of names) {
    assertNotSecret(name);
    if (name.id !== undefined) assertSeen(name.id);
  }
  const kept = new Set(names.flatMap((name) => (name.id ? [name.id] : [])));
  const patch: NamesPatchInput = {
    add: names.filter((name) => name.id === undefined),
    // In a full list a missing bound means an open period, while a patch
    // keeps a missing field as stored; spell the bounds out.
    update: names.flatMap(({ id, ...change }) =>
      id === undefined
        ? []
        : [
            {
              id,
              ...change,
              start: change.start ?? null,
              end: change.end ?? null,
            },
          ],
    ),
    remove: [...seen].filter((id) => !kept.has(id)),
  };
  const { names: _replaced, ...rest } = dto;
  return { ...rest, namesPatch: patch } as unknown as T;
}

/**
 * Throws unless a player may change this entity's gallery: it must be one
 * of their own characters.
 */
export async function assertPlayerGalleryEdit(
  db: Tx,
  viewer: WorldViewer,
  slug: string,
): Promise<void> {
  if (viewer.role !== "PLAYER") return;
  await assertOwnCharacter(db, viewer, slug);
}
