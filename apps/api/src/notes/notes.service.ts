import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type {
  MemberNotesResponse,
  MemberNoteSummary,
  MemberNoteView,
  RecordLabel,
  WorldPerson,
} from "@loreum/types";
import type {
  MemberNote,
  NoteAudience,
  Prisma,
} from "../../generated/prisma/client";
import { AuditLedgerService } from "../audit/audit-ledger.service";
import type { AuditContext } from "../audit/audit.types";
import { Clock } from "../common/clock";
import { PROSE_MAX } from "../common/prose-limits";
import { LoreService } from "../lore/lore.service";
import {
  abilitiesOf,
  assertWritable,
  canModerate,
  isAuthorRole,
  type ViewerAbilities,
} from "../members/member-abilities";
import { personOf, worldPeople } from "../members/world-people";
import { EntitlementsService } from "../billing/entitlements.service";
import { withoutMarkers } from "../sections/section-text";
import { PrismaService } from "../prisma/prisma.service";
import {
  isReferenceSafeName,
  referenceSafeNameMessage,
} from "../references/name-rules";
import { TimelineService } from "../timeline/timeline.service";
import {
  readableRecords,
  recordKey,
  type RecordRef,
} from "../world-access/readable-records";
import { readerUserId, type WorldViewer } from "../world-access/world-viewer";
import {
  NOTES_PAGE_DEFAULT,
  type CreateMemberNoteDto,
  type ListMemberNotesQueryDto,
  type UpdateMemberNoteDto,
} from "./dto/member-note.dto";

/** The format name and version of a member's notes export. */
export const NOTES_EXPORT_FORMAT = "loreum-notes";
export const NOTES_EXPORT_VERSION = 1;

/** The most notes one member keeps in one world. */
const MEMBER_NOTES_MAX = 1_000;
/** How many notes the export holds in memory at once. */
const EXPORT_BATCH = 50;

/** A note without its text, which lists leave in the database. */
type NoteRow = Omit<MemberNote, "body">;

/**
 * Members' notes. Notes are not world data: they stay out of the world's
 * history, and only "Add to the world" turns one into an ordinary,
 * recorded edit of the world. Who reads a note depends on its audience:
 *
 * - PRIVATE: the writer alone. The owner and Authors/GMs never read it, and
 *   nothing here (lists, export, add to the world) returns it to them.
 * - GM: the writer, the owner, and the Authors/GMs.
 * - PARTY: everyone in the world. Only the writer edits it, except a party
 *   session note, which anyone who may write party notes edits so the table
 *   can write up a session together.
 *
 * A session note is a note with a timeline event. The event passes through
 * readableRecords like any record, so a note never names an event the viewer
 * can't read.
 */
@Injectable()
export class NotesService {
  constructor(
    private prisma: PrismaService,
    private entitlements: EntitlementsService,
    private clock: Clock,
    private ledger: AuditLedgerService,
    private timeline: TimelineService,
    private lore: LoreService,
  ) {}

  async list(
    viewer: WorldViewer,
    query: ListMemberNotesQueryDto,
  ): Promise<MemberNotesResponse> {
    const me = readerUserId(viewer);
    const filters: Prisma.MemberNoteWhereInput[] = [readableWhere(viewer)];
    if (query.audience) filters.push({ audience: query.audience });
    if (query.mine) filters.push({ authorUserId: me });
    if (query.session !== undefined) {
      filters.push({ timelineEventId: query.session ? { not: null } : null });
    }
    if (query.eventId) {
      // Filtering by an event the viewer can't read would tell them it exists.
      await this.assertReadableEvent(viewer, query.eventId);
      filters.push({ timelineEventId: query.eventId });
    }

    const where = { projectId: viewer.project.id, AND: filters };
    const [rows, total, abilities] = await Promise.all([
      this.prisma.memberNote.findMany({
        where,
        omit: { body: true },
        take: query.limit ?? NOTES_PAGE_DEFAULT,
        skip: query.offset ?? 0,
        // Session notes by the day they were played, then newest first.
        orderBy: [
          { sessionDate: { sort: "desc", nulls: "last" } },
          { updatedAt: "desc" },
          { id: "asc" },
        ],
      }),
      this.prisma.memberNote.count({ where }),
      abilitiesOf(this.prisma, this.entitlements, viewer),
    ]);
    return {
      notes: await this.views(viewer, abilities, rows),
      total,
      canWrite: abilities.write,
      canWriteParty: abilities.partyNotes,
    };
  }

