import type { CollabPerson } from "@loreum/types";
import type { LiveListener, LiveRooms } from "@/lib/live/live-connection";

/*
 * Stands in for lib/live/live-connection where a test plays the server:
 *
 *   vi.mock("@/lib/live/live-connection", () => import("@/lib/testing/live-connection"));
 */

const open = new Set<LiveConnection>();

export class LiveConnection {
  editing = false;

  constructor(
    readonly rooms: LiveRooms,
    readonly listener: LiveListener,
  ) {
    open.add(this);
  }

  setEditing(editing: boolean): void {
    this.editing = editing;
  }

  close(): void {
    open.delete(this);
  }
}

/** Tells every open page that something changed, or only these records' texts. */
export function tellChanged(texts?: string[]): void {
  open.forEach(({ listener }) => listener.changed(texts));
}

export function showPeople(people: CollabPerson[]): void {
  open.forEach(({ listener }) => listener.people(people));
}

/** Tells every open page that the person's access may have changed. */
export function tellAccessChanged(): void {
  open.forEach(({ listener }) => listener.accessChanged());
}

/** The rooms that open pages and forms have joined. */
export function joinedRooms(): LiveRooms[] {
  return [...open].map(({ rooms }) => rooms);
}

/** The records that this tab says it is editing. */
export function editedRecords(): LiveRooms["record"][] {
  return [...open]
    .filter(({ editing }) => editing)
    .map(({ rooms }) => rooms.record);
}
