import { Agent, createServer, request, type Server } from "http";
import type { AddressInfo } from "net";
import { afterEach, describe, expect, it } from "vitest";
import { shutDown } from "./shutdown";

describe("shutDown", () => {
  let server: Server | undefined;
  afterEach(() => {
    server?.closeAllConnections();
    server?.close();
  });

  /** A server whose one route answers "done" after a delay. */
  async function slowServer(events: string[]) {
    server = createServer((_req, res) => {
      setTimeout(() => {
        res.end("done");
        events.push("request answered");
      }, 200);
    });
    await new Promise<void>((resolve) =>
      server!.listen(0, "127.0.0.1", resolve),
    );
    return (server.address() as AddressInfo).port;
  }

  function get(port: number, agent?: Agent) {
    return new Promise<{ status: number; body: string }>((resolve, reject) => {
      request({ host: "127.0.0.1", port, agent }, (res) => {
        let body = "";
        res.on("data", (chunk: Buffer) => (body += chunk.toString()));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
      })
        .on("error", reject)
        .end();
    });
  }

  it("closes the co-editing sockets, answers open requests, then pauses the workers, then closes the app", async () => {
    const events: string[] = [];
    const port = await slowServer(events);
    const response = get(port);
    // Lets the request reach the server before shutdown starts.
    await new Promise((resolve) => setTimeout(resolve, 50));

    await shutDown({
      sockets: { stop: async () => void events.push("sockets closed") },
      server: server!,
      workers: { stop: async () => void events.push("workers stopped") },
      closeApp: async () => void events.push("app closed"),
    });

    expect(await response).toEqual({ status: 200, body: "done" });
    expect(events).toEqual([
      "sockets closed",
      "request answered",
      "workers stopped",
      "app closed",
    ]);
  });

  it("refuses new connections once shutdown has begun", async () => {
    const events: string[] = [];
    const port = await slowServer(events);

    await shutDown({
      sockets: { stop: async () => {} },
      server: server!,
      workers: { stop: async () => {} },
      closeApp: async () => {},
    });

    await expect(get(port)).rejects.toMatchObject({ code: "ECONNREFUSED" });
  });

  it("ends although a client keeps sending requests over a connection it keeps open", async () => {
    const port = await slowServer([]);
    const agent = new Agent({ keepAlive: true, maxSockets: 1 });
    let polling = true;
    const poll = async () => {
      while (polling) await get(port, agent).catch(() => (polling = false));
    };
    const polled = poll();
    await new Promise((resolve) => setTimeout(resolve, 50));

    const stopped = shutDown({
      sockets: { stop: async () => {} },
      server: server!,
      workers: { stop: async () => {} },
      closeApp: async () => {},
    }).then(() => "stopped");
    const outcome = await Promise.race([
      stopped,
      new Promise((resolve) => setTimeout(resolve, 2_000, "still waiting")),
    ]);
    polling = false;
    await polled;
    agent.destroy();

    expect(outcome).toBe("stopped");
  });
});