  async get(viewer: WorldViewer, noteId: string): Promise<MemberNoteView> {
    const note = await this.readableNote(viewer, noteId);
    const abilities = await abilitiesOf(this.prisma, this.entitlements, viewer);
    return this.view(viewer, abilities, note);
  }

  async create(
    viewer: WorldViewer,
    dto: CreateMemberNoteDto,
  ): Promise<MemberNoteView> {
    const abilities = await abilitiesOf(this.prisma, this.entitlements, viewer);
    const audience = dto.audience ?? "PRIVATE";
    assertCanWrite(abilities, audience);
    if (dto.timelineEventId) {
      await this.assertReadableEvent(viewer, dto.timelineEventId);
    }
    const count = await this.prisma.memberNote.count({
      where: {
        projectId: viewer.project.id,
        authorUserId: viewer.principal.userId,
        deletedAt: null,
      },
    });
    if (count >= MEMBER_NOTES_MAX) {
      throw new BadRequestException(
        `You have ${MEMBER_NOTES_MAX.toLocaleString("en-US")} notes in this world. Delete one before you add more.`,
      );
    }
    const note = await this.prisma.memberNote.create({
      data: {
        projectId: viewer.project.id,
        authorUserId: viewer.principal.userId,
        audience,
        title: dto.title.trim(),
        body: dto.body,
        timelineEventId: dto.timelineEventId ?? null,
        sessionDate: dateOnly(dto.sessionDate),
      },
    });
    return this.view(viewer, abilities, note);
  }

  async update(
    viewer: WorldViewer,
    noteId: string,
    dto: UpdateMemberNoteDto,
  ): Promise<MemberNoteView> {
    const note = await this.readableNote(viewer, noteId);
    const abilities = await abilitiesOf(this.prisma, this.entitlements, viewer);
    assertWritable(abilities);
    if (!canEdit(viewer, abilities, note)) {
      throw new ForbiddenException(
        note.audience === "PARTY" && !abilities.partyNotes
          ? "The world's admins have turned off party notes for you."
          : "Only the note's writer can change it.",
      );
    }
    if (dto.audience !== undefined && dto.audience !== note.audience) {
      if (!isWriter(viewer, note)) {
        throw new ForbiddenException(
          "Only the note's writer can change who reads it.",
        );
      }
      assertCanWrite(abilities, dto.audience);
    }
    const eventChanged =
      dto.timelineEventId !== undefined &&
      dto.timelineEventId !== note.timelineEventId;
    const dateChanged =
      dto.sessionDate !== undefined &&
      dateString(dateOnly(dto.sessionDate)) !== dateString(note.sessionDate);
    if (eventChanged || dateChanged) {
      if (!canEditSession(viewer, note)) {
        throw new ForbiddenException(
          "Only the note's writer and the world's authors can change its session.",
        );
      }
      if (eventChanged) {
        // Nobody clears or replaces an event they can't read, and nobody
        // names one they can't read.
        if (note.timelineEventId) {
          await this.assertReadableEvent(viewer, note.timelineEventId);
        }
        if (dto.timelineEventId) {
          await this.assertReadableEvent(viewer, dto.timelineEventId);
        }
      }
    }

    const data: Prisma.MemberNoteUncheckedUpdateManyInput = {
      ...(dto.title !== undefined && { title: dto.title.trim() }),
      ...(dto.body !== undefined && { body: dto.body }),
      ...(dto.audience !== undefined && { audience: dto.audience }),
      ...(eventChanged && { timelineEventId: dto.timelineEventId }),
      ...(dateChanged && { sessionDate: dateOnly(dto.sessionDate) }),
      lastEditedByUserId: viewer.principal.userId,
    };
    // With baseUpdatedAt, the change applies only to the note as the editor
    // loaded it, so two people editing a party note can't overwrite each
    // other without knowing. The audience and event decide who may edit, so
    // the change also applies only while they are as checked above.
    const base = dto.baseUpdatedAt ? new Date(dto.baseUpdatedAt) : null;
    const { count } = await this.prisma.memberNote.updateMany({
      where: {
        id: note.id,
        deletedAt: null,
        audience: note.audience,
        timelineEventId: note.timelineEventId,
        ...(base && { updatedAt: base }),
      },
      data,
    });
    if (count === 0) {
      throw new ConflictException(
        "Someone else changed this note after you opened it. Copy your changes, reload the note, and try again.",
      );
    }
    return this.get(viewer, note.id);
  }

