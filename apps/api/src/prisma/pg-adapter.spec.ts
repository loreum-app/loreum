import { AsyncLocalStorage } from "async_hooks";
import { describe, expect, it } from "vitest";
import pg from "pg";
import { takeOverlappingQueries } from "../test/overlapping-query-guard";
import { SerializedQueryClient } from "./pg-adapter";

function connectionString(): string {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set for the API tests.");
  return url;
}

async function withConnection<T>(
  client: pg.Client,
  work: (client: pg.Client) => Promise<T>,
): Promise<T> {
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

/** A callback-form query as a promise, sent with pg's callback signature. */
function callbackQuery(client: pg.Client, text: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    client.query(text, (error: Error | null, result: unknown) =>
      error ? reject(error) : resolve(result),
    );
  });
}

/** A Submittable query, resolved when pg reports it over. */
function submittedQuery(client: pg.Client, text: string): Promise<void> {
  const query = client.query(new pg.Query(text));
  return new Promise((resolve, reject) => {
    query.on("end", () => resolve());
    query.on("error", reject);
  });
}

function outcomes(results: PromiseSettledResult<unknown>[]): unknown[] {
  return results.map((result) =>
    result.status === "fulfilled"
      ? "fulfilled"
      : (result.reason as Error).message,
  );
}

describe("overlapping query guard", () => {
  it("reports a promise query sent while another runs on a plain pg connection", async () => {
    const plain = new pg.Client({ connectionString: connectionString() });

    await withConnection(plain, (client) =>
      Promise.all([
        client.query("SELECT pg_sleep(0.05)"),
        client.query("SELECT 2"),
      ]),
    );

    expect(takeOverlappingQueries().map((error) => error.message)).toEqual([
      "A query was sent while 1 other query was running on the same connection: SELECT 2",
    ]);
  });

  it("reports a callback query sent while another runs on a plain pg connection", async () => {
    const plain = new pg.Client({ connectionString: connectionString() });

    await withConnection(plain, (client) =>
      Promise.all([
        callbackQuery(client, "SELECT pg_sleep(0.05)"),
        callbackQuery(client, "SELECT 2"),
      ]),
    );

    expect(takeOverlappingQueries().map((error) => error.message)).toEqual([
      "A query was sent while 1 other query was running on the same connection: SELECT 2",
    ]);
  });
});

