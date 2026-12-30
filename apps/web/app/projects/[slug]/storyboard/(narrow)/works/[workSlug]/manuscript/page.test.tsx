import { act, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Project } from "@loreum/types";
import { api } from "@/lib/api";
import { ProjectProvider } from "@/lib/project-context";
import ManuscriptPage from "./page";

const params = { slug: "reach", workSlug: "season-one" };
let search = "";

vi.mock("next/navigation", () => ({
  useParams: () => params,
  useSearchParams: () => new URLSearchParams(search),
  usePathname: () => "/projects/reach/storyboard/works/season-one/manuscript",
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const project: Project = {
  id: "project-1",
  name: "Reach",
  slug: "reach",
  description: null,
  visibility: "PRIVATE",
  ownerId: "user-1",
  usePronouns: false,
  kind: "STORY",
  playersSeePartySheets: true,
  playersSeeNpcSheets: false,
  playersSeeStoryboard: false,
  theme: "loreum",
  creditKind: "NONE",
  creditName: null,
  creditUrl: null,
  grandfathered: false,
  readOnlySince: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const episode = (sequenceNumber: number, title: string) => ({
  id: `chapter-${sequenceNumber}`,
  title,
  sequenceNumber,
  wordCount: 0,
  scenes: [],
});

async function renderManuscript(chapters: ReturnType<typeof episode>[]) {
  vi.mocked(api).mockResolvedValue({
    id: "work-1",
    title: "Season One",
    slug: "season-one",
    format: "TV_SEASON",
    wordCount: 0,
    chapters,
  });
  await act(async () => {
    render(
      <ProjectProvider value={{ project, setProject: vi.fn() }}>
        <ManuscriptPage />
      </ProjectProvider>,
    );
  });
}

beforeEach(() => {
  search = "";
  vi.mocked(api).mockReset();
});

describe("a TV season's manuscript", () => {
  it("heads and counts its parts as episodes", async () => {
    await renderManuscript([episode(1, "Pilot"), episode(2, "Finale")]);

    expect(
      screen.getByText("0 words · 0 scenes · 2 episodes"),
    ).toBeInTheDocument();
    expect(screen.getByText("Episode 1 · 0 words")).toBeInTheDocument();
    expect(screen.getByText("Episode 2 · 0 words")).toBeInTheDocument();
    expect(screen.getAllByText("No scenes in this episode.")).toHaveLength(2);
  });

  it("heads a single part as an episode", async () => {
    search = "chapter=chapter-1";
    await renderManuscript([episode(1, "Pilot")]);

    expect(screen.getByText("Episode 1")).toBeInTheDocument();
  });

  it("says there are no episodes yet", async () => {
    await renderManuscript([]);

    expect(
      screen.getByText("This work has no episodes yet."),
    ).toBeInTheDocument();
  });
});