  /**
   * Deletes a note: its writer, or the world's admins for a shared note.
   * Nobody else can see a private note, so only its writer deletes it.
   */
  async remove(viewer: WorldViewer, noteId: string): Promise<void> {
    const note = await this.readableNote(viewer, noteId);
    const abilities = await abilitiesOf(this.prisma, this.entitlements, viewer);
    assertWritable(abilities);
    if (!canDelete(viewer, abilities, note)) {
      throw new ForbiddenException("Only the note's writer can delete it.");
    }
    await this.prisma.memberNote.update({
      where: { id: note.id },
      data: { deletedAt: this.clock.now() },
    });
  }

  /**
   * "Add to the world": copies a session note into its event's description,
   * under the note's title, or into a new lore article about the event. The
   * copy is an ordinary Author/GM edit, recorded in the world's history, and
   * the note links to it. The note counts as added while that history entry
   * isn't undone (see MemberNote.promotedEntryId), so undoing the copy makes
   * the note addable again. The copy and the link are saved together.
   */
  async addToWorld(
    viewer: WorldViewer,
    noteId: string,
    to: "event" | "lore",
    audit: AuditContext,
  ): Promise<MemberNoteView> {
    await this.readableNote(viewer, noteId);
    const abilities = await abilitiesOf(this.prisma, this.entitlements, viewer);
    assertWritable(abilities);
    if (!canAddToWorld(viewer, abilities)) {
      throw new ForbiddenException(
        "Only the world's authors can add notes to the world.",
      );
    }
    const projectId = viewer.project.id;

    await this.ledger.batch(
      projectId,
      audit,
      async () => {
        // Locks the note, then reads it again: what is copied is the note as
        // it is now, and a second "Add" racing this one waits, then finds it
        // added and rolls its batch back.
        const note = await this.ledger.transact(audit, async (tx) => {
          await tx.$queryRaw`
            SELECT id FROM member_notes WHERE id = ${noteId} FOR UPDATE`;
          return tx.memberNote.findFirst({
            where: { id: noteId, projectId, ...readableWhere(viewer) },
          });
        });
        if (!note) throw new NotFoundException("Note not found");
        if (!note.timelineEventId) {
          throw new BadRequestException(
            "Only session notes, which name an event, can be added to the world.",
          );
        }
        const added = await this.ledger.transact(audit, (tx) =>
          addedStates(tx, [note]),
        );
        if (added.get(note.id)) {
          throw new ConflictException(
            "This note was already added to the world.",
          );
        }
        const eventId = note.timelineEventId;
        await this.assertReadableEvent(viewer, eventId);
        const target =
          to === "event"
            ? await this.appendToEvent(projectId, eventId, note, audit)
            : await this.newLoreArticle(projectId, eventId, note, audit);
        await this.ledger.transact(audit, (tx, ledger) =>
          tx.memberNote.update({
            where: { id: note.id },
            data: {
              promotedToModel: target.model,
              promotedToId: target.id,
              promotedEntryId: ledger.entryIdFor(target.model, target.id),
            },
          }),
        );
      },
      { lockRenames: false },
    );
    return this.get(viewer, noteId);
  }

  /**
   * The viewer's own notes, every audience, for them to keep. An author
   * viewing the world as a player gets that player's notes without the
   * private ones, which only the player reads. Given as the JSON's parts, so
   * that the texts of all the notes are never in memory together.
   */
  async *exportOwn(viewer: WorldViewer): AsyncGenerator<string> {
    const where: Prisma.MemberNoteWhereInput = {
      projectId: viewer.project.id,
      authorUserId: readerUserId(viewer),
      ...(viewer.viewingAs && { audience: { not: "PRIVATE" as const } }),
      deletedAt: null,
    };
    const orderBy = [{ createdAt: "asc" as const }, { id: "asc" as const }];
    const ids = (
      await this.prisma.memberNote.findMany({
        where,
        orderBy,
        select: { id: true },
      })
    ).map(({ id }) => id);

    const about = JSON.stringify({
      format: NOTES_EXPORT_FORMAT,
      version: NOTES_EXPORT_VERSION,
      exportedAt: this.clock.now().toISOString(),
      world: { slug: viewer.project.slug, name: viewer.project.name },
    });
    yield `${about.slice(0, -1)},"notes":[`;
    let separator = "";
    for (let start = 0; start < ids.length; start += EXPORT_BATCH) {
      const rows = await this.prisma.memberNote.findMany({
        where: { ...where, id: { in: ids.slice(start, start + EXPORT_BATCH) } },
        orderBy,
      });
      const events = await readableRecords(
        this.prisma,
        viewer,
        rows.flatMap((note) => eventRef(note) ?? []),
      );
      for (const note of rows) {
        const ref = eventRef(note);
        const event = ref ? events.get(recordKey(ref)) : undefined;
        yield separator +
          JSON.stringify({
            id: note.id,
            audience: note.audience,
            title: note.title,
            body: note.body,
            event: event ? { id: event.id, name: event.name } : null,
            sessionDate: dateString(note.sessionDate),
            createdAt: note.createdAt.toISOString(),
            updatedAt: note.updatedAt.toISOString(),
          });
        separator = ",";
      }
    }
    yield "]}";
  }

