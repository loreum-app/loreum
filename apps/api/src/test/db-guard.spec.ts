import { realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, it, expect } from "vitest";
import {
  assertTestDatabase,
  databaseNameFromUrl,
  isTestDatabaseUrl,
  testDatabaseUrlFor,
  withDatabase,
} from "./db-guard";

const DEV_URL = "postgresql://lorekeeper:pw@localhost:15432/lorekeeper";
const TEST_URL = "postgresql://lorekeeper:pw@localhost:15432/lorekeeper_test";

describe("test database guard", () => {
  describe("databaseNameFromUrl", () => {
    it("reads the database name from a connection URL", () => {
      expect(databaseNameFromUrl(DEV_URL)).toBe("lorekeeper");
    });

    it("ignores query parameters after the database name", () => {
      expect(
        databaseNameFromUrl(`${TEST_URL}?schema=public&connect_timeout=5`),
      ).toBe("lorekeeper_test");
    });

    it("reads the name pg connects to when a fragment follows it", () => {
      // pg drops the fragment and connects to "lorekeeper".
      expect(databaseNameFromUrl(`${DEV_URL}#_test`)).toBe("lorekeeper");
    });

    it("reads nothing from a URL without a database path, where pg would fall back to the user name", () => {
      expect(databaseNameFromUrl("postgresql://lorekeeper:pw@db_test")).toBe(
        null,
      );
      expect(
        databaseNameFromUrl("postgresql://lorekeeper:pw@localhost:15432/"),
      ).toBe(null);
    });

    it("ignores a database named in the query, as pg does", () => {
      expect(databaseNameFromUrl(`${DEV_URL}?database=lorekeeper_test`)).toBe(
        "lorekeeper",
      );
    });
  });

  describe("isTestDatabaseUrl", () => {
    it("accepts a database whose name ends in _test", () => {
      expect(isTestDatabaseUrl(TEST_URL)).toBe(true);
    });

    it("rejects the development database", () => {
      expect(isTestDatabaseUrl(DEV_URL)).toBe(false);
    });

    it("rejects a name that merely contains test elsewhere", () => {
      expect(
        isTestDatabaseUrl("postgresql://u:p@localhost:5432/test_fixtures"),
      ).toBe(false);
    });

    it("rejects an unset URL", () => {
      expect(isTestDatabaseUrl(undefined)).toBe(false);
    });

    it("rejects URLs that pg resolves to a database not named for tests", () => {
      for (const url of [
        `${DEV_URL}#_test`,
        "postgresql://lorekeeper:pw@db_test",
        `${DEV_URL}?database=lorekeeper_test`,
        `${DEV_URL}?schema=x_test`,
      ]) {
        expect({ url, test: isTestDatabaseUrl(url) }).toEqual({
          url,
          test: false,
        });
      }
    });

    it("accepts a test database with query parameters or a fragment", () => {
      expect(isTestDatabaseUrl(`${TEST_URL}?schema=public`)).toBe(true);
      expect(isTestDatabaseUrl(`${TEST_URL}#note`)).toBe(true);
    });
  });

  describe("withDatabase", () => {
    it("replaces only the database name, keeping the query", () => {
      expect(
        withDatabase(
          "postgresql://lorekeeper:pw@localhost:15432/lorekeeper?schema=public",
          "postgres",
        ),
      ).toBe(
        "postgresql://lorekeeper:pw@localhost:15432/postgres?schema=public",
      );
    });

    it("drops a fragment, so the result names exactly the database given", () => {
      expect(withDatabase(`${DEV_URL}#x`, "lorekeeper_test")).toBe(TEST_URL);
    });
  });

  describe("testDatabaseUrlFor", () => {
    it("derives <name>_test from a development URL", () => {
      expect(testDatabaseUrlFor(DEV_URL)).toBe(TEST_URL);
    });

    it("keeps a URL that already names a test database", () => {
      expect(testDatabaseUrlFor(`${TEST_URL}?schema=public`)).toBe(
        `${TEST_URL}?schema=public`,
      );
    });

    it("derives from the database pg would use when a fragment imitates a test name", () => {
      expect(testDatabaseUrlFor(`${DEV_URL}#_test`)).toBe(TEST_URL);
    });

    it("refuses a URL that doesn't name its database", () => {
      expect(() =>
        testDatabaseUrlFor("postgresql://lorekeeper:pw@db_test"),
      ).toThrow(/name its database/);
    });
  });

  describe("pg-connection-string", () => {
    it("is the copy pg itself loads, so the guard reads names as pg does", () => {
      const requireFromHere = createRequire(__filename);
      const requireFromPg = createRequire(requireFromHere.resolve("pg"));
      expect(
        realpathSync(requireFromHere.resolve("pg-connection-string")),
      ).toBe(realpathSync(requireFromPg.resolve("pg-connection-string")));
    });
  });

  describe("assertTestDatabase", () => {
    it("passes for a test database", () => {
      expect(() => assertTestDatabase(TEST_URL)).not.toThrow();
    });

    it("refuses the development database, naming it in the error", () => {
      expect(() => assertTestDatabase(DEV_URL)).toThrow(/"lorekeeper"/);
    });

    it("refuses a URL without a database path without printing its password", () => {
      expect(() =>
        assertTestDatabase("postgresql://lorekeeper:secret@db_test"),
      ).toThrow(
        /^Refusing to run destructive test SQL against "\(a URL that doesn't name its database\)"/,
      );
      expect(() =>
        assertTestDatabase("postgresql://lorekeeper:secret@db_test"),
      ).not.toThrow(/secret/);
    });

    it("says a refused name is percent-encoded rather than missing", () => {
      expect(() =>
        assertTestDatabase(
          "postgresql://lorekeeper:secret@localhost:15432/lorekeeper%5Ftest",
        ),
      ).toThrow(
        /^Refusing to run destructive test SQL against "\(a URL whose database name is percent-encoded\)"/,
      );
    });

    it("explains how to fix an unset DATABASE_URL", () => {
      expect(() => assertTestDatabase("")).toThrow(/DATABASE_URL unset/);
    });
  });
});
