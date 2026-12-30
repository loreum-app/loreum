import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { WorldProvider } from "@/components/quests/test-world";
import { api } from "@/lib/api";
import FieldsDesignerPage from "./page";

vi.mock("next/navigation", () => ({
  useParams: () => ({ slug: "reach", typeSlug: "characters" }),
}));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

it("tells a player that only authors design fields, and asks the server for nothing", () => {
  render(
    <WorldProvider role="PLAYER">
      <FieldsDesignerPage />
    </WorldProvider>,
  );

  expect(
    screen.getByText("Only authors can design fields and sheets."),
  ).toBeVisible();
  expect(api).not.toHaveBeenCalled();
});
