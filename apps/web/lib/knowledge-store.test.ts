import { beforeEach, expect, it, vi } from "vitest";
import type { KnowledgeChange, KnowledgeGrant } from "@loreum/types";
import { api, ApiError } from "@/lib/api";
import { removeGrant, setGrant, type GrantsChange } from "@/lib/knowledge";
import { createKnowledgeStore, type KnowledgeStore } from "./knowledge-store";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const knownBy = (name: string): KnowledgeGrant => ({
  id: `grant-${name}`,
  audience: "CHARACTER",
  character: { id: name, name, slug: name },
  member: null,
  from: null,
  active: true,
  note: null,
});
const recipient = (name: string) => ({
  audience: "CHARACTER",
  character: { id: name },
});
const input = (name: string) => ({
  ...recipient(name),
  from: null,
  note: null,
});

/** Who knows the quest on the server, and the changes it received. */
let server: string[];
let sent: KnowledgeChange[];
function apply(change: KnowledgeChange) {
  sent.push(change);
  const gone = (change.remove ?? []).map((r) => r.character!.id);
  const known = (change.set ?? []).map((g) => g.character!.id);
  server = [
    ...server.filter((name) => !gone.includes(name) && !known.includes(name)),
    ...known,
  ];
}

beforeEach(() => {
  server = [];
  sent = [];
  vi.mocked(api).mockReset();
  vi.mocked(api).mockImplementation(async (path, init) => {
    expect(path).toBe("/projects/saltmere/knowledge/quest/quest-1");
    if (init?.method === "PATCH") apply(JSON.parse(String(init.body)));
    return { secret: true, grants: server.map(knownBy) };
  });
});

const savedOf = (store: KnowledgeStore) => {
  const { saved } = store.getState();
  return saved.state === "loaded" ? saved.grants : [];
};
const edit = (
  store: KnowledgeStore,
  change: (
    saved: KnowledgeGrant[],
    unsaved: GrantsChange | null,
  ) => GrantsChange | null,
) => store.change(change(savedOf(store), store.getState().unsaved));
const add = (store: KnowledgeStore, name: string) =>
  edit(store, (saved, unsaved) => setGrant(saved, unsaved, knownBy(name)));
const remove = (store: KnowledgeStore, name: string) =>
  edit(store, (saved, unsaved) => removeGrant(saved, unsaved, knownBy(name)));
const settled = (store: KnowledgeStore) =>
  vi.waitFor(() => expect(store.getState().unsaved).toBeNull());

async function open() {
  const store = createKnowledgeStore("saltmere", "quest", "quest-1");
  await store.load();
  return store;
}

it("sends only the changed grant and then states what is stored", async () => {
  server = ["mira"];
  const store = await open();
  // Another author reveals it to Tom meanwhile.
  server = ["mira", "tom"];
  add(store, "kael");
  await settled(store);

  expect(sent).toEqual([{ set: [input("kael")], remove: [] }]);
  expect(savedOf(store).map((g) => g.character?.id)).toEqual([
    "mira",
    "tom",
    "kael",
  ]);
});

it("takes back a choice that was undone while it was being saved", async () => {
  const store = await open();
  add(store, "kael");
  remove(store, "kael");
  await settled(store);

  expect(server).toEqual([]);
  expect(sent).toEqual([
    { set: [input("kael")], remove: [] },
    { set: [], remove: [recipient("kael")] },
  ]);
});

it("saves a choice made during a save after it", async () => {
  const store = await open();
  add(store, "kael");
  add(store, "orrin");
  remove(store, "kael");
  await settled(store);
  expect(server).toEqual(["orrin"]);
});

it("keeps the choice when the save fails, and saves it on Try again", async () => {
  const store = await open();
  vi.mocked(api).mockRejectedValueOnce(new ApiError(500, null, "Try later"));
  add(store, "kael");
  await vi.waitFor(() =>
    expect(store.getState().error).toBe(
      "Couldn't save who knows this: Try later",
    ),
  );
  expect(store.getState().unsaved?.set).toEqual([knownBy("kael")]);

  store.retry();
  await settled(store);
  expect(store.getState().error).toBeNull();
  expect(server).toEqual(["kael"]);
});

it("states what is stored after Discard, when the answer to a save was lost", async () => {
  const store = await open();
  vi.mocked(api).mockImplementationOnce(async (_path, init) => {
    apply(JSON.parse(String(init?.body)));
    throw new TypeError("Failed to fetch");
  });
  add(store, "kael");
  await vi.waitFor(() => expect(store.getState().error).not.toBeNull());

  store.discard();
  await vi.waitFor(() =>
    expect(savedOf(store).map((g) => g.character?.id)).toEqual(["kael"]),
  );
  expect(store.getState()).toMatchObject({ unsaved: null, error: null });
});
