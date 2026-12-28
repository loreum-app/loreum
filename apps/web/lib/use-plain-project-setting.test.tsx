import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Project } from "@loreum/types";
import { api } from "@/lib/api";
import { ProjectProvider } from "@/lib/project-context";
import { usePlainProjectSetting } from "./use-plain-project-setting";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const ASHEN: Project = {
  id: "project-2",
  name: "Ashen",
  slug: "ashen",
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

beforeEach(() => {
  vi.mocked(api).mockReset();
});

describe("usePlainProjectSetting", () => {
  it("sends one save at a time and refuses a second while the first is in flight", async () => {
    let respond: (project: Project) => void = () => {};
    vi.mocked(api).mockReturnValue(
      new Promise<Project>((resolve) => {
        respond = resolve;
      }),
    );
    const { result } = renderHook(() => usePlainProjectSetting("theme"), {
      wrapper: ({ children }) => (
        <ProjectProvider value={{ project: ASHEN, setProject: vi.fn() }}>
          {children}
        </ProjectProvider>
      ),
    });

    let first: Promise<boolean> = Promise.resolve(false);
    let second = true;
    await act(async () => {
      first = result.current.save("fantasy");
      second = await result.current.save("console");
    });
    await act(async () => {
      respond({ ...ASHEN, theme: "fantasy" });
    });

    expect(second).toBe(false);
    expect(await first).toBe(true);
    expect(vi.mocked(api).mock.calls).toEqual([
      [
        "/projects/ashen",
        { method: "PATCH", body: JSON.stringify({ theme: "fantasy" }) },
      ],
    ]);
  });
});
