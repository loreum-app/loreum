import { beforeEach, expect, it, vi } from "vitest";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { generatorAt } from "@/lib/generators";
import { ApiError } from "@/lib/api";
import {
  choicesFrom,
  generate,
  resultPath,
  toText,
} from "@/lib/generators/result";
import { GeneratorTool } from "./generator-tool";

const { push, api, auth } = vi.hoisted(() => ({
  push: vi.fn(),
  api: vi.fn(),
  auth: { user: null as { id: string } | null, loading: false },
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/lib/auth-context", () => ({ useAuth: () => auth }));
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  api,
}));

const characters = generatorAt("characters")!;
const choices = choicesFrom(characters, "1", {}, () => 0.42);
const lines = generate(characters, choices);
const world = { slug: "salt-coast", name: "Salt Coast", kind: "STORY" };

const show = (initialAdd: string | null = null) =>
  render(
    <GeneratorTool
      slug="characters"
      initial={choices}
      initialAdd={initialAdd}
    />,
  );

beforeEach(() => {
  push.mockReset();
  api.mockReset();
  auth.user = null;
  api.mockImplementation(async (path: string) => {
    if (path === "/projects") return [{ ...world, readOnlySince: null }];
    if (path === "/memberships") return [];
    return { slug: "new-record" };
  });
});

it("replaces one line, updates the address, and can go back", () => {
  show();
  fireEvent.click(screen.getByRole("button", { name: "Replace Role" }));

  expect(screen.queryByText(lines[1]!.text)).not.toBeInTheDocument();
  expect(screen.getByText(lines[2]!.text)).toBeInTheDocument();
  const shared = window.location.pathname + window.location.search;
  expect(shared).not.toBe(resultPath(characters, choices));

  fireEvent.click(
    screen.getByRole("button", { name: "Go back to the previous result" }),
  );
  expect(screen.getByText(lines[1]!.text)).toBeInTheDocument();
});

it("sends a signed-out visitor to sign in with the result to return to", () => {
  show();
  fireEvent.click(screen.getByRole("button", { name: "Add to a world" }));

  expect(push).toHaveBeenCalledWith(
    `/auth/signin?return_to=${encodeURIComponent(
      `${resultPath(characters, choices)}&add=name`,
    )}`,
  );
  expect(api).not.toHaveBeenCalled();
});

it("saves the reviewed record only when Add is pressed", async () => {
  auth.user = { id: "u1" };
  // As it opens after signing in.
  show("name");
  const name = await screen.findByLabelText("Name");
  const posts = () =>
    api.mock.calls.filter(([, init]) => init?.method === "POST");
  expect(posts()).toEqual([]);

  fireEvent.change(name, { target: { value: "Maren Vale" } });
  fireEvent.click(
    within(screen.getByRole("dialog")).getByRole("button", { name: "Add" }),
  );

  expect(await screen.findByRole("link", { name: "Open it" })).toHaveAttribute(
    "href",
    "/projects/salt-coast/entities/characters/new-record",
  );
  await waitFor(() => expect(posts()).toHaveLength(1));
  const [path, init] = posts()[0]!;
  expect(path).toBe("/projects/salt-coast/entities");
  expect(JSON.parse(init.body)).toMatchObject({
    type: "CHARACTER",
    name: "Maren Vale",
    summary: lines[1]!.text,
  });
});

it("reads out only the line that was replaced, and that a copy was made", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  show();
  expect(screen.getByRole("status")).toBeEmptyDOMElement();

  fireEvent.click(screen.getByRole("button", { name: "Replace Role" }));
  expect(screen.getByRole("status")).toHaveTextContent(/^Role: .+\.$/);

  fireEvent.click(
    screen.getByRole("button", { name: "Go back to the previous result" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Copy text" }));
  await waitFor(() =>
    expect(screen.getByRole("status")).toHaveTextContent("Copied"),
  );
  expect(writeText).toHaveBeenCalledWith(toText(characters, lines));
  vi.unstubAllGlobals();
});

/** Opens the review of a result, and gives its Add button. */
async function openDialog(slug: string) {
  auth.user = { id: "u1" };
  const generator = generatorAt(slug)!;
  const shown = choicesFrom(generator, "1", {}, () => 0.42);
  render(
    <GeneratorTool
      slug={slug}
      initial={shown}
      initialAdd={generator.parts[0]!.key}
    />,
  );
  // The dialog that loads the worlds is another one.
  await screen.findByLabelText("Name");
  return within(screen.getByRole("dialog")).getByRole("button", {
    name: "Add",
  });
}

it("finds a record whose answer was lost instead of adding it twice", async () => {
  const saved: Record<string, unknown>[] = [];
  api.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path === "/projects") return [{ ...world, readOnlySince: null }];
    if (path === "/memberships") return [];
    if (init?.method === "POST") {
      saved.push({
        ...JSON.parse(init.body as string),
        slug: `saved-${saved.length + 1}`,
      });
      throw new TypeError("Failed to fetch");
    }
    if (path.includes("?q=")) return saved;
    return saved.find(({ slug }) => path.endsWith(`/${String(slug)}`));
  });
  const add = await openDialog("characters");

  fireEvent.click(add);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "It won't be added twice.",
  );
  expect(screen.getByLabelText("Name")).toBeDisabled();
  fireEvent.click(add);

  expect(await screen.findByRole("link", { name: "Open it" })).toHaveAttribute(
    "href",
    "/projects/salt-coast/entities/characters/saved-1",
  );
  expect(saved).toHaveLength(1);
});

it("sends a lost request again when the world doesn't hold its record", async () => {
  let posts = 0;
  api.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path === "/projects") return [{ ...world, readOnlySince: null }];
    if (path === "/memberships") return [];
    if (init?.method !== "POST") return [];
    posts += 1;
    if (posts === 1) throw new TypeError("Failed to fetch");
    return { slug: "second-try" };
  });
  const add = await openDialog("characters");

  fireEvent.click(add);
  await screen.findByRole("alert");
  fireEvent.click(add);

  await screen.findByRole("link", { name: "Open it" });
  expect(posts).toBe(2);
});

it("lets the form be changed after the API refuses it", async () => {
  api.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path === "/projects") return [{ ...world, readOnlySince: null }];
    if (init?.method === "POST") throw new ApiError(400, {}, "Too long");
    return [];
  });
  fireEvent.click(await openDialog("characters"));

  expect(await screen.findByRole("alert")).toHaveTextContent("Too long");
  expect(screen.getByLabelText("Name")).toBeEnabled();
});

it("waits for the world's answer about quests before a quest can be added", async () => {
  let answer: (quests: unknown[]) => void = () => {};
  api.mockImplementation(async (path: string) => {
    if (path === "/projects") {
      return [{ ...world, kind: "VIDEO_GAME", readOnlySince: null }];
    }
    if (path.endsWith("/quests")) {
      return new Promise((resolve) => (answer = resolve));
    }
    return [];
  });
  const add = await openDialog("quests");
  const saveAs = screen.getByRole("combobox", { name: "Save as" });
  expect(saveAs).toHaveTextContent("Quest");
  expect(add).toBeDisabled();

  answer([]);

  await waitFor(() => expect(add).toBeEnabled());
  expect(saveAs).toHaveTextContent("Quest");
});
