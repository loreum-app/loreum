import { beforeEach, describe, expect, it } from "vitest";
import {
  clearRecordDrafts,
  countDrafts,
  readDraft,
  restoreDraft,
  restoreDraftOf,
  writeDraft,
} from "./drafts";

interface ChapterForm {
  id: string;
  title: string;
}

const chapters: ChapterForm[] = [{ id: "chapter-1", title: "Low Water" }];

/** The saved values of the chapter a draft is for, as a work page finds them. */
const savedChapter = (draft: Record<string, unknown>) =>
  chapters.find((chapter) => chapter.id === draft.id);

beforeEach(() => {
  window.localStorage.clear();
});

describe("restoreDraftOf", () => {
  it("returns a draft for a record that still exists and differs from it", () => {
    writeDraft("work-1/chapter-form", {
      id: "chapter-1",
      title: "Slack Water",
    });

    expect(restoreDraftOf("work-1/chapter-form", savedChapter)).toEqual({
      id: "chapter-1",
      title: "Slack Water",
    });
  });

  it("drops a draft whose record is gone", () => {
    writeDraft("work-1/chapter-form", {
      id: "chapter-9",
      title: "Slack Water",
    });

    expect(restoreDraftOf("work-1/chapter-form", savedChapter)).toBeUndefined();
    expect(readDraft("work-1/chapter-form")).toBeUndefined();
  });

  it("drops a draft that matches what is saved", () => {
    writeDraft("work-1/chapter-form", { id: "chapter-1", title: "Low Water" });

    expect(restoreDraftOf("work-1/chapter-form", savedChapter)).toBeUndefined();
    expect(readDraft("work-1/chapter-form")).toBeUndefined();
  });

  it("drops a draft written by an older form", () => {
    writeDraft("work-1/chapter-form", { id: "chapter-1", name: "Slack Water" });

    expect(restoreDraftOf("work-1/chapter-form", savedChapter)).toBeUndefined();
    expect(readDraft("work-1/chapter-form")).toBeUndefined();
  });
});

describe("restoreDraft", () => {
  it("drops a draft that the editor's own comparison finds unchanged", () => {
    writeDraft("project-1/world-credit", {
      kind: "SELF",
      name: "Typed before switching kind",
    });

    const restored = restoreDraft(
      "project-1/world-credit",
      { kind: "SELF", name: "" },
      // The editor sends no name unless the kind is CUSTOM.
      (draft, saved) => draft.kind === saved.kind,
    );

    expect(restored).toBeUndefined();
    expect(readDraft("project-1/world-credit")).toBeUndefined();
  });
});

describe("clearRecordDrafts", () => {
  function storeEveryKind() {
    const storage = window.localStorage;
    storage.setItem(
      "loreum:section-draft:project-1/entity-1/secrets",
      '{"values":{}}',
    );
    storage.setItem(
      "loreum:section-draft:project-1/entity-2/secrets",
      '{"values":{}}',
    );
    storage.setItem(
      "loreum:section-draft:project-1/work-1/scene-form",
      '{"values":{}}',
    );
    storage.setItem(
      "loreum:section-draft:project-1/timeline-config",
      '{"values":{}}',
    );
    storage.setItem(
      "loreum:section-draft:project-2/entity-3/notes",
      '{"values":{}}',
    );
    storage.setItem(
      "loreum:scene-draft:scene-1",
      '{"text":"a","baseHash":"h","at":"t","projectId":"project-1"}',
    );
    storage.setItem(
      "loreum:scene-draft:scene-2",
      '{"text":"b","baseHash":"h","at":"t","projectId":"project-2"}',
    );
    // Stored before manuscript drafts recorded their project.
    storage.setItem(
      "loreum:scene-draft:scene-3",
      '{"text":"c","baseHash":"h","at":"t"}',
    );
    storage.setItem("loreum-theme", "dark");
  }

  const storedKeys = () => Object.keys({ ...window.localStorage }).sort();

  it("removes the drafts of a deleted record and of its scenes, and keeps the rest", () => {
    storeEveryKind();

    clearRecordDrafts(["work-1", "scene-3"]);

    expect(storedKeys()).toEqual([
      "loreum-theme",
      "loreum:scene-draft:scene-1",
      "loreum:scene-draft:scene-2",
      "loreum:section-draft:project-1/entity-1/secrets",
      "loreum:section-draft:project-1/entity-2/secrets",
      "loreum:section-draft:project-1/timeline-config",
      "loreum:section-draft:project-2/entity-3/notes",
    ]);
  });

  it("removes every draft of a deleted project, manuscript drafts included", () => {
    storeEveryKind();

    clearRecordDrafts(["project-1"]);

    expect(storedKeys()).toEqual([
      "loreum-theme",
      "loreum:scene-draft:scene-2",
      "loreum:scene-draft:scene-3",
      "loreum:section-draft:project-2/entity-3/notes",
    ]);
    expect(countDrafts()).toBe(3);
  });

  it("matches whole ids, not parts of them", () => {
    storeEveryKind();

    clearRecordDrafts(["entity", "project"]);

    expect(countDrafts()).toBe(8);
  });
});