  private async appendToEvent(
    projectId: string,
    eventId: string,
    note: MemberNote,
    audit: AuditContext,
  ): Promise<RecordRef> {
    // Locked in the batch's transaction, so an edit of the description made
    // meanwhile can't be overwritten by the appended copy.
    const [event] = await this.ledger.transact(
      audit,
      (tx) =>
        tx.$queryRaw<{ description: string | null }[]>`
        SELECT description FROM timeline_events
         WHERE id = ${eventId} AND "projectId" = ${projectId}
           FOR UPDATE`,
    );
    if (!event) throw new NotFoundException("Timeline event not found");
    const current = event.description?.trim() ?? "";
    const copy = `## ${note.title.trim()}\n\n${withoutMarkers(note.body).trim()}`;
    const description = current ? `${current}\n\n${copy}` : copy;
    if (description.length > PROSE_MAX) {
      throw new BadRequestException(
        "The event's description would be too long with this note. Add it as a lore article instead.",
      );
    }
    await this.timeline.update(projectId, eventId, { description }, audit);
    return { model: "TimelineEvent", id: eventId };
  }

  private async newLoreArticle(
    projectId: string,
    eventId: string,
    note: MemberNote,
    audit: AuditContext,
  ): Promise<RecordRef> {
    const title = note.title.trim();
    if (!isReferenceSafeName(title)) {
      throw new BadRequestException(
        `${referenceSafeNameMessage("The note's title")} Rename the note first.`,
      );
    }
    const content = withoutMarkers(note.body);
    if (!content.trim()) {
      throw new BadRequestException("The note is empty.");
    }
    const article = await this.lore.create(
      projectId,
      { title, content, timelineEventId: eventId },
      audit,
    );
    return { model: "LoreArticle", id: article.id };
  }

  private async view(
    viewer: WorldViewer,
    abilities: ViewerAbilities,
    note: MemberNote,
  ): Promise<MemberNoteView> {
    const [summary] = await this.views(viewer, abilities, [note]);
    return { ...summary!, body: note.body };
  }

  private async views(
    viewer: WorldViewer,
    abilities: ViewerAbilities,
    notes: NoteRow[],
  ): Promise<MemberNoteSummary[]> {
    const refs = notes.flatMap((n) => [
      ...(eventRef(n) ? [eventRef(n)!] : []),
      ...(addedRef(n) ? [addedRef(n)!] : []),
    ]);
    const [records, added, people] = await Promise.all([
      readableRecords(this.prisma, viewer, refs),
      addedStates(this.prisma, notes),
      worldPeople(
        this.prisma,
        viewer.project,
        notes.flatMap((n) => [n.authorUserId, n.lastEditedByUserId]),
      ),
    ]);
    const labelOf = (ref: RecordRef | null): RecordLabel | null =>
      (ref && records.get(recordKey(ref))) || null;
    return notes.map((note) =>
      noteView(note, viewer, abilities, people, {
        event: labelOf(eventRef(note)),
        isAdded: added.get(note.id) ?? false,
        added: added.get(note.id) ? labelOf(addedRef(note)) : null,
      }),
    );
  }

  /** A live note of this world that the viewer may read, or 404. */
  private async readableNote(
    viewer: WorldViewer,
    noteId: string,
  ): Promise<MemberNote> {
    const note = await this.prisma.memberNote.findFirst({
      where: {
        id: noteId,
        projectId: viewer.project.id,
        ...readableWhere(viewer),
      },
    });
    if (!note) throw new NotFoundException("Note not found");
    return note;
  }

  private async assertReadableEvent(viewer: WorldViewer, eventId: string) {
    const ref: RecordRef = { model: "TimelineEvent", id: eventId };
    const found = await readableRecords(this.prisma, viewer, [ref]);
    if (!found.has(recordKey(ref))) {
      throw new NotFoundException("Timeline event not found");
    }
  }
}

/**
 * The notes the viewer may read. Private notes are their writer's alone, so
 * an author viewing the world as a player sees that player's notes but not
 * their private ones.
 */
export function readableWhere(
  viewer: WorldViewer,
): Prisma.MemberNoteWhereInput {
  const me = readerUserId(viewer);
  return {
    deletedAt: null,
    OR: [
      { audience: "PARTY" },
      viewer.viewingAs
        ? { authorUserId: me, audience: { not: "PRIVATE" as const } }
        : { authorUserId: me },
      ...(isAuthorRole(viewer) ? [{ audience: "GM" as const }] : []),
    ],
  };
}

