import { useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type {
  HistoryListResponse,
  KnowledgeChange,
  KnowledgeGrant,
  MyWorldMembership,
  Project,
} from "@loreum/types";
import { HistorySection } from "@/components/history-section";
import { RichTextEditor } from "@/components/rich-text/rich-text-editor";
import { SecretSectionFrame } from "@/components/rich-text/secret-section";
import { MembershipProvider } from "@/lib/membership-context";
import { ProjectProvider } from "@/lib/project-context";
import { SectionKnowledge } from "./section-knowledge";

const project = {
  id: "project-1",
  slug: "saltmere",
  ownerId: "dana",
  kind: "TABLETOP",
  readOnlySince: null,
} as Project;

const OWNER = {
  role: "OWNER",
  status: "ACTIVE",
  viewingAs: null,
} as MyWorldMembership;

const ALL_PLAYERS: KnowledgeGrant = {
  id: "grant-all",
  audience: "ALL_PLAYERS",
  character: null,
  member: null,
  from: null,
  active: true,
  note: null,
};

const KNOWLEDGE = "/projects/saltmere/knowledge/section/feast1";

/** The section's grants on the server, and what was asked of it. */
let grants: KnowledgeGrant[];
let refuse: boolean;
let requests: { method: string; path: string; body: KnowledgeChange | null }[];
beforeEach(() => {
  grants = [];
  refuse = false;
  requests = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const path = url.slice(url.indexOf("/projects/"));
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    requests.push({ method, path, body });
    const answer = (value: unknown, status = 200) =>
      new Response(JSON.stringify(value), { status });
    if (path === KNOWLEDGE) {
      if (method === "PATCH") {
        if (refuse) return answer({ message: "Try later" }, 500);
        grants = body.set.length > 0 ? [ALL_PLAYERS] : [];
      }
      return answer({ secret: true, grants });
    }
    if (path.startsWith("/projects/saltmere/history?")) {
      return answer({ entries: [], total: 0 } as Partial<HistoryListResponse>);
    }
    return answer(path.endsWith("/members") ? { members: [] } : []);
  });
});

function Workspace({ children }: { children: React.ReactNode }) {
  return (
    <MembershipProvider value={OWNER}>
      <ProjectProvider value={{ project, setProject: vi.fn() }}>
        <SectionKnowledge>{children}</SectionKnowledge>
      </ProjectProvider>
    </MembershipProvider>
  );
}

const Frame = ({ grantCount = 0 }: { grantCount?: number }) => (
  <SecretSectionFrame
    projectSlug="saltmere"
    sectionId="feast1"
    section={{ grantCount }}
  >
    The duke did it.
  </SecretSectionFrame>
);

const chips = () => screen.getAllByRole("button", { name: /^Who knows this/ });

async function shareWithAllPlayers() {
  fireEvent.click(chips()[0]!);
  fireEvent.click(await screen.findByRole("checkbox", { name: "All players" }));
}

it("asks for nothing until the panel opens, and states the number of grants", () => {
  render(
    <Workspace>
      <Frame grantCount={2} />
    </Workspace>,
  );
  expect(chips()[0]).toHaveAccessibleName("Who knows this? Secret, shared (2)");
  expect(requests).toEqual([]);
});

it("points to Make ordinary text in place of the choice Everyone", async () => {
  render(
    <Workspace>
      <Frame />
    </Workspace>,
  );
  fireEvent.click(chips()[0]!);
  expect(await screen.findByText(/Make ordinary text/)).toBeInTheDocument();
  expect(screen.queryByRole("radio")).toBeNull();
});

it("saves at once, updates every chip of the section, and leaves the text being edited alone", async () => {
  const onChange = vi.fn();
  function Editor() {
    const [text, setText] = useState(
      "Before.\n\n<!-- loreum:section feast1 -->",
    );
    return (
      <RichTextEditor
        projectSlug="saltmere"
        aria-label="Description"
        value={text}
        sections={[{ id: "feast1", body: "An unsaved word.", grantCount: 0 }]}
        onValueChange={(next, sections) => {
          onChange(next, sections);
          setText(next);
        }}
      />
    );
  }
  render(
    <Workspace>
      <Frame />
      <Editor />
    </Workspace>,
  );
  await waitFor(() => expect(chips()).toHaveLength(2));
  await shareWithAllPlayers();

  await waitFor(() =>
    expect(
      requests.filter((r) => r.method !== "GET").map((r) => r.body),
    ).toEqual([
      {
        set: [{ audience: "ALL_PLAYERS", from: null, note: null }],
        remove: [],
      },
    ]),
  );
  for (const chip of document.querySelectorAll(
    '.secret-section-bar [aria-label^="Who knows this"]',
  )) {
    expect(chip).toHaveAccessibleName("Who knows this? Known by all players");
  }
  expect(screen.getByText("An unsaved word.")).toBeInTheDocument();
  expect(onChange).not.toHaveBeenCalled();
});

it("keeps a change that failed to save after its chip is gone, until it is discarded", async () => {
  refuse = true;
  const { rerender } = render(
    <Workspace>
      <Frame />
    </Workspace>,
  );
  await shareWithAllPlayers();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Couldn't save who knows this: Try later",
  );

  rerender(<Workspace>{null}</Workspace>);
  rerender(
    <Workspace>
      <Frame />
    </Workspace>,
  );
  expect(screen.getByRole("alert")).toHaveTextContent("Try later");
  expect(chips()[0]).toHaveAccessibleName(
    "Who knows this? Known by all players",
  );

  fireEvent.click(screen.getByRole("button", { name: "Discard" }));
  await waitFor(() =>
    expect(chips()[0]).toHaveAccessibleName("Who knows this? Secret"),
  );
  expect(screen.queryByRole("alert")).toBeNull();
});

it("loads the record's history again after the section is shared", async () => {
  render(
    <Workspace>
      <Frame />
      <HistorySection
        projectSlug="saltmere"
        targetModel="Entity"
        targetId="duke"
      />
    </Workspace>,
  );
  const reads = () =>
    requests.filter(({ path }) => path.includes("/history?")).length;
  await waitFor(() => expect(reads()).toBe(1));
  await shareWithAllPlayers();
  await waitFor(() => expect(reads()).toBe(2));
});

it("shows what is stored after an undo", async () => {
  const { api } = await import("@/lib/api");
  grants = [ALL_PLAYERS];
  render(
    <Workspace>
      <Frame grantCount={1} />
    </Workspace>,
  );
  fireEvent.click(chips()[0]!);
  await waitFor(() =>
    expect(
      document.querySelector("[aria-label$='Known by all players']"),
    ).not.toBeNull(),
  );
  grants = [];
  await api("/projects/saltmere/history/entry-1/undo", { method: "POST" });
  await waitFor(() =>
    expect(
      document.querySelector("[aria-label='Who knows this? Secret']"),
    ).not.toBeNull(),
  );
});
