import "fake-indexeddb/auto";
import { Activity } from "react";
import { act, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { openSharedText } from "@/lib/co-editing/shared-text";
import {
  CoEditingServer,
  PageSocket,
  TIDES,
  typeParagraph,
} from "@/lib/testing/co-editing-server";
import { useSharedText, type UsedSharedText } from "./use-shared-text";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

let server: CoEditingServer;

beforeEach(() => {
  server = new CoEditingServer("The tide turns.");
  PageSocket.server = server;
  vi.stubGlobal("WebSocket", PageSocket);
  vi.mocked(api).mockImplementation(server.api as never);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

it("opens a text again that closed between being rendered and being shown", async () => {
  const before = openSharedText(TIDES, "dana");
  const leave = before.view();
  await waitFor(() => expect(before.getState().connection).toBe("open"));
  let used!: UsedSharedText;
  function Text() {
    used = useSharedText(TIDES, "dana");
    return null;
  }
  // Rendered without its effects, as React does before it shows a page.
  const page = (mode: "hidden" | "visible") => (
    <Activity mode={mode}>
      <Text />
    </Activity>
  );
  const { rerender } = render(page("hidden"));
  await waitFor(() => expect(used.text).toBe(before));
  await act(async () => {
    leave();
    await new Promise((resolve) => setTimeout(resolve));
  });

  rerender(page("visible"));

  await waitFor(() => expect(used.state.connection).toBe("open"));
  typeParagraph(used.state.open!.document, "Gulls cry.");
  await waitFor(() =>
    expect(server.text).toBe("The tide turns.\n\nGulls cry."),
  );
});
