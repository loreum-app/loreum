import { beforeEach, describe, expect, it } from "vitest";
import { readDraft, restoreDraftOf, writeDraft } from "./drafts";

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
