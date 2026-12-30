import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IMPORT_LIMITS } from "@loreum/types";
import { ApiError, api } from "@/lib/api";
import ImportPage from "./page";

const push = vi.fn();
const replace = vi.fn();
const router = { push, replace };
let search = "";
let user: { id: string } | null = { id: "u1" };

vi.mock("next/navigation", () => ({
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(search),
}));
vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ user, loading: false }),
}));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));
const mockedApi = vi.mocked(api);

let answers: Record<string, unknown>;

beforeEach(() => {
  vi.clearAllMocks();
  search = "";
  user = { id: "u1" };
  answers = {
    "/me/imports": [],
    "/projects": [
      {
        slug: "saltmere",
        name: "Saltmere",
        kind: "STORY",
        readOnlySince: null,
      },
      { slug: "full", name: "Read only", readOnlySince: "2026-12-01" },
    ],
    "/memberships": [
      {
        slug: "ember",
        name: "Ember",
        kind: "STORY",
        role: "AUTHOR",
        status: "ACTIVE",
      },
      { slug: "played", name: "Played", role: "PLAYER", status: "ACTIVE" },
    ],
  };
  mockedApi.mockImplementation(async (path, options) => {
    if (options?.method === "POST") return { id: "i1" } as never;
    const answer = answers[path];
    if (answer instanceof Error) throw answer;
    return answer as never;
  });
});

const choose = (...files: File[]) =>
  fireEvent.change(screen.getByLabelText("Files"), { target: { files } });

it("uploads the files for a new world and opens the import", async () => {
  render(<ImportPage />);
  await screen.findByLabelText("Files");
  const file = new File(["Name\nMara"], "people.csv");
  choose(file);
  const upload = screen.getByRole("button", { name: "Upload and check" });
  expect(upload).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Name of the new world"), {
    target: { value: " Harbor " },
  });
  fireEvent.click(upload);

  await waitFor(() => expect(push).toHaveBeenCalledWith("/import/i1"));
  const [, options] = mockedApi.mock.calls.find(
    ([, given]) => given?.method === "POST",
  )!;
  const form = options!.body as FormData;
  expect(Object.fromEntries(form.entries())).toEqual({
    worldName: "Harbor",
    files: file,
  });
});

it("chooses the world that the link names, and offers only worlds the person can write in", async () => {
  search = "world=saltmere";
  render(<ImportPage />);
  const picker = await screen.findByLabelText("Import into");
  expect(picker).toHaveTextContent("Saltmere");
  fireEvent.click(picker);
  await screen.findByRole("button", { name: /A new world/ });
  expect(screen.getByRole("button", { name: /Ember/ })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Read only/ })).toBeNull();
  expect(screen.queryByRole("button", { name: /Played/ })).toBeNull();
});

it("says that files are too large before they are sent", async () => {
  search = "world=saltmere";
  render(<ImportPage />);
  await screen.findByLabelText("Files");
  const big = new File(["x"], "vault.zip");
  Object.defineProperty(big, "size", { value: IMPORT_LIMITS.bytes + 1 });
  choose(big);
  expect(screen.getByRole("alert")).toHaveTextContent(
    "split the files into smaller imports",
  );
  expect(
    screen.getByRole("button", { name: "Upload and check" }),
  ).toBeDisabled();
});

it("shows why an upload was refused and keeps the form", async () => {
  search = "world=saltmere";
  render(<ImportPage />);
  await screen.findByLabelText("Files");
  mockedApi.mockRejectedValueOnce(
    new ApiError(409, {}, "Finish one of your imports first."),
  );
  choose(new File(["x"], "a.csv"));
  fireEvent.click(screen.getByRole("button", { name: "Upload and check" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Finish one of your imports first.",
  );
  expect(
    screen.getByRole("button", { name: "Upload and check" }),
  ).toBeEnabled();
});

it("lists an import whose parts were all undone as undone", async () => {
  const one = (id: string, undo: "possible" | "done") => ({
    id,
    state: "DONE",
    files: [{ name: `${id}.csv`, byteSize: 1 }],
    world: { slug: "saltmere", name: "Saltmere" },
    result: { parts: [{ historyEntryId: id, records: 1, undo }] },
    createdAt: new Date().toISOString(),
  });
  answers["/me/imports"] = [one("kept", "possible"), one("gone", "done")];
  render(<ImportPage />);
  await screen.findByText("Your imports");
  expect(screen.getByText(/^Imported · Saltmere/)).toBeInTheDocument();
  expect(screen.getByText(/^Undone · Saltmere/)).toBeInTheDocument();
});

describe("without access", () => {
  it("says that importing is off", async () => {
    answers["/me/imports"] = new ApiError(404, {}, "Not found");
    render(<ImportPage />);
    expect(await screen.findByText(/isn.t turned on here/)).toBeInTheDocument();
  });

  it("sends a signed-out visitor to sign up and back", async () => {
    user = null;
    search = "world=saltmere";
    render(<ImportPage />);
    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith(
        `/auth/signup?return_to=${encodeURIComponent("/import?world=saltmere")}`,
      ),
    );
  });
});
