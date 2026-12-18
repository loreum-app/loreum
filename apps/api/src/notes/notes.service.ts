import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type {
  MemberNotesResponse,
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
  isAuthorRole,
  type ViewerAbilities,
} from "../members/member-abilities";
import { personOf, worldPeople } from "../members/world-people";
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
import type { WorldViewer } from "../world-access/world-viewer";
import type {
  CreateMemberNoteDto,
  ListMemberNotesQueryDto,
  UpdateMemberNoteDto,
} from "./dto/member-note.dto";

/** The format name and version of a member's notes export. */
export const NOTES_EXPORT_FORMAT = "loreum-notes";
export const NOTES_EXPORT_VERSION = 1;

/**
 * Members' notes. Notes are not world data: they stay out of the world's
 * history, and only "Add to the world" turns one into an ordinary,
 * recorded edit of the world. Who reads a note depends on its audience:
 *
 * - PRIVATE: the writer alone. The owner and Authors/GMs never read it, and
 *   nothing here (lists, export, add to the world) returns it to them.
 * - GM: the writer, the owner, and the Authors/GMs.
 * - PARTY: everyone in the world. Anyone who may write party notes may
 *   edit it, which is how players help write session notes.
 *
 * A session note is a note with a timeline event. The event passes through
 * readableRecords like any record, so a note never names an event the viewer
 * can't read.
 */
@Injectable()
export class NotesService {
  constructor(
    private prisma: PrismaService,
    private clock: Clock,
    private ledger: AuditLedgerService,
    private timeline: TimelineService,
    private lore: LoreService,
  ) {}

  async list(
    viewer: WorldViewer,
    query: ListMemberNotesQueryDto,
  ): Promise<MemberNotesResponse> {
    const me = viewer.principal.userId;
    const filters: Prisma.MemberNoteWhereInput[] = [readableWhere(viewer)];
    if (query.audience) filters.push({ audience: query.audience });
    if (query.mine) filters.push({ authorUserId: me });
    if (query.session !== undefined) {
      filters.push({ timelineEventId: query.session ? { not: null } : null });
    }
    if (query.eventId) filters.push({ timelineEventId: query.eventId });

    const [rows, abilities] = await Promise.all([
      this.prisma.memberNote.findMany({
        where: { projectId: viewer.project.id, AND: filters },
        // Session notes by the day they were played, then newest first.
        orderBy: [
          { sessionDate: { sort: "desc", nulls: "last" } },
          { updatedAt: "desc" },
          { id: "asc" },
        ],
      }),
      abilitiesOf(this.prisma, viewer),
    ]);
    return {
      notes: await this.views(viewer, abilities, rows),
      canWrite: abilities.write,
      canWriteParty: abilities.partyNotes,
    };
  }

  async get(viewer: WorldViewer, noteId: string): Promise<MemberNoteView> {
    const note = await this.readableNote(viewer, noteId);
    const abilities = await abilitiesOf(this.prisma, viewer);
    const [view] = await this.views(viewer, abilities, [note]);
    return view!;
  }

