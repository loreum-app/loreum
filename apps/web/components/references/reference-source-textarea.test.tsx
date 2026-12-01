import { useState } from "react";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { ReferenceSourceTextarea } from "./reference-source-textarea";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const mockedApi = vi.mocked(api);

function Harness({ initial = "" }: { initial?: string }) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <ReferenceSourceTextarea
        projectSlug="reach"
        aria-label="Description"
        value={value}
        onValueChange={setValue}
      />
      <output data-testid="value">{value}</output>
    </>
  );
}

function type(text: string) {
  const box = screen.getByLabelText("Description") as HTMLTextAreaElement;
  fireEvent.change(box, {
    target: { value: text, selectionStart: text.length },
  });
  box.setSelectionRange(text.length, text.length);
  fireEvent.select(box);
  return box;
}

describe("ReferenceSourceTextarea", () => {
  beforeEach(() => {
    mockedApi.mockReset();
  });

  it("suggests records after [[ and inserts the chosen one with the keyboard", async () => {
    mockedApi.mockResolvedValue({
      results: [
        { kind: "entity", id: "1", name: "Kael", detail: "CHARACTER" },
        { kind: "lore", id: "2", name: "Kaelic Rite", detail: null },
      ],
    });
    render(<Harness />);
    const box = type("Trained by [[Ka");

    expect(
      await screen.findByRole("option", { name: "Kael, Character" }),
    ).toBeInTheDocument();
    expect(mockedApi).toHaveBeenCalledWith(
      "/projects/reach/search?q=Ka&types=entity%2Clore%2Ctimeline&limit=20",
    );

    fireEvent.keyDown(box, { key: "ArrowDown" });
    fireEvent.keyDown(box, { key: "ArrowUp" });
    await act(async () => {
      fireEvent.keyDown(box, { key: "Enter" });
    });

    expect(screen.getByTestId("value").textContent).toBe("Trained by [[Kael]]");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("adds a type prefix when the chosen name is shared", async () => {
    mockedApi.mockResolvedValue({
      results: [
        { kind: "entity", id: "1", name: "Rook", detail: "CHARACTER" },
        { kind: "entity", id: "2", name: "Rook", detail: "LOCATION" },
      ],
    });
    render(<Harness />);
    const box = type("Meet at [[Ro");
    await screen.findAllByRole("option");

    fireEvent.keyDown(box, { key: "ArrowDown" });
    await act(async () => {
      fireEvent.keyDown(box, { key: "Enter" });
    });

    expect(screen.getByTestId("value").textContent).toBe(
      "Meet at [[Location:Rook]]",
    );
  });

  it("closes on Escape and leaves the text alone", async () => {
    mockedApi.mockResolvedValue({
      results: [{ kind: "entity", id: "1", name: "Kael", detail: "CHARACTER" }],
    });
    render(<Harness />);
    const box = type("[[Ka");
    await screen.findByRole("option");

    fireEvent.keyDown(box, { key: "Escape" });

    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    expect(screen.getByTestId("value").textContent).toBe("[[Ka");
  });

  it("does not suggest after an escaped or closed reference", async () => {
    render(<Harness />);
    type("Literal \\[[Ka");
    type("Done [[Kael]] and more");

    await new Promise((r) => setTimeout(r, 200));
    expect(mockedApi).not.toHaveBeenCalled();
  });
});
