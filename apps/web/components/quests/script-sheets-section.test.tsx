import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ScriptSheetSummary, TranslationReview } from "@loreum/types";
import { WorldProvider } from "@/components/quests/test-world";
import { api, ApiError, downloadFile } from "@/lib/api";
import { ScriptSheetsSection } from "./script-sheets-section";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
  downloadFile: vi.fn(),
}));

const SHEETS = "/projects/reach/script-sheets";

const SUMMARY: ScriptSheetSummary = {
  speakers: [{ key: "mara", name: "Mara Voss" }],
  quests: [{ id: "oil", name: "Lamp oil" }],
  conversations: [{ id: "gate", name: "At the gate" }],
  languages: ["fr"],
  hasRecorded: true,
  counts: {
    texts: 12,
    added: 2,
    changed: 1,
    removed: 1,
    translated: 5,
    outOfDate: 1,
  },
  version: "v1",
};

const none = { count: 0, rows: [] };
const REVIEW: TranslationReview = {
  language: "fr",
  added: {
    count: 1,
    rows: [
      {
        row: 2,
        id: "a",
        place: "At the gate",
        original: "Thank you.",
        current: null,
        translation: "Merci.",
        previous: null,
        missing: [],
        extra: [],
      },
    ],
  },
  changed: none,
  outOfDate: none,
  mismatched: {
    count: 1,
    rows: [
      {
        row: 3,
        id: "b",
        place: "At the gate",
        original: "Halt, {player}.",
        current: null,
        translation: "Halte, {joueur}.",
        previous: null,
        missing: ["{player}"],
        extra: ["{joueur}"],
      },
    ],
  },
  unknown: { count: 1, rows: [{ row: 9, id: "gone" }] },
  unchanged: 0,
  empty: 0,
  superseded: 0,
  version: "r1",
};

beforeEach(() => {
  vi.mocked(api).mockReset().mockResolvedValue(SUMMARY);
  vi.mocked(downloadFile).mockReset().mockResolvedValue(undefined);
});

const show = async (props: Partial<Parameters<typeof WorldProvider>[0]> = {}) =>
  render(
    <WorldProvider {...props}>
      <ScriptSheetsSection />
    </WorldProvider>,
  );
const button = (name: string) => screen.getByRole("button", { name });
const choose = async (field: string, option: string | RegExp) => {
  fireEvent.click(await screen.findByLabelText(field));
  fireEvent.click(await screen.findByRole("button", { name: option }));
};

