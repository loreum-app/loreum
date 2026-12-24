import {
  COLLAB_TEXT_FIELDS,
  type CollabModel,
  type CollabPageKind,
  type CollabRefusal,
} from "@loreum/types";

/** A record's room, or with a field, the room of one of its texts. */
export interface AuthorsRoom {
  projectId: string;
  model: CollabModel;
  id: string;
  field: string | null;
}

/** The room of a text, whose document RoomDocuments loads and saves. */
export interface TextRoom extends AuthorsRoom {
  field: string;
}

/** A page that a player can have open (see CollabPageTicketRequest). */
export interface Page {
  kind: CollabPageKind;
  /** Null for a page that shows the whole world's records of a kind. */
  id: string | null;
}

/**
 * The room of the pages that one person has open at one address, which tells
 * them to load again. Nobody else joins it.
 */
export interface PageRoom {
  projectId: string;
  readerId: string;
  /** Null for a page of an author that no player can open. */
  page: Page | null;
}

export type Room = AuthorsRoom | PageRoom;

/** Stands in a page room's name where the others have their model. */
const PAGE = "page";

/** The room's name, which is its Hocuspocus document name. */
export function roomName(room: Room): string {
  if (isPageRoom(room)) {
    const { projectId, readerId, page } = room;
    return [projectId, PAGE, readerId, page?.kind, page?.id]
      .filter((part) => part != null)
      .join("/");
  }
  const { projectId, model, id, field } = room;
  return [projectId, model, id, ...(field === null ? [] : [field])].join("/");
}

/** The room of a name that roomName made. */
export function roomOf(name: string): Room {
  const [projectId = "", model, id = "", ...rest] = name.split("/");
  if (model === PAGE) {
    const [kind, pageId = null] = rest;
    return {
      projectId,
      readerId: id,
      page: kind ? { kind: kind as CollabPageKind, id: pageId } : null,
    };
  }
  const [field = null] = rest;
  return { projectId, model: model as CollabModel, id, field };
}

export function isPageRoom(room: Room): room is PageRoom {
  return "readerId" in room;
}

export function isTextRoom(room: Room): room is TextRoom {
  return !isPageRoom(room) && room.field !== null;
}

export function textFieldsOf(model: CollabModel): readonly string[] {
  return model in COLLAB_TEXT_FIELDS
    ? COLLAB_TEXT_FIELDS[model as keyof typeof COLLAB_TEXT_FIELDS]
    : [];
}

/**
 * Refuses a join. Hocuspocus sends `reason` to the client and logs only
 * errors with a message, so this has none: a refusal is no fault.
 */
export class JoinRefused extends Error {
  constructor(readonly reason: CollabRefusal) {
    super();
  }
}