describe("SerializedQueryClient", () => {
  it("runs promise, callback, and Submittable queries made at once in the order they were made", async () => {
    const serialized = new SerializedQueryClient({
      connectionString: connectionString(),
    });

    const rows = await withConnection(serialized, async (client) => {
      await client.query(
        "CREATE TEMP TABLE arrivals (n int, at timestamptz DEFAULT clock_timestamp())",
      );
      // Earlier queries sleep longer, so any reordering would show.
      const insert = (n: number) =>
        `INSERT INTO arrivals (n) SELECT ${n} FROM pg_sleep(${(7 - n) / 100})`;
      await Promise.all([
        client.query("BEGIN"),
        client.query(insert(1)),
        callbackQuery(client, insert(2)),
        submittedQuery(client, insert(3)),
        client.query(insert(4)),
        callbackQuery(client, insert(5)),
        submittedQuery(client, insert(6)),
        client.query("COMMIT"),
      ]);
      const result = await client.query<{ n: number }>(
        "SELECT n FROM arrivals ORDER BY at",
      );
      return result.rows.map((row) => row.n);
    });

    expect(rows).toEqual([1, 2, 3, 4, 5, 6]);
    expect(takeOverlappingQueries()).toEqual([]);
  });

  it("sends a query that had to wait in the async context that made it", async () => {
    const caller = new AsyncLocalStorage<string>();
    const sentBy: (string | undefined)[] = [];
    class NotedQuery extends pg.Query {
      override submit = (connection: pg.Connection) => {
        sentBy.push(caller.getStore());
        pg.Query.prototype.submit.call(this, connection);
      };
    }
    const client = new SerializedQueryClient({
      connectionString: connectionString(),
    });

    await withConnection(client, async (connection) => {
      const first = caller.run("first", () => connection.query("SELECT 1"));
      const second = caller.run(
        "second",
        () =>
          new Promise((resolve, reject) => {
            const query = connection.query(new NotedQuery("SELECT 2"));
            query.on("end", resolve);
            query.on("error", reject);
          }),
      );
      await Promise.all([first, second]);
    });

    expect(sentBy).toEqual(["second"]);
  });

  it("rejects only the failed query's caller and runs the queries after it", async () => {
    const serialized = new SerializedQueryClient({
      connectionString: connectionString(),
    });

    const results = await withConnection(serialized, (client) =>
      Promise.allSettled([
        client.query<{ n: number }>("SELECT pg_sleep(0.05), 1 AS n"),
        client.query<{ n: number }>("SELECT 1 / 0 AS n"),
        client.query<{ n: number }>("SELECT 3 AS n"),
      ]),
    );

    expect(
      results.map((result) =>
        result.status === "fulfilled"
          ? result.value.rows[0]?.n
          : (result.reason as Error).message,
      ),
    ).toEqual([1, "division by zero", 3]);
    expect(takeOverlappingQueries()).toEqual([]);
  });

  it("names the code that made a queued query in the stack of its error and keeps pg's fields", async () => {
    const serialized = new SerializedQueryClient({
      connectionString: connectionString(),
    });

    const error = await withConnection(serialized, async (client) => {
      const first = client.query("SELECT pg_sleep(0.05)");
      async function divideByZeroWhileBusy() {
        return client.query("SELECT 1 / 0");
      }
      const failed = divideByZeroWhileBusy().catch((reason: unknown) => reason);
      await first;
      return failed;
    });

    expect(error).toBeInstanceOf(pg.DatabaseError);
    expect((error as pg.DatabaseError).code).toBe("22012");
    expect((error as Error).stack).toContain("divideByZeroWhileBusy");
  });

  it("rejects the running and queued queries when the connection is ended, and later ones too", async () => {
    const client = new SerializedQueryClient({
      connectionString: connectionString(),
    });
    await client.connect();

    const queued = Promise.allSettled([
      client.query("SELECT pg_sleep(0.2)"),
      client.query("SELECT 2"),
      client.query("SELECT 3"),
    ]);
    await client.end();
    const later = await Promise.allSettled([client.query("SELECT 4")]);

    expect(outcomes(await queued)).toEqual([
      "Connection terminated",
      "Client was closed and is not queryable",
      "Client was closed and is not queryable",
    ]);
    expect(outcomes(later)).toEqual(["Client was closed and is not queryable"]);
  });

  it("rejects the running and queued queries when the server drops the connection, and later ones too", async () => {
    const client = new SerializedQueryClient({
      connectionString: connectionString(),
    });
    const connectionErrors: string[] = [];
    client.on("error", (error) => connectionErrors.push(error.message));
    await client.connect();
    const backend = await client.query<{ pid: number }>(
      "SELECT pg_backend_pid() AS pid",
    );
    const pid = backend.rows[0]?.pid;

    const queued = Promise.allSettled([
      client.query("SELECT pg_sleep(5)"),
      client.query("SELECT 2"),
      client.query("SELECT 3"),
    ]);
    const admin = new pg.Client({ connectionString: connectionString() });
    await withConnection(admin, (other) =>
      other.query("SELECT pg_terminate_backend($1)", [pid]),
    );
    const settled = outcomes(await queued);
    const later = outcomes(
      await Promise.allSettled([client.query("SELECT 4")]),
    );
    await client.end();

    expect(settled).toEqual([
      "terminating connection due to administrator command",
      // The server reports the error before closing the socket, so the second
      // query is either sent in between and cut off, or refused once closed.
      expect.stringMatching(
        /^(Connection terminated unexpectedly|Client has encountered a connection error and is not queryable)$/,
      ),
      "Client has encountered a connection error and is not queryable",
    ]);
    expect(later).toEqual([
      "Client has encountered a connection error and is not queryable",
    ]);
    expect(connectionErrors).toEqual(["Connection terminated unexpectedly"]);
  });
});
