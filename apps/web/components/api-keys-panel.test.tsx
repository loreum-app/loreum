import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { ApiKeysPanel } from "./api-keys-panel";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const mockedApi = vi.mocked(api);
const rawKey = "lrm_0123456789abcdef";

describe("ApiKeysPanel", () => {
  beforeEach(() => {
    mockedApi.mockReset();
    mockedApi.mockImplementation(async (_path, init) =>
      init?.method === "POST"
        ? {
            id: "key-1",
            name: "Seeding script",
            permissions: "READ_WRITE",
            expiresAt: null,
            createdAt: "2026-12-02T19:00:00.000Z",
            key: rawKey,
          }
        : [],
    );
  });

  it("hides a new key once you confirm you've copied it, and keeps it in the list", async () => {
    render(<ApiKeysPanel projectSlug="star-wars" />);
    await screen.findByText(/No API keys/);

    fireEvent.click(screen.getByRole("button", { name: "Create key" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Name"), {
      target: { value: "Seeding script" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create key" }));

    expect(await screen.findByText(rawKey)).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "I've copied the key" }),
    );

    expect(screen.queryByText(rawKey)).not.toBeInTheDocument();
    expect(screen.queryByText(/won't be shown again/)).not.toBeInTheDocument();
    expect(screen.getByText("Seeding script")).toBeInTheDocument();
  });
});
