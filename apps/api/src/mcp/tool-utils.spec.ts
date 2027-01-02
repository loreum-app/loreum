import { describe, expect, it } from "vitest";
import { Logger } from "@nestjs/common";
import { PrismaClientKnownRequestError } from "../../generated/prisma/internal/prismaNamespace";
import { toolErrorMessage } from "./tool-utils";

describe("toolErrorMessage", () => {
  it("tells the client to try again when a deadlock with concurrent work rolled the call back", () => {
    const deadlock = new PrismaClientKnownRequestError(
      "Transaction failed due to a write conflict or a deadlock. Please retry your transaction",
      {
        code: "P2034",
        clientVersion: "7.10.0",
        meta: { driverAdapterError: { cause: { originalCode: "40P01" } } },
      },
    );

    expect(toolErrorMessage(deadlock, new Logger("test"))).toBe(
      "Another change to this world is in progress. Try again in a moment.",
    );
  });

  it("says that a text has a character that can't be saved", () => {
    const refused = new PrismaClientKnownRequestError("Database error", {
      code: "P2039",
      clientVersion: "7.10.0",
      meta: { driverAdapterError: { cause: { originalCode: "22021" } } },
    });

    expect(toolErrorMessage(refused, new Logger("test"))).toBe(
      "A text has a character that can't be saved (U+0000).",
    );
  });
});
