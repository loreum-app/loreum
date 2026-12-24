import { beforeEach, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { fetchHistory, undoHistoryEntry } from "./history";

vi.mock("@/lib/api", () => ({ api: vi.fn() }));

const dana = { id: "dana", name: "Dana" };

beforeEach(() => vi.mocked(api).mockReset());

it("reads entries of an API from before 0.17.0 as written by one person at one time, with no text to restore", async () => {
  vi.mocked(api).mockResolvedValue({
    entries: [
      { id: "one", person: dana },
      { id: "two", person: null },
    ],
    total: 2,
  });

  expect(await fetchHistory("saltmere", { limit: 10, offset: 0 })).toEqual({
    entries: [
      {
        id: "one",
        person: dana,
        contributors: [dana],
        lastChangedAt: null,
        restorableTexts: [],
      },
      {
        id: "two",
        person: null,
        contributors: [],
        lastChangedAt: null,
        restorableTexts: [],
      },
    ],
    total: 2,
  });
});

it("asks for one record's page and keeps what the API says of each entry", async () => {
  const page = {
    entries: [
      {
        id: "one",
        person: dana,
        contributors: [dana, { id: "ravi", name: "Ravi" }],
        lastChangedAt: "2026-12-01T16:10:00.000Z",
        restorableTexts: [{ field: "content", label: "Content" }],
      },
    ],
    total: 1,
  };
  vi.mocked(api).mockResolvedValue(page);

  expect(
    await fetchHistory("saltmere", {
      targetModel: "LoreArticle",
      targetId: "tides",
      limit: 10,
      offset: 20,
    }),
  ).toEqual(page);
  expect(vi.mocked(api).mock.calls).toEqual([
    [
      "/projects/saltmere/history?targetModel=LoreArticle&targetId=tides&limit=10&offset=20",
    ],
  ]);
});

it.each([
  [{ id: "undo", notices: ["Not shared again."] }, ["Not shared again."]],
  // An API from before 0.17.0.
  [{ id: "undo" }, []],
])(
  "undoes an entry and returns what the undo left out",
  async (answer, notices) => {
    vi.mocked(api).mockResolvedValue(answer);

    expect(await undoHistoryEntry("saltmere", "one")).toEqual(notices);
    expect(vi.mocked(api).mock.calls).toEqual([
      ["/projects/saltmere/history/one/undo", { method: "POST" }],
    ]);
  },
);