/** Viewing the world as a player answers as that player would see it. */
function isWriter(viewer: WorldViewer, note: NoteRow): boolean {
  return note.authorUserId === readerUserId(viewer);
}

function assertCanWrite(abilities: ViewerAbilities, audience: NoteAudience) {
  assertWritable(abilities);
  if (audience === "PARTY" && !abilities.partyNotes) {
    throw new ForbiddenException(
      "The world's admins have turned off party notes for you.",
    );
  }
}

function canEdit(
  viewer: WorldViewer,
  abilities: ViewerAbilities,
  note: NoteRow,
): boolean {
  if (!abilities.write) return false;
  if (note.audience === "PARTY") {
    return (
      abilities.partyNotes &&
      (isWriter(viewer, note) || note.timelineEventId !== null)
    );
  }
  return isWriter(viewer, note);
}

/**
 * Who changes a note's event and session date: its writer and the world's
 * authors. Others who may edit a party session note change its text only.
 */
function canEditSession(viewer: WorldViewer, note: NoteRow): boolean {
  return isWriter(viewer, note) || isAuthorRole(viewer);
}

function canDelete(
  viewer: WorldViewer,
  abilities: ViewerAbilities,
  note: NoteRow,
): boolean {
  if (!abilities.write) return false;
  if (isWriter(viewer, note)) return true;
  return note.audience !== "PRIVATE" && canModerate(viewer);
}

/** Whether the viewer may add notes to the world at all. */
function canAddToWorld(
  viewer: WorldViewer,
  abilities: ViewerAbilities,
): boolean {
  return abilities.write && isAuthorRole(viewer);
}

function eventRef(note: NoteRow): RecordRef | null {
  return note.timelineEventId
    ? { model: "TimelineEvent", id: note.timelineEventId }
    : null;
}

function addedRef(note: NoteRow): RecordRef | null {
  return note.promotedToId &&
    (note.promotedToModel === "TimelineEvent" ||
      note.promotedToModel === "LoreArticle")
    ? { model: note.promotedToModel, id: note.promotedToId }
    : null;
}

/**
 * Whether each note is added to the world: it names the history entry of
 * its copy, and that entry isn't undone. An entry pruned from history still
 * counts as added.
 */
async function addedStates(
  db: Pick<PrismaService, "ledgerEntry">,
  notes: NoteRow[],
): Promise<Map<string, boolean>> {
  const entryIds = notes.flatMap((n) => n.promotedEntryId ?? []);
  const undone = new Set(
    entryIds.length
      ? (
          await db.ledgerEntry.findMany({
            where: { id: { in: entryIds }, undoneByEntryId: { not: null } },
            select: { id: true },
          })
        ).map((e) => e.id)
      : [],
  );
  return new Map(
    notes.map((n) => [
      n.id,
      n.promotedEntryId !== null && !undone.has(n.promotedEntryId),
    ]),
  );
}

/** A YYYY-MM-DD string as the date column stores it. */
function dateOnly(value: string | null | undefined): Date | null {
  return value ? new Date(`${value}T00:00:00.000Z`) : null;
}

function dateString(value: Date | null): string | null {
  return value ? value.toISOString().slice(0, 10) : null;
}

function noteView(
  note: NoteRow,
  viewer: WorldViewer,
  abilities: ViewerAbilities,
  people: Map<string, WorldPerson>,
  labels: {
    event: RecordLabel | null;
    isAdded: boolean;
    added: RecordLabel | null;
  },
): MemberNoteSummary {
  const editedByOther =
    note.lastEditedByUserId !== null &&
    note.lastEditedByUserId !== note.authorUserId;
  return {
    id: note.id,
    audience: note.audience,
    title: note.title,
    author: personOf(people, note.authorUserId),
    lastEditedBy: editedByOther
      ? personOf(people, note.lastEditedByUserId)
      : null,
    event: labels.event,
    isSessionNote: note.timelineEventId !== null,
    sessionDate: dateString(note.sessionDate),
    isAddedToWorld: labels.isAdded,
    addedToWorld: labels.added,
    createdAt: note.createdAt.toISOString(),
    updatedAt: note.updatedAt.toISOString(),
    canEdit: canEdit(viewer, abilities, note),
    canDelete: canDelete(viewer, abilities, note),
    canAddToWorld:
      canAddToWorld(viewer, abilities) && !labels.isAdded && !!labels.event,
  };
}
