import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  MyWorldMembership,
  Project,
  WorldBible as Bible,
  WorldBibleRecord,
} from "@loreum/types";
import { api } from "@/lib/api";
import { MembershipProvider } from "@/lib/membership-context";
import { ProjectProvider } from "@/lib/project-context";
import { WorldBible } from "./world-bible";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const PROJECT = {
  id: "world",
  name: "Saltwind Reach",
  slug: "saltwind-reach",
  kind: "VIDEO_GAME",
} as Project;

const PLAYER = { role: "PLAYER" } as MyWorldMembership;

const record = (
  id: string,
  name: string,
  rest: Partial<WorldBibleRecord> = {},
): WorldBibleRecord => ({
  id,
  name,
  line: null,
  facts: [],
  texts: [],
  ...rest,
});

function bible(records: WorldBibleRecord[], rest: Partial<Bible> = {}): Bible {
  return {
    world: { name: "Saltwind Reach", description: null },
    audience: "players",
    until: null,
    available: [{ key: "characters", title: "Characters", count: 2 }],
    total: records.length,
    part: 1,
    parts: 1,
    outline: [
      { title: "Characters", count: records.length, firstPart: 1, lastPart: 1 },
    ],
    chapters: [{ title: "Characters", records }],
    references: {},
    ...rest,
  };
}

function show(membership: MyWorldMembership | null = null) {
  render(
    <MembershipProvider value={membership}>
      <ProjectProvider
        value={{ project: PROJECT, setProject: vi.fn(), viewerReadOnly: false }}
      >
        <WorldBible />
      </ProjectProvider>
    </MembershipProvider>,
  );
}

const page = () => screen.findByRole("article", { name: "World bible" });

/** The query of each request made so far. */
const requests = () =>
  vi
    .mocked(api)
    .mock.calls.map(([path]) =>
      Object.fromEntries(new URL(path, "http://api").searchParams),
    );

beforeEach(() => {
  vi.mocked(api).mockReset();
  window.print = vi.fn();
});

describe("World bible", () => {
  it("starts with the copy without secrets and says so on the page", async () => {
    vi.mocked(api).mockResolvedValue(bible([record("orla", "Orla Venn")]));
    show();

    expect(await page()).toHaveTextContent(
      "For readers. Secrets are left out.",
    );
    expect(requests()).toEqual([
      { audience: "players", pictures: "main", part: "1" },
    ]);
  });

  it("prints only a preview of the current choices, and states the secrets in it", async () => {
    vi.mocked(api).mockResolvedValue(bible([record("orla", "Orla Venn")]));
    show();
    await page();
    const print = screen.getByRole("button", { name: "Print or save as PDF" });
    expect(print).toBeEnabled();

    fireEvent.click(screen.getByRole("radio", { name: "Authors" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Backstory" }));
    expect(print).toBeDisabled();

    vi.mocked(api).mockResolvedValue(
      bible([record("orla", "Orla Venn", { secret: true })], {
        audience: "authors",
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Update preview" }));
    expect(
      await screen.findByText(
        "For the world's authors. This copy contains secrets.",
      ),
    ).toBeVisible();
    expect(requests().at(-1)).toEqual({
      audience: "authors",
      without: "backstory",
      pictures: "main",
      part: "1",
    });

    fireEvent.click(print);
    await vi.waitFor(() => expect(window.print).toHaveBeenCalledOnce());
  });

  it("offers a player no choice of audience", async () => {
    vi.mocked(api).mockResolvedValue(
      bible([record("orla", "Orla Venn")], { audience: null }),
    );
    show(PLAYER);
    await page();

    expect(screen.queryByRole("radio", { name: "Authors" })).toBeNull();
    expect(requests()).toEqual([{ pictures: "main", part: "1" }]);
  });

  it("links names to their records, and leaves a record of another part as text", async () => {
    vi.mocked(api).mockResolvedValue(
      bible([
        record("orla", "Orla Venn", {
          facts: [
            {
              label: "Friends",
              value: [
                { id: "tam", name: "Tam Reed" },
                { id: "gull", name: "Gull Rock" },
              ],
            },
          ],
        }),
        record("tam", "Tam Reed"),
      ]),
    );
    show();
    const orla = (await page()).querySelector<HTMLElement>("#bible-orla")!;

    expect(
      within(orla).getByRole("link", { name: "Tam Reed" }),
    ).toHaveAttribute("href", "#bible-tam");
    expect(orla).toHaveTextContent("Friends: Tam Reed, Gull Rock");
    expect(within(orla).queryByRole("link", { name: "Gull Rock" })).toBeNull();
  });

  it("says that a large world is split into parts and opens the next one", async () => {
    vi.mocked(api).mockResolvedValue(
      bible([record("orla", "Orla Venn")], { total: 251, parts: 2 }),
    );
    show();
    await page();

    expect(
      screen.getByText(/hold 251 records, so the bible is split into 2 parts/),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Next part" }));

    await vi.waitFor(() => expect(requests()).toHaveLength(2));
    expect(requests()[1]).toMatchObject({ part: "2" });
  });
});
