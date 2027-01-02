import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CollabPerson } from "@loreum/types";
import { api } from "@/lib/api";
import {
  apiError,
  CoEditingServer,
  PageSocket,
} from "@/lib/testing/co-editing-server";
import { SOCKET_TIMES } from "../co-editing/socket";
import { LiveConnection, type LiveRooms } from "./live-connection";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const TIDES_PAGE: LiveRooms = {
  projectSlug: "saltmere",
  page: {},
  record: { model: "LoreArticle", id: "article-1" },
};

const RAVI: CollabPerson = {
  connectionId: "1",
  userId: "ravi",
  name: "Ravi",
  avatarUrl: null,
  mode: "edit",
  editing: true,
};

let server: CoEditingServer;
let connection: LiveConnection;
const usualTimes = { ...SOCKET_TIMES };
const changed = vi.fn<() => void>();
const people = vi.fn<(people: CollabPerson[]) => void>();
const accessChanged = vi.fn<() => void>();

function open(rooms = TIDES_PAGE) {
  connection = new LiveConnection(rooms, { changed, people, accessChanged });
}

/** Until the page hears the server. */
const joined = () =>
  vi.waitFor(() => {
    changed.mockClear();
    server.tellPages();
    return new Promise<void>((resolve, reject) =>
      setTimeout(() =>
        changed.mock.calls.length > 0 ? resolve() : reject(new Error()),
      ),
    );
  });

beforeEach(() => {
  changed.mockReset();
  people.mockReset();
  accessChanged.mockReset();
  server = new CoEditingServer();
  PageSocket.server = server;
  vi.stubGlobal("WebSocket", PageSocket);
  vi.mocked(api).mockImplementation(server.api as never);
  Object.assign(SOCKET_TIMES, {
    firstRetryMs: 5,
    longestRetryMs: 20,
    limitedMs: 20,
  });
});

afterEach(async () => {
  connection.close();
  await new Promise((resolve) => setTimeout(resolve));
  Object.assign(SOCKET_TIMES, usualTimes);
  vi.unstubAllGlobals();
});

describe("LiveConnection", () => {
  it("tells the page when the server says that something changed", async () => {
    open();
    await joined();
  });

  it("shows who has the record open, and nobody once the connection is lost", async () => {
    open();
    await joined();

    server.showPeopleOnRecord([RAVI]);
    await vi.waitFor(() => expect(people).toHaveBeenLastCalledWith([RAVI]));
    server.goOffline();

    await vi.waitFor(() => expect(people).toHaveBeenLastCalledWith([]));
  });

  it("hears the server again after it restarts", async () => {
    open();
    await joined();

    server.closeAll(1012);

    await joined();
    expect(server.ticketRequests).toBe(4);
  });

  it("asks again at once when its access changed, and waits when that repeats", async () => {
    SOCKET_TIMES.firstRetryMs = SOCKET_TIMES.longestRetryMs = 60_000;
    open();
    await joined();

    server.closeAll(4403);
    await joined();
    expect(server.ticketRequests).toBe(4);
    expect(accessChanged).toHaveBeenCalled();

    server.closeAll(4403);
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(server.ticketRequests).toBe(4);
  });

  it("says that a form is open, again after the connection is back", async () => {
    open();
    connection.setEditing(true);
    await vi.waitFor(() => expect(server.editing).toEqual([true]));

    server.closeAll(1012);
    await vi.waitFor(() => expect(server.editing).toEqual([true, true]));

    connection.setEditing(false);
    await vi.waitFor(() => expect(server.editing).toEqual([true, true, false]));
  });

  it("stops asking for a page the server refuses, and lets the page find out why", async () => {
    server.ticketError = apiError(404);
    open();

    await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
    window.dispatchEvent(new Event("online"));
    await new Promise((resolve) => setTimeout(resolve, 60));

    expect(server.ticketRequests).toBe(2);
  });

  it("asks for nothing more once it is closed", async () => {
    open();
    await joined();

    connection.close();
    changed.mockClear();
    server.tellPages();
    window.dispatchEvent(new Event("online"));
    await new Promise((resolve) => setTimeout(resolve, 60));

    expect(changed).not.toHaveBeenCalled();
    expect(server.ticketRequests).toBe(2);
  });
});
