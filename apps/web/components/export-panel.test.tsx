import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FullExportAllowance, Project } from "@loreum/types";
import { api, ApiError, downloadFile } from "@/lib/api";
import { ProjectProvider } from "@/lib/project-context";
import { ExportPanel } from "./export-panel";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
  downloadFile: vi.fn(),
}));

const ALLOWED: FullExportAllowance = {
  state: "allowed",
  reason: null,
  nextAllowedAt: null,
  startsUsed: 0,
  startsRemaining: 3,
};
const USED: FullExportAllowance = {
  state: "refused",
  reason: "full_export_used",
  nextAllowedAt: "2026-05-02T09:30:00.000Z",
  startsUsed: 1,
  startsRemaining: 2,
};

async function renderPanel(allowance: FullExportAllowance = ALLOWED) {
  vi.mocked(api).mockResolvedValue(allowance);
  await act(async () => {
    render(
      <ProjectProvider
        value={{
          project: { id: "project-1", slug: "reach" } as Project,
          setProject: vi.fn(),
        }}
      >
        <ExportPanel />
      </ProjectProvider>,
    );
  });
}

const click = (name: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });

beforeEach(() => {
  vi.mocked(api).mockReset();
  vi.mocked(downloadFile).mockReset();
  vi.mocked(downloadFile).mockResolvedValue(new Headers());
});

describe("the export section", () => {
  it("downloads each format under the world's address", async () => {
    await renderPanel();

    await click("Download JSON");
    await click("Download Markdown");
    await click("Download game data");

    expect(vi.mocked(downloadFile).mock.calls).toEqual([
      ["/projects/reach/export", "reach-export.json"],
      ["/projects/reach/export/markdown", "reach-markdown.zip"],
      [
        "/projects/reach/export/game-data?secrets=include",
        "reach-game-data.zip",
      ],
    ]);
  });

  it("leaves secrets out of game data once the box is cleared", async () => {
    await renderPanel();

    fireEvent.click(
      screen.getByRole("checkbox", { name: "Include secrets and notes" }),
    );
    await click("Download game data");

    expect(vi.mocked(downloadFile).mock.calls).toEqual([
      ["/projects/reach/export/game-data?secrets=omit", "reach-game-data.zip"],
    ]);
  });

  it("says when the whole world can be downloaded again, and keeps the other downloads", async () => {
    await renderPanel(USED);

    expect(
      screen.getByRole("button", { name: "Download JSON" }),
    ).toBeDisabled();
    expect(screen.getByText(/^Available again .*2026/)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Download Markdown" }),
    ).toBeEnabled();
  });

  it("shows why the API refused a download", async () => {
    await renderPanel();
    vi.mocked(downloadFile).mockRejectedValue(
      new ApiError(429, {}, "One of your exports is still running."),
    );

    await click("Download Markdown");

    expect(screen.getByRole("alert")).toHaveTextContent(
      "One of your exports is still running.",
    );
  });

  it("says a download that was cut off can be tried again", async () => {
    await renderPanel();
    vi.mocked(downloadFile).mockRejectedValue(new TypeError("network error"));

    await click("Download game data");

    expect(screen.getByRole("alert")).toHaveTextContent(
      "The download stopped before it finished. Try again.",
    );
    expect(
      screen.getByRole("button", { name: "Download game data" }),
    ).toBeEnabled();
  });
});
