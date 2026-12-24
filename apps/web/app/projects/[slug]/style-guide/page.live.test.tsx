import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Project } from "@loreum/types";
import { api, ApiError } from "@/lib/api";
import { ProjectProvider } from "@/lib/project-context";
import { joinedRooms, tellChanged } from "@/lib/testing/live-connection";
import StyleGuidePage from "./page";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ user: { id: "dana" } }),
}));

vi.mock(
  "@/lib/live/live-connection",
  () => import("@/lib/testing/live-connection"),
);

const project = {
  id: "project-1",
  slug: "reach",
  readOnlySince: null,
  liveUpdates: true,
} as Project;

/** The guide as the server has it. A test changes it as a co-author would. */
let stored: Record<string, string | null>;

beforeEach(() => {
  window.localStorage.clear();
  stored = { voice: "Wry.", tone: null };
  vi.mocked(api).mockReset();
  vi.mocked(api).mockImplementation((async (
    path: string,
    init?: RequestInit,
  ) => {
    if (path.includes("/history?")) return { entries: [], total: 0 };
    if (init?.method === "PUT") {
      const { expected, ...change } = JSON.parse(
        String(init.body),
      ) as typeof stored & { expected: typeof stored };
      if (
        Object.entries(expected).some(
          ([key, value]) => (stored[key] ?? null) !== value,
        )
      )
        throw new ApiError(409, { error: "changed_meanwhile" }, "Changed");
      stored = { ...stored, ...change };
    }
    return { ...stored };
  }) as typeof api);
});

async function renderPage() {
  await act(async () => {
    render(
      <ProjectProvider value={{ project, setProject: () => {} }}>
        <StyleGuidePage />
      </ProjectProvider>,
    );
  });
  await waitFor(() => expect(joinedRooms()).toHaveLength(1));
}

const field = (name: string) => screen.getByRole("textbox", { name });

const save = () =>
  act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  });

describe("the style guide while a co-author changes it", () => {
  it("shows their change while nothing is typed", async () => {
    await renderPage();

    stored.tone = "Warm.";
    await act(async () => tellChanged());

    expect(field("Tone")).toHaveValue("Warm.");
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
  });

  it("keeps typed words, and saves them beside the co-author's", async () => {
    await renderPage();
    fireEvent.change(field("Voice"), { target: { value: "Plain." } });

    stored.tone = "Warm.";
    await act(async () => tellChanged());
    expect(field("Voice")).toHaveValue("Plain.");
    await save();

    expect(stored).toEqual({ voice: "Plain.", tone: "Warm." });
    expect(field("Tone")).toHaveValue("Warm.");
  });

  it("asks which text to keep when both changed the same field", async () => {
    await renderPage();
    fireEvent.change(field("Voice"), { target: { value: "Plain." } });
    stored.voice = "Dry.";

    await save();

    const conflict = screen.getByRole("group", { name: "Voice" });
    expect(conflict).toHaveTextContent("Plain.");
    expect(conflict).toHaveTextContent("Dry.");
    expect(stored.voice).toBe("Dry.");
  });
});
