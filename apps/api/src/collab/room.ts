import {
  COLLAB_TEXT_FIELDS,
  type CollabModel,
  type CollabRefusal,
} from "@loreum/types";

/** A record's room, or with a field, the room of one of its texts. */
export interface Room {
  projectId: string;
  model: CollabModel;
  id: string;
  field: string | null;
}

/** The room of a text, whose document RoomDocuments loads and saves. */
export interface TextRoom extends Room {
  field: string;
}

/** The room's name, which is its Hocuspocus document name. */
export function roomName({ projectId, model, id, field }: Room): string {
  return [projectId, model, id, ...(field === null ? [] : [field])].join("/");
}

/** The room of a name that roomName made. */
export function roomOf(name: string): Room {
  const [projectId = "", model, id = "", field = null] = name.split("/");
  return { projectId, model: model as CollabModel, id, field };
}

export function isTextRoom(room: Room): room is TextRoom {
  return room.field !== null;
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
