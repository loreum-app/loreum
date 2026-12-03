import { describe, expect, it } from "vitest";
import {
  EMPTY_STACKS,
  UNDO_LIMIT,
  dropLatestDone,
  markRedone,
  markUndone,
  recordChange,
  type ChartChange,
} from "./undo";

const move: ChartChange = {
  kind: "update",
  eventId: "yavin",
  historyEntryId: "entry-1",
  patch: { dateValue: 1, date: "1 ABY" },
};
const rename: ChartChange = {
  kind: "update",
  eventId: "yavin",
  historyEntryId: "entry-2",
  patch: { name: "Battle of Yavin" },
};

describe("undo stacks", () => {
  it("undoes the latest change first and offers it for redo", () => {
    const stacks = markUndone(
      recordChange(recordChange(EMPTY_STACKS, move), rename),
    );
    expect(stacks).toEqual({ done: [move], undone: [rename] });
  });

  it("puts a redone change back with the history entry its redo recorded", () => {
    const undone = markUndone(recordChange(EMPTY_STACKS, move));
    const redone = { ...move, historyEntryId: "entry-3" };
    expect(markRedone(undone, redone)).toEqual({ done: [redone], undone: [] });
  });

  it("discards what could be redone when a new change is made", () => {
    const undone = markUndone(
      recordChange(recordChange(EMPTY_STACKS, move), rename),
    );
    const deletion: ChartChange = {
      kind: "delete",
      eventId: "endor",
      historyEntryId: "entry-4",
    };
    expect(recordChange(undone, deletion)).toEqual({
      done: [move, deletion],
      undone: [],
    });
  });

  it("points later changes at the new event when a create is redone", () => {
    const create: ChartChange = {
      kind: "create",
      eventId: "old-id",
      historyEntryId: "entry-1",
      fields: { name: "New event", dateValue: 0 },
    };
    const renameNew: ChartChange = { ...rename, eventId: "old-id" };
    const bothUndone = markUndone(
      markUndone(recordChange(recordChange(EMPTY_STACKS, create), renameNew)),
    );
    const recreated: ChartChange = {
      ...create,
      eventId: "new-id",
      historyEntryId: "entry-5",
    };
    expect(markRedone(bothUndone, recreated)).toEqual({
      done: [recreated],
      undone: [{ ...renameNew, eventId: "new-id" }],
    });
  });

  it("redoes an era move as one change, with the entry its redo recorded", () => {
    const eraMove: ChartChange = {
      kind: "shiftEra",
      eraId: "galactic-civil-war",
      historyEntryId: "entry-6",
      shift: { amount: 2, unit: "value" },
    };
    const undone = markUndone(
      recordChange(recordChange(EMPTY_STACKS, move), eraMove),
    );
    const redone: ChartChange = { ...eraMove, historyEntryId: "entry-7" };
    expect(markRedone(undone, redone)).toEqual({
      done: [move, redone],
      undone: [],
    });
  });

  it("forgets a change that history refused to undo", () => {
    const stacks = recordChange(recordChange(EMPTY_STACKS, move), rename);
    expect(dropLatestDone(stacks)).toEqual({ done: [move], undone: [] });
  });

  it("remembers only the latest changes", () => {
    let stacks = EMPTY_STACKS;
    for (let i = 0; i <= UNDO_LIMIT; i++) {
      stacks = recordChange(stacks, { ...move, historyEntryId: `entry-${i}` });
    }
    expect(stacks.done.map((change) => change.historyEntryId)).toEqual(
      Array.from({ length: UNDO_LIMIT }, (_, i) => `entry-${i + 1}`),
    );
  });

  it("does nothing when there is nothing to undo", () => {
    expect(markUndone(EMPTY_STACKS)).toBe(EMPTY_STACKS);
  });
});
