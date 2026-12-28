import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WorldProvider } from "@/components/quests/test-world";
import { api } from "@/lib/api";
import UnlinkedNamesPage from "./page";

vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useParams: () => ({ slug: "reach" }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

beforeEach(() => {
  vi.mocked(api).mockReset().mockResolvedValue({
    named: [],
    shared: [],
    total: 0,
  });
});

const show = (props: Partial<Parameters<typeof WorldProvider>[0]> = {}) =>
  render(
    <WorldProvider {...props}>
      <UnlinkedNamesPage />
    </WorldProvider>,
  );

describe("the Unlinked names page", () => {
  it("searches the world's texts for an author", async () => {
    show();
    expect(
      await screen.findByText(
        "Every name in your texts that matches a record is linked.",
      ),
    ).toBeVisible();
  });

  it("tells a player who can use it, and asks the server for nothing", () => {
    show({ role: "PLAYER" });
    expect(
      screen.getByText("Only authors can look for unlinked names."),
    ).toBeVisible();
    expect(api).not.toHaveBeenCalled();
  });
});
