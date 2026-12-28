import {
  cleanup,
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
  textsVersion: "t1",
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

/** A download whose file holds these versions of the set and of its texts. */
const fileOf = (version: string, texts: string) => () =>
  Promise.resolve(
    new Headers({
      "Loreum-Sheet-Version": version,
      "Loreum-Sheet-Texts": texts,
    }),
  );

beforeEach(() => {
  vi.mocked(api).mockReset().mockResolvedValue(SUMMARY);
  vi.mocked(downloadFile).mockReset().mockImplementation(fileOf("v1", "t1"));
  window.localStorage.clear();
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

  describe("marking after a download", () => {
    const openMark = async () => {
      fireEvent.click(await screen.findByRole("button", { name: /^Mark as/ }));
      return within(await screen.findByRole("dialog"));
    };
    const downloadSheet = async () => {
      await show();
      await screen.findByText("12 lines");
      fireEvent.click(button("Download spreadsheet"));
      await waitFor(() => expect(button("Download spreadsheet")).toBeEnabled());
      await waitFor(() => expect(api).toHaveBeenCalledTimes(2));
    };
    const CHANGED = /^Something changed after you downloaded this script\./;
    /** The summary after a line changed, and after a mark of some lines. */
    const REWORDED = { ...SUMMARY, version: "v2", textsVersion: "t2" };
    const MARKED = { ...SUMMARY, version: "v2" };
    const NOT_HERE = /^You haven't downloaded this script in this browser\./;

    it("marks the downloaded sheet without a question when nothing changed", async () => {
      await downloadSheet();
      const dialog = await openMark();

      expect(dialog.queryByText(CHANGED)).toBeNull();
      expect(dialog.queryByText(NOT_HERE)).toBeNull();
      expect(
        dialog.getByRole("button", { name: "Mark as recorded" }),
      ).toBeEnabled();
    });

    it("doesn't ask when only a mark changed since a whole script was downloaded", async () => {
      await downloadSheet();
      vi.mocked(api).mockResolvedValue(MARKED);
      const dialog = await openMark();
      await waitFor(() => expect(api).toHaveBeenCalledTimes(3));

      expect(dialog.queryByText(CHANGED)).toBeNull();
      expect(
        dialog.getByRole("button", { name: "Mark as recorded" }),
      ).toBeEnabled();
    });

    it("asks when a mark changed since a script of only the changes was downloaded", async () => {
      await show();
      await screen.findByText("12 lines");
      fireEvent.click(
        screen.getByRole("checkbox", {
          name: "Only what is new, changed, or removed",
        }),
      );
      fireEvent.click(button("Download spreadsheet"));
      await waitFor(() => expect(api).toHaveBeenCalledTimes(2));
      vi.mocked(api).mockResolvedValue(MARKED);

      expect(await (await openMark()).findByText(CHANGED)).toBeVisible();
    });

    it("knows the download again when the same filters are chosen in another order", async () => {
      await show();
      await choose("Speaker", "Mara Voss");
      await choose("Quest", "Lamp oil");
      await waitFor(() => expect(button("Download spreadsheet")).toBeEnabled());
      fireEvent.click(button("Download spreadsheet"));
      await waitFor(() => expect(downloadFile).toHaveBeenCalled());
      cleanup();
      await show();
      await choose("Quest", "Lamp oil");
      await choose("Speaker", "Mara Voss");
      await waitFor(() => expect(button("Mark as recorded")).toBeEnabled());

      expect((await openMark()).queryByText(NOT_HERE)).toBeNull();
    });

    it("offers a new download when a line changed since, also after the page was left", async () => {
      await downloadSheet();
      cleanup();
      vi.mocked(api).mockResolvedValue(REWORDED);
      await show();
      const dialog = await openMark();
      expect(await dialog.findByText(CHANGED)).toBeVisible();

      vi.mocked(downloadFile).mockImplementation(fileOf("v2", "t2"));
      fireEvent.click(dialog.getByRole("button", { name: "Download again" }));

      await waitFor(() => expect(downloadFile).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(button("Download spreadsheet")).toBeEnabled());
      expect((await openMark()).queryByText(CHANGED)).toBeNull();
    });

    it("marks the lines as they are now when the author chooses that", async () => {
      await downloadSheet();
      vi.mocked(api).mockImplementation((path) =>
        Promise.resolve(path.endsWith("/marks") ? { saved: 4 } : REWORDED),
      );
      const dialog = await openMark();
      fireEvent.click(
        await dialog.findByRole("button", { name: "Mark as they are now" }),
      );

      expect(await screen.findByText(/^Marked 4 changes/)).toBeVisible();
      expect(api).toHaveBeenCalledWith(`${SHEETS}/marks`, {
        method: "POST",
        body: JSON.stringify({ version: "v2" }),
      });
    });

    it("shows the choice when a line changes while the dialog is open", async () => {
      await downloadSheet();
      const dialog = await openMark();
      await waitFor(() => expect(api).toHaveBeenCalledTimes(3));
      vi.mocked(api).mockImplementation((path) =>
        path.endsWith("/marks")
          ? Promise.reject(new ApiError(409, null, "The story changed."))
          : Promise.resolve(REWORDED),
      );
      fireEvent.click(dialog.getByRole("button", { name: "Mark as recorded" }));

      expect(await dialog.findByText(CHANGED)).toBeVisible();
      expect(dialog.getByRole("alert")).toHaveTextContent("The story changed.");
    });

    it("says that it marks the texts as they are when nothing was downloaded here", async () => {
      await show();
      fireEvent.click(
        await screen.findByRole("button", { name: "Translation" }),
      );
      await choose("Language", /^French/);
      await screen.findByText(/5 translated/);

      expect(
        (await openMark()).getByText(
          "You haven't downloaded this sheet in this browser. This marks the texts as they are now.",
        ),
      ).toBeVisible();
    });
  });

  it("still gives the owner of a read-only world its sheets, and changes nothing", async () => {
    await show({ readOnly: true });

    fireEvent.click(
      await screen.findByRole("button", { name: "Download spreadsheet" }),
    );
    await waitFor(() => expect(downloadFile).toHaveBeenCalled());
    fireEvent.click(button("Translation"));
    await choose("Language", /^French/);
    await screen.findByText(/5 translated/);
    for (const name of [/^Mark as/, /^Forget/, /^Delete/, /^Upload/]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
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

    it("stops the upload when its review is closed", async () => {
      vi.mocked(api).mockImplementation((path) =>
        path.endsWith("/review")
          ? new Promise(() => undefined)
          : Promise.resolve(SUMMARY),
      );
      const dialog = await upload();
      const [, request] = vi
        .mocked(api)
        .mock.calls.find(([path]) => path.endsWith("/review"))!;
      expect(request!.signal!.aborted).toBe(false);

      fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));

      await waitFor(() => expect(request!.signal!.aborted).toBe(true));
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
