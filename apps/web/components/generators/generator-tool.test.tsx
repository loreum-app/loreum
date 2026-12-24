import { beforeEach, expect, it, vi } from "vitest";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { generatorAt } from "@/lib/generators";
import { choicesFrom, generate, resultPath } from "@/lib/generators/result";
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
const choices = choicesFrom(characters, {}, () => 0.42);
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
