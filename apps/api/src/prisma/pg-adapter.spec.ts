import pg from "pg";
import { takeOverlappingQueries } from "../test/overlapping-query-guard";
import { SerializedQueryClient } from "./pg-adapter";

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

describe("database connections", () => {
  it("reports a query sent while another runs on a plain pg connection", async () => {
    const plain = new pg.Client({ connectionString: process.env.DATABASE_URL });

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

  it("sends queries made at once one after another, and a failed one rejects only its caller", async () => {
    const serialized = new SerializedQueryClient({
      connectionString: process.env.DATABASE_URL,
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
          ? result.value.rows[0].n
          : (result.reason as Error).message,
      ),
    ).toEqual([1, "division by zero", 3]);
    expect(takeOverlappingQueries()).toEqual([]);
  });
});
