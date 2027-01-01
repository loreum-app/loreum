import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { RefusedName } from "@loreum/types";
import { api } from "@/lib/api";
import { refusedKey } from "./places";
import { RefusedNames } from "./refused-names";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));
vi.mock("@/lib/project-context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/project-context")>()),
  useWorldReadOnly: () => false,
}));

it("searches for an open name's refused places again only when asked, however many are refused elsewhere", async () => {
  vi.mocked(api).mockResolvedValue({
    places: [],
    total: 0,
    records: 0,
    linkable: 0,
    linkableFirsts: 0,
    dismissed: 0,
    byRecord: [],
  });
  const kael = {
    target: { model: "Entity", id: "kael", name: "Kael", kind: "CHARACTER" },
    name: "Kael",
    never: false,
    places: 1,
  } as RefusedName;
  const list = (revision: number) => (
    <RefusedNames
      projectSlug="reach"
      refused={[{ ...kael, places: 1 + revision }]}
      revisions={{ [refusedKey(kael)]: revision }}
      onRefusal={() => {}}
    />
  );
  const { rerender } = render(list(0));
  fireEvent.click(screen.getByRole("button", { name: /^Kael/ }));
  await waitFor(() => expect(api).toHaveBeenCalledTimes(1));

  for (let revision = 1; revision <= 30; revision++) rerender(list(revision));

  expect(screen.getByRole("button", { name: /^Kael/ })).toHaveTextContent(
    "31 places refused",
  );
  expect(api).toHaveBeenCalledTimes(1);

  fireEvent.click(screen.getByRole("button", { name: "Show them" }));
  await waitFor(() => expect(api).toHaveBeenCalledTimes(2));
});
