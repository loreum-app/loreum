import { afterEach, describe, expect, it, vi } from "vitest";
import {
  API_URL,
  ApiError,
  api,
  downloadFile,
  mcpUrlForProject,
  onWorldWrite,
  send,
} from "./api";

function mockFetch(status: number, body: string, contentType = "text/plain") {
  return vi.fn(
    async () =>
      new Response(status === 204 ? null : body, {
        status,
        headers: { "content-type": contentType },
      }),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("api", () => {
  it("returns the parsed body of a successful response", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetch(
        200,
        JSON.stringify({ name: "Ember Coast" }),
        "application/json",
      ),
    );

    await expect(api<{ name: string }>("/projects")).resolves.toEqual({
      name: "Ember Coast",
    });
  });

  it("resolves without a body for 204 responses", async () => {
    vi.stubGlobal("fetch", mockFetch(204, ""));

    await expect(
      api("/projects/x", { method: "DELETE" }),
    ).resolves.toBeUndefined();
  });

  it("says how long the server asks to wait before another try", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response("{}", { status: 429, headers: { "Retry-After": "12" } }),
      ),
    );
    await expect(api("/projects")).rejects.toMatchObject({
      status: 429,
      retryAfterSeconds: 12,
    });

    vi.stubGlobal("fetch", mockFetch(429, "{}"));
    await expect(api("/projects")).rejects.toMatchObject({
      retryAfterSeconds: null,
    });
  });

  it("raises the server's message so callers can show it verbatim", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetch(
        409,
        JSON.stringify({
          message: 'Another entity of this type is already called "Guard".',
        }),
        "application/json",
      ),
    );

    await expect(
      api("/projects/x/entities", { method: "POST" }),
    ).rejects.toThrow('Another entity of this type is already called "Guard".');
  });

  it("exposes the status on the raised error", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetch(403, JSON.stringify({ message: "Nope" }), "application/json"),
    );

    const error = await api("/projects").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(403);
  });

  it("joins validation messages returned as a list", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetch(
        400,
        JSON.stringify({
          message: ["name must not be empty", "type is invalid"],
        }),
        "application/json",
      ),
    );

    await expect(api("/projects", { method: "POST" })).rejects.toThrow(
      "name must not be empty; type is invalid",
    );
  });

  it("falls back to the status when the body is not JSON", async () => {
    vi.stubGlobal("fetch", mockFetch(500, ""));

    await expect(api("/projects")).rejects.toThrow("API error 500");
  });
});

describe("api while viewing a world as a player", () => {
  afterEach(() => {
    sessionStorage.clear();
  });

  async function headersSentFor(path: string): Promise<Headers> {
    const fetchMock = mockFetch(200, "{}", "application/json");
    vi.stubGlobal("fetch", fetchMock);
    await api(path);
    const init = (fetchMock.mock.calls[0] as unknown[])[1] as RequestInit;
    return new Headers(init.headers);
  }

  it("names the previewed player on requests about that world", async () => {
    sessionStorage.setItem("loreum:view-as:saltmere", "member-mira");

    const sent = await headersSentFor("/projects/saltmere/entities");

    expect(sent.get("Loreum-View-As")).toBe("member-mira");
  });

  it("names the previewed player when loading the world itself", async () => {
    sessionStorage.setItem("loreum:view-as:saltmere", "member-mira");

    const sent = await headersSentFor("/projects/saltmere");

    expect(sent.get("Loreum-View-As")).toBe("member-mira");
  });

  it("names the event the player is previewed at beside the player", async () => {
    sessionStorage.setItem("loreum:view-as:saltmere", "member-mira");
    sessionStorage.setItem("loreum:view-as-at:saltmere", "event-feast");

    const sent = await headersSentFor("/projects/saltmere/entities");

    expect(sent.get("Loreum-View-As")).toBe("member-mira");
    expect(sent.get("x-loreum-view-as-at")).toBe("event-feast");
  });

  it("sends no event without a previewed player or for another world", async () => {
    sessionStorage.setItem("loreum:view-as-at:saltmere", "event-feast");
    const asAuthor = await headersSentFor("/projects/saltmere/entities");
    sessionStorage.setItem("loreum:view-as:saltmere", "member-mira");
    const elsewhere = await headersSentFor("/projects/ember-coast/entities");

    expect(asAuthor.has("x-loreum-view-as-at")).toBe(false);
    expect(elsewhere.has("x-loreum-view-as-at")).toBe(false);
  });

  it("leaves requests about another world as the author", async () => {
    sessionStorage.setItem("loreum:view-as:saltmere", "member-mira");

    const sent = await headersSentFor("/projects/ember-coast/entities");

    expect(sent.has("Loreum-View-As")).toBe(false);
  });

  it("asks for the author's own connection as the author", async () => {
    sessionStorage.setItem("loreum:view-as:saltmere", "member-mira");

    const sent = await headersSentFor("/projects/saltmere/collab/page-tickets");

    expect(sent.has("Loreum-View-As")).toBe(false);
  });

  it("leaves requests outside any world as the author", async () => {
    sessionStorage.setItem("loreum:view-as:saltmere", "member-mira");

    const sent = await headersSentFor("/projects");

    expect(sent.has("Loreum-View-As")).toBe(false);
  });
});

describe("mcpUrlForProject", () => {
  it("percent-encodes a slug written in another script", () => {
    expect(mcpUrlForProject("фортуна")).toBe(
      `${API_URL}/mcp/%D1%84%D0%BE%D1%80%D1%82%D1%83%D0%BD%D0%B0`,
    );
  });

  it("leaves an ASCII slug as it is", () => {
    expect(mcpUrlForProject("star-wars")).toBe(`${API_URL}/mcp/star-wars`);
  });
});

describe("send", () => {
  it("counts a request as done when the API confirmed it but the answer broke off", async () => {
    vi.stubGlobal("fetch", mockFetch(200, '{"id": "entry', "application/json"));

    await expect(
      send("/projects/x/history/e1/undo", { method: "POST" }),
    ).resolves.toBeUndefined();
  });

  it("raises the server's message when the API refuses", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetch(409, JSON.stringify({ message: "Already undone" })),
    );

    await expect(
      send("/projects/x/history/e1/undo", { method: "POST" }),
    ).rejects.toThrow("Already undone");
  });
});

describe("downloadFile", () => {
  it("saves the answer to a POST without announcing a change to the world", async () => {
    const clicked: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clicked.push(this.download);
    });
    vi.stubGlobal(
      "URL",
      Object.assign(URL, {
        createObjectURL: () => "blob:file",
        revokeObjectURL: () => undefined,
      }),
    );
    vi.stubGlobal("fetch", mockFetch(200, "file", "application/epub+zip"));
    const announced = vi.fn();
    const stop = onWorldWrite(announced);

    await downloadFile("/projects/saltmere/export/manuscript", "low.epub", {
      method: "POST",
      body: "{}",
    });
    stop();

    expect(clicked).toEqual(["low.epub"]);
    expect(announced).not.toHaveBeenCalled();
  });
});