  async create(
    viewer: WorldViewer,
    dto: CreateMemberNoteDto,
  ): Promise<MemberNoteView> {
    const abilities = await abilitiesOf(this.prisma, viewer);
    const audience = dto.audience ?? "PRIVATE";
    assertCanWrite(abilities, audience);
    if (dto.timelineEventId) {
      await this.assertReadableEvent(viewer, dto.timelineEventId);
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
    const [view] = await this.views(viewer, abilities, [note]);
    return view!;
  }

  async update(
    viewer: WorldViewer,
    noteId: string,
    dto: UpdateMemberNoteDto,
  ): Promise<MemberNoteView> {
    const note = await this.readableNote(viewer, noteId);
    const abilities = await abilitiesOf(this.prisma, viewer);
    if (!canEdit(viewer, abilities, note)) {
      throw new ForbiddenException(
        note.audience === "PARTY"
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
    if (dto.timelineEventId) {
      await this.assertReadableEvent(viewer, dto.timelineEventId);
    }

    const data: Prisma.MemberNoteUncheckedUpdateManyInput = {
      ...(dto.title !== undefined && { title: dto.title.trim() }),
      ...(dto.body !== undefined && { body: dto.body }),
      ...(dto.audience !== undefined && { audience: dto.audience }),
      ...(dto.timelineEventId !== undefined && {
        timelineEventId: dto.timelineEventId,
      }),
      ...(dto.sessionDate !== undefined && {
        sessionDate: dateOnly(dto.sessionDate),
      }),
      lastEditedByUserId: viewer.principal.userId,
    };
    // With baseUpdatedAt, the change applies only to the note as the editor
    // loaded it, so two people editing a party note can't overwrite each
    // other without knowing.
    const base = dto.baseUpdatedAt ? new Date(dto.baseUpdatedAt) : null;
    const { count } = await this.prisma.memberNote.updateMany({
      where: {
        id: note.id,
        deletedAt: null,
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
    const abilities = await abilitiesOf(this.prisma, viewer);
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
   * or into a new lore article about the event. The copy is an ordinary
   * Author/GM edit, recorded in the world's history, and the note links to
   * it. A note is added once; the copy and the link are saved together.
   */
  async addToWorld(
    viewer: WorldViewer,
    noteId: string,
    to: "event" | "lore",
    audit: AuditContext,
  ): Promise<MemberNoteView> {
    const note = await this.readableNote(viewer, noteId);
    const abilities = await abilitiesOf(this.prisma, viewer);
    if (!canAddToWorld(viewer, abilities)) {
      throw new ForbiddenException(
        "Only the world's authors can add notes to the world.",
      );
    }
    if (!note.timelineEventId) {
      throw new BadRequestException(
        "Only session notes, which name an event, can be added to the world.",
      );
    }
    if (note.promotedToId) {
      throw new ConflictException("This note was already added to the world.");
    }
    const eventId = note.timelineEventId;
    await this.assertReadableEvent(viewer, eventId);
    const projectId = viewer.project.id;

    await this.ledger.batch(
      projectId,
      audit,
      async () => {
        // Locks the note first, so a second "Add" racing this one waits,
        // then finds it added and rolls its batch back.
        const [locked] = await this.ledger.transact(
          audit,
          (tx) =>
            tx.$queryRaw<{ promotedToId: string | null }[]>`
            SELECT "promotedToId" FROM member_notes
             WHERE id = ${note.id} AND "deletedAt" IS NULL
               FOR UPDATE`,
        );
        if (!locked) throw new NotFoundException("Note not found");
        if (locked.promotedToId) {
          throw new ConflictException(
            "This note was already added to the world.",
          );
        }
        const target =
          to === "event"
            ? await this.appendToEvent(projectId, eventId, note, audit)
            : await this.newLoreArticle(projectId, eventId, note, audit);
        await this.ledger.transact(audit, (tx) =>
          tx.memberNote.update({
            where: { id: note.id },
            data: { promotedToModel: target.model, promotedToId: target.id },
          }),
        );
      },
      { lockRenames: false },
    );
    return this.get(viewer, note.id);
  }

  /** The viewer's own notes, every audience, for them to keep. */
  async exportOwn(viewer: WorldViewer) {
    const rows = await this.prisma.memberNote.findMany({
      where: {
        projectId: viewer.project.id,
        authorUserId: viewer.principal.userId,
        deletedAt: null,
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    const events = await readableRecords(
      this.prisma,
      viewer,
      rows.flatMap((n) => eventRef(n) ?? []),
    );
    return {
      format: NOTES_EXPORT_FORMAT,
      version: NOTES_EXPORT_VERSION,
      exportedAt: this.clock.now().toISOString(),
      world: { slug: viewer.project.slug, name: viewer.project.name },
      notes: rows.map((note) => {
        const ref = eventRef(note);
        const event = ref ? events.get(recordKey(ref)) : undefined;
        return {
          id: note.id,
          audience: note.audience,
          title: note.title,
          body: note.body,
          event: event ? { id: event.id, name: event.name } : null,
          sessionDate: dateString(note.sessionDate),
          createdAt: note.createdAt.toISOString(),
          updatedAt: note.updatedAt.toISOString(),
        };
      }),
    };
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
    const description = current
      ? `${current}\n\n${note.body.trim()}`
      : note.body.trim();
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
    if (!note.body.trim()) {
      throw new BadRequestException("The note is empty.");
    }
    const article = await this.lore.create(
      projectId,
      { title, content: note.body, timelineEventId: eventId },
      audit,
    );
    return { model: "LoreArticle", id: article.id };
  }

  private async views(
    viewer: WorldViewer,
    abilities: ViewerAbilities,
    notes: MemberNote[],
  ): Promise<MemberNoteView[]> {
    const refs = notes.flatMap((n) => [
      ...(eventRef(n) ? [eventRef(n)!] : []),
      ...(addedRef(n) ? [addedRef(n)!] : []),
    ]);
    const [records, people] = await Promise.all([
      readableRecords(this.prisma, viewer, refs),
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
        added: labelOf(addedRef(note)),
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

/** The notes the viewer may read. Private notes are their writer's alone. */
function readableWhere(viewer: WorldViewer): Prisma.MemberNoteWhereInput {
  const me = viewer.principal.userId;
  return {
    deletedAt: null,
    OR: [
      { audience: "PARTY" },
      { authorUserId: me },
      ...(isAuthorRole(viewer) ? [{ audience: "GM" as const }] : []),
    ],
  };
}

function isWriter(viewer: WorldViewer, note: MemberNote): boolean {
  return note.authorUserId === viewer.principal.userId;
}

function assertCanWrite(abilities: ViewerAbilities, audience: NoteAudience) {
  if (!abilities.write) {
    throw new ForbiddenException(
      "Your membership is read-only while the world's owner is over their plan's limits.",
    );
  }
  if (audience === "PARTY" && !abilities.partyNotes) {
    throw new ForbiddenException(
      "The world's admins have turned off party notes for you.",
    );
  }
}

function canEdit(
  viewer: WorldViewer,
  abilities: ViewerAbilities,
  note: MemberNote,
): boolean {
  if (!abilities.write) return false;
  if (note.audience === "PARTY") return abilities.partyNotes;
  return isWriter(viewer, note);
}

function canDelete(
  viewer: WorldViewer,
  abilities: ViewerAbilities,
  note: MemberNote,
): boolean {
  if (!abilities.write) return false;
  if (isWriter(viewer, note)) return true;
  return note.audience !== "PRIVATE" && viewer.isAdmin;
}

/** Whether the viewer may add notes to the world at all. */
function canAddToWorld(
  viewer: WorldViewer,
  abilities: ViewerAbilities,
): boolean {
  return abilities.write && isAuthorRole(viewer);
}

function eventRef(note: MemberNote): RecordRef | null {
  return note.timelineEventId
    ? { model: "TimelineEvent", id: note.timelineEventId }
    : null;
}

function addedRef(note: MemberNote): RecordRef | null {
  return note.promotedToId &&
    (note.promotedToModel === "TimelineEvent" ||
      note.promotedToModel === "LoreArticle")
    ? { model: note.promotedToModel, id: note.promotedToId }
    : null;
}

/** A YYYY-MM-DD string as the date column stores it. */
function dateOnly(value: string | null | undefined): Date | null {
  return value ? new Date(`${value}T00:00:00.000Z`) : null;
}

function dateString(value: Date | null): string | null {
  return value ? value.toISOString().slice(0, 10) : null;
}

function noteView(
  note: MemberNote,
  viewer: WorldViewer,
  abilities: ViewerAbilities,
  people: Map<string, WorldPerson>,
  labels: { event: RecordLabel | null; added: RecordLabel | null },
): MemberNoteView {
  const editedByOther =
    note.lastEditedByUserId !== null &&
    note.lastEditedByUserId !== note.authorUserId;
  return {
    id: note.id,
    audience: note.audience,
    title: note.title,
    body: note.body,
    author: personOf(people, note.authorUserId),
    lastEditedBy: editedByOther
      ? personOf(people, note.lastEditedByUserId)
      : null,
    event: labels.event,
    isSessionNote: note.timelineEventId !== null,
    sessionDate: dateString(note.sessionDate),
    addedToWorld: labels.added,
    createdAt: note.createdAt.toISOString(),
    updatedAt: note.updatedAt.toISOString(),
    canEdit: canEdit(viewer, abilities, note),
    canDelete: canDelete(viewer, abilities, note),
    canAddToWorld:
      canAddToWorld(viewer, abilities) &&
      note.promotedToId === null &&
      !!labels.event,
  };
}
