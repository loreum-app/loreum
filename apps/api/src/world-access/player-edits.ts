import { ForbiddenException, NotFoundException } from "@nestjs/common";
import type { Tx } from "../audit/record-snapshot";
import { readerUserId, type WorldViewer } from "./world-viewer";

/*
 * What a player may change: only the characters assigned to them, and on
 * those only the fields the spec's "Player edits" lists. Status changes,
 * relationships, timeline participation, the secret flag, the character's
 * type and kind, and deleting it stay with the authors. Checked before the
 * ledger transaction, so a refused edit writes nothing.
 */

/**
 * Why a player's undo is refused, whatever the reason: a refusal can name a
 * record changed since, which may be one they can't see.
 */
export const PLAYER_UNDO_REFUSED =
  "This change can't be undone now: something it changed has changed since.";

/** Entity update fields a player may send for their own character. */
export const PLAYER_ENTITY_FIELDS = new Set([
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
export const PLAYER_CHARACTER_FIELDS = new Set(["customFields"]);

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
  await assertOwnImageMentions(db, viewer, entityId, dto);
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

/**
 * The keys of an entity's history snapshot a player's own edits change:
 * the update fields they may send (other names in either form, and a
 * character's custom fields), the slug that follows the name, and the
 * gallery. Derived from the write check's fields, so the two agree.
 */
export const PLAYER_SNAPSHOT_KEYS: ReadonlySet<string> = new Set([
  ...[...PLAYER_ENTITY_FIELDS].flatMap((field) =>
    field === "namesPatch" ? ["names"] : field === "character" ? [] : [field],
  ),
  ...PLAYER_CHARACTER_FIELDS,
  "slug",
  "images",
  "imageUrl",
]);

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

function secretNames(snapshot: Record<string, unknown>): unknown[] {
  const names = Array.isArray(snapshot.names) ? snapshot.names : [];
  return names.filter(
    (name) =>
      typeof name === "object" &&
      name !== null &&
      (name as { secret?: unknown }).secret === true,
  );
}

/**
 * Whether undoing an entity update would only change what a player may
 * change: every key that differs between the snapshots is one a player
 * edits, and the secret other names, which they can't see, are the same on
 * both sides. Undo applies the before snapshot, so this is exactly the
 * change an undo makes, whoever made the entry.
 */
export function isPlayerEditableChange(
  before: unknown,
  after: unknown,
): boolean {
  if (
    typeof before !== "object" ||
    before === null ||
    typeof after !== "object" ||
    after === null
  ) {
    return false;
  }
  const b = before as Record<string, unknown>;
  const a = after as Record<string, unknown>;
  const changed = [...new Set([...Object.keys(b), ...Object.keys(a)])].filter(
    (key) => !same(b[key], a[key]),
  );
  return (
    changed.every((key) => PLAYER_SNAPSHOT_KEYS.has(key)) &&
    same(secretNames(b), secretNames(a))
  );
}

/**
 * Throws unless every picture a player's change mentions is one they
 * uploaded or one the character's text already mentioned. A reader may
 * open an image that visible text mentions (see imageVisibleTo), so writing
 * `image:<id>` of a picture only a secret record uses into their
 * character's text would show it to them and to everyone who reads the
 * character. The check covers every field a player may send, in REST and
 * MCP alike, since both go through playerEntityUpdate.
 *
 * A mention is found the way imageVisibleTo finds it: the id anywhere in
 * the text, whatever surrounds it. Both use Postgres substring matching, so
 * text this check lets through can't count as a mention there.
 */
async function assertOwnImageMentions(
  db: Tx,
  viewer: WorldViewer,
  entityId: string,
  dto: Record<string, unknown>,
): Promise<void> {
  const written = JSON.stringify(dto);
  const stored = JSON.stringify(
    await db.entity.findUniqueOrThrow({
      where: { id: entityId },
      include: { names: true, character: true },
    }),
  );
  // Pictures in the world that someone else uploaded, named in the change
  // and not already in the character's text.
  const added = await db.$queryRaw<{ id: string }[]>`
    SELECT id FROM images
    WHERE "projectId" = ${viewer.project.id}
      AND "uploadedById" IS DISTINCT FROM ${readerUserId(viewer)}
      AND strpos(${written}, id) > 0
      AND strpos(${stored}, id) = 0
    LIMIT 1`;
  if (added.length) {
    throw new ForbiddenException(
      "Players can show only pictures they uploaded; upload the picture first",
    );
  }
}