describe("the voice and translation page", () => {
  it("downloads one speaker's changed lines, without secrets when they are turned off", async () => {
    await show();
    expect(
      await screen.findByText(
        "2 new, 1 changed, and 1 removed since they were last marked as recorded.",
      ),
    ).toBeVisible();

    await choose("Speaker", "Mara Voss");
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: "Only what is new, changed, or removed",
      }),
    );
    fireEvent.click(screen.getByRole("checkbox", { name: "Include secrets" }));
    await waitFor(() => expect(button("Download spreadsheet")).toBeEnabled());
    fireEvent.click(button("Download spreadsheet"));

    await waitFor(() =>
      expect(downloadFile).toHaveBeenCalledWith(
        `${SHEETS}/file?speaker=mara&rows=changes&secrets=omit`,
        "reach-voice-script.xlsx",
      ),
    );
  });

  it("says that nothing was recorded yet before the first mark", async () => {
    vi.mocked(api).mockResolvedValue({
      ...SUMMARY,
      hasRecorded: false,
      counts: { ...SUMMARY.counts, added: 12, changed: 0, removed: 0 },
    });
    await show();

    expect(
      await screen.findByText("None marked as recorded yet."),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Forget recordings" }),
    ).toBeNull();
  });

  it("marks what it showed as recorded after asking", async () => {
    await show();
    await screen.findByText("12 lines");
    fireEvent.click(button("Mark as recorded"));
    const dialog = within(await screen.findByRole("dialog"));
    expect(
      dialog.getByText(
        "With the filters you chose, this covers 4 lines: 2 new, 1 changed, and 1 removed.",
      ),
    ).toBeVisible();

    vi.mocked(api).mockResolvedValueOnce({ saved: 4 });
    fireEvent.click(dialog.getByRole("button", { name: "Mark as recorded" }));

    expect(
      await screen.findByText(
        "Marked 4 changes as recorded. You can undo this from the world's history.",
      ),
    ).toBeVisible();
    expect(api).toHaveBeenCalledWith(`${SHEETS}/marks`, {
      method: "POST",
      body: JSON.stringify({ version: "v1" }),
    });
  });

  it("asks for a language before it offers a translation sheet", async () => {
    await show();
    fireEvent.click(await screen.findByRole("button", { name: "Translation" }));
    expect(
      screen.queryByRole("button", { name: "Download spreadsheet" }),
    ).toBeNull();

    await choose("Language", /^French/);

    expect(
      await screen.findByText(/5 translated, 1 out of date\./),
    ).toBeVisible();
    fireEvent.click(button("Download spreadsheet"));
    await waitFor(() =>
      expect(downloadFile).toHaveBeenCalledWith(
        `${SHEETS}/file?language=fr&rows=all&secrets=include`,
        "reach-translation-fr.xlsx",
      ),
    );
  });

  describe("uploading a filled sheet", () => {
    const upload = async () => {
      await show();
      fireEvent.click(
        await screen.findByRole("button", { name: "Translation" }),
      );
      const file = new File(["x"], "filled.xlsx");
      fireEvent.change(screen.getByLabelText("Translation sheet"), {
        target: { files: [file] },
      });
      return within(await screen.findByRole("dialog"));
    };
    const sent = (path: string) =>
      vi
        .mocked(api)
        .mock.calls.filter(([called]) => called === `${SHEETS}/${path}`)
        .map(([, options]) =>
          Object.fromEntries((options!.body as FormData).entries()),
        );

    it("shows what would be saved, and leaves out marks that don't match", async () => {
      vi.mocked(api).mockImplementation((path) =>
        Promise.resolve(
          path.endsWith("/review")
            ? REVIEW
            : path.endsWith("/translations")
              ? { saved: 1 }
              : SUMMARY,
        ),
      );
      const dialog = await upload();

      const check = within(
        await dialog.findByRole("region", { name: "Check these" }),
      );
      expect(check.getByText("Missing: {player}")).toBeVisible();
      expect(check.getByText("Not in the original: {joueur}")).toBeVisible();
      expect(dialog.getByText("row 9 (gone)")).toBeVisible();
      fireEvent.click(
        dialog.getByRole("button", { name: "Save 1 translation" }),
      );

      expect(
        await screen.findByText(/^Saved 1 translation in French\./),
      ).toBeVisible();
      expect(sent("translations")).toMatchObject([
        { version: "r1", mismatched: "omit" },
      ]);
    });

    it("saves those too when asked", async () => {
      vi.mocked(api).mockImplementation((path) =>
        Promise.resolve(
          path.endsWith("/review")
            ? REVIEW
            : path.endsWith("/translations")
              ? { saved: 2 }
              : SUMMARY,
        ),
      );
      const dialog = await upload();
      fireEvent.click(
        await dialog.findByRole("checkbox", { name: "Save these too" }),
      );
      fireEvent.click(
        dialog.getByRole("button", { name: "Save 2 translations" }),
      );

      await waitFor(() =>
        expect(sent("translations")).toMatchObject([{ mismatched: "include" }]),
      );
    });

    it("says why a sheet can't be read", async () => {
      vi.mocked(api).mockImplementation((path) =>
        path.endsWith("/review")
          ? Promise.reject(
              new ApiError(400, null, "Rows 2 and 4 have the same id."),
            )
          : Promise.resolve(SUMMARY),
      );
      const dialog = await upload();

      expect(await dialog.findByRole("alert")).toHaveTextContent(
        "Couldn't read the sheet. Rows 2 and 4 have the same id.",
      );
      expect(dialog.queryByRole("button", { name: /^Save/ })).toBeNull();
    });
  });

  it("asks for nothing on behalf of a player", async () => {
    await show({ role: "PLAYER" });
    expect(screen.getByText("There are no voice scripts here.")).toBeVisible();
    expect(api).not.toHaveBeenCalled();
  });
});
