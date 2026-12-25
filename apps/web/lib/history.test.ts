import { beforeEach, expect, it, vi } from "vitest";
import { api, ApiError, send } from "@/lib/api";
import { previewUndo, undoHistoryEntry } from "./history";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
  send: vi.fn(),
}));

beforeEach(() => {
  vi.mocked(api).mockReset();
  vi.mocked(send).mockReset();
});

it.each([
  [{ id: "undo", notices: ["Not shared again."] }, ["Not shared again."]],
  // An API from before the notices.
  [{ id: "undo" }, []],
  // An answer that broke off.
  [undefined, []],
])(
  "undoes an entry and returns what the undo left out",
  async (answer, notices) => {
    vi.mocked(send).mockResolvedValue(answer);

    expect(await undoHistoryEntry("saltmere", "one")).toEqual(notices);
    expect(vi.mocked(send).mock.calls).toEqual([
      ["/projects/saltmere/history/one/undo", { method: "POST" }],
    ]);
  },
);

it("asks what an undo would stop sharing", async () => {
  vi.mocked(api).mockResolvedValue({ notices: ["Shared with nobody."] });

  expect(await previewUndo("saltmere", "one")).toEqual(["Shared with nobody."]);
  expect(vi.mocked(api).mock.calls).toEqual([
    ["/projects/saltmere/history/one/undo"],
  ]);
});

it("finds nothing to say on an API without the preview, and passes on other failures", async () => {
  vi.mocked(api).mockRejectedValueOnce(new ApiError(404, null, "Cannot GET"));
  expect(await previewUndo("saltmere", "one")).toEqual([]);

  vi.mocked(api).mockRejectedValueOnce(new ApiError(500, null, "Try later"));
  await expect(previewUndo("saltmere", "one")).rejects.toThrow("Try later");
});
