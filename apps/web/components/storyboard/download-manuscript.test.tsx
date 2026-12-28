import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkFormat } from "@loreum/types";
import { ApiError, downloadFile } from "@/lib/api";
import { DownloadManuscriptButton } from "./download-manuscript";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  downloadFile: vi.fn(),
}));

vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ user: { username: "ana1987", displayName: "Ana P." } }),
}));

const click = (role: string, name: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole(role, { name }));
  });

async function openDialog(format: WorkFormat = "NOVEL") {
  render(
    <DownloadManuscriptButton
      projectSlug="reach"
      work={{ slug: "low-water", title: "Low Water", format }}
      chapters={[
        { id: "c1", title: "Ebb", sequenceNumber: 1 },
        { id: "c2", title: "Flow", sequenceNumber: 2 },
        { id: "c3", title: "Slack", sequenceNumber: 3 },
      ]}
    />,
  );
  await click("button", "Download");
}

/** What each download asked for, as its path, file name, and body. */
const downloads = () =>
  vi
    .mocked(downloadFile)
    .mock.calls.map(([path, filename, options]) => [
      path,
      filename,
      options?.method,
      JSON.parse(String(options?.body)),
    ]);

beforeEach(() => {
  vi.mocked(downloadFile).mockReset();
  vi.mocked(downloadFile).mockResolvedValue(new Headers());
});

describe("downloading a manuscript", () => {
  it("asks for the whole work in a standard layout and no author unless told otherwise, then closes", async () => {
    await openDialog();

    await click("button", "Download");

    expect(downloads()).toEqual([
      [
        "/projects/reach/export/manuscript",
        "low-water.docx",
        "POST",
        {
          work: "low-water",
          format: "docx",
          layout: "standard",
          headings: "numbered",
          author: "",
          language: navigator.language,
        },
      ],
    ]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("sends the choices, with the chosen chapters in the work's order", async () => {
    await openDialog("TV_SEASON");

    await click("radio", "EPUB");
    await click("radio", "Title only");
    await click("radio", "Chosen episodes");
    await click("checkbox", "3. Slack");
    await click("checkbox", "1. Ebb");
    fireEvent.change(screen.getByLabelText("Author name (optional)"), {
      target: { value: " A. Pen " },
    });
    await click("button", "Download");

    expect(downloads()).toEqual([
      [
        "/projects/reach/export/manuscript",
        "low-water.epub",
        "POST",
        expect.objectContaining({
          format: "epub",
          headings: "titles",
          chapterIds: ["c1", "c3"],
          author: "A. Pen",
        }),
      ],
    ]);
  });

  it("suggests the person's display name and fills it in only when they choose it", async () => {
    await openDialog();
    const author = screen.getByLabelText("Author name (optional)");
    expect(author).toHaveProperty("value", "");

    await click("button", "Use Ana P.");

    expect(author).toHaveProperty("value", "Ana P.");
  });

  it("can't start without a chosen chapter", async () => {
    await openDialog();

    await click("radio", "Chosen chapters");

    expect(screen.getByRole("button", { name: "Download" })).toHaveProperty(
      "disabled",
      true,
    );
  });

  it("offers a layout for a Word file only", async () => {
    await openDialog();
    expect(screen.queryByRole("group", { name: "Layout" })).not.toBeNull();

    await click("radio", "EPUB");

    expect(screen.queryByRole("group", { name: "Layout" })).toBeNull();
  });

  it("says what is left out, in the format's words", async () => {
    await openDialog("GAME");

    expect(screen.getByRole("dialog").textContent).toContain(
      "Comments, notes, summaries, scene titles, and secret sections are left out, and so are missions without text",
    );
  });

  it.each([
    [
      new ApiError(422, {}, "There is too much text for one file."),
      "There is too much text for one file.",
    ],
    [
      new TypeError("network error"),
      "The download stopped before it finished. Try again.",
    ],
  ])(
    "stays open and says why when a download fails",
    async (error, message) => {
      vi.mocked(downloadFile).mockRejectedValue(error);
      await openDialog();

      await click("button", "Download");

      expect(screen.getByRole("alert").textContent).toBe(message);
      expect(screen.getByRole("button", { name: "Download" })).toHaveProperty(
        "disabled",
        false,
      );
    },
  );
});
