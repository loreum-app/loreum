import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { WorldProvider } from "@/components/quests/test-world";
import { api } from "@/lib/api";
import StyleGuidePage from "./page";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

it("tells a player that only authors read the style guide, and asks the server for nothing", () => {
  render(
    <WorldProvider role="PLAYER">
      <StyleGuidePage />
    </WorldProvider>,
  );

  expect(
    screen.getByText("Only authors can read the style guide."),
  ).toBeVisible();
  expect(api).not.toHaveBeenCalled();
});
