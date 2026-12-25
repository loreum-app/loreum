import { beforeEach, describe, expect, it, vi } from "vitest";
import { ArgumentsHost } from "@nestjs/common";
import {
  PrismaClientKnownRequestError,
  PrismaClientValidationError,
} from "../../../generated/prisma/internal/prismaNamespace";
import { PrismaExceptionFilter } from "./prisma-exception.filter";

// vi.mock is hoisted above the imports, so the filter reports to this.
const captureException = vi.hoisted(() => vi.fn());
vi.mock("@sentry/node", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sentry/node")>()),
  captureException: (...args: unknown[]) => captureException(...args),
}));

function captureResponse() {
  const captured: { status?: number; body?: unknown } = {};
  const response = {
    status(code: number) {
      captured.status = code;
      return response;
    },
    json(body: unknown) {
      captured.body = body;
      return response;
    },
  };
  const host = {
    switchToHttp: () => ({
      getResponse: () => response,
      getRequest: () => ({ method: "GET" }),
    }),
  } as unknown as ArgumentsHost;
  return { captured, host };
}

describe("PrismaExceptionFilter", () => {
  it("answers a query the Prisma client rejects as a server error, not a bad request", () => {
    // A client generated from an older schema rejects fields it does not know.
    // The caller's input was fine, so a 400 would blame them for a server fault.
    const { captured, host } = captureResponse();
    const error = new PrismaClientValidationError(
      "Unknown argument `description`. Available options are marked with ?.",
      { clientVersion: "7.10.0" },
    );

    new PrismaExceptionFilter().catch(error, host);

    expect(captured).toEqual({
      status: 500,
      body: { statusCode: 500, message: "Internal server error" },
    });
  });

  // Shapes as the Postgres driver adapter reports them.
  const busy = {
    status: 409,
    body: {
      statusCode: 409,
      code: "WORLD_BUSY",
      message:
        "Another change to this world is in progress. Try again in a moment.",
    },
  };

  it("answers a deadlock with concurrent work as a conflict the client can retry", () => {
    const { captured, host } = captureResponse();
    const error = new PrismaClientKnownRequestError(
      "Transaction failed due to a write conflict or a deadlock. Please retry your transaction",
      { code: "P2034", clientVersion: "7.10.0" },
    );

    new PrismaExceptionFilter().catch(error, host);

    expect(captured).toEqual(busy);
  });

  it("answers a lock timeout as a conflict the client can retry", () => {
    const { captured, host } = captureResponse();
    const error = new PrismaClientKnownRequestError(
      "Raw query failed. Code: `55P03`. Message: `canceling statement due to lock timeout`",
      {
        code: "P2010",
        clientVersion: "7.10.0",
        meta: {
          driverAdapterError: {
            cause: {
              originalCode: "55P03",
              kind: "postgres",
              message: "canceling statement due to lock timeout",
            },
          },
        },
      },
    );

    new PrismaExceptionFilter().catch(error, host);

    expect(captured).toEqual(busy);
  });

  describe("error reports", () => {
    beforeEach(() => {
      captureException.mockClear();
    });

    /** The message and name of each error sent to the error tracker. */
    const reported = () =>
      captureException.mock.calls.map(([error]) => ({
        name: (error as Error).name,
        message: (error as Error).message,
      }));

    it("reports a rejected query by its class alone, without the query's arguments", () => {
      const { host } = captureResponse();
      const error = new PrismaClientValidationError(
        'Invalid `prisma.user.create()` invocation:\n{ data: { email: "ada@example.test", password: "hunter2" } }\nUnknown argument `password`.',
        { clientVersion: "7.10.0" },
      );

      new PrismaExceptionFilter().catch(error, host);

      expect(reported()).toEqual([
        {
          name: "PrismaClientValidationError",
          message: "PrismaClientValidationError",
        },
      ]);
    });

    it("reports an unhandled database error by class, code, and model, without its message or values", () => {
      const { host } = captureResponse();
      const error = new PrismaClientKnownRequestError(
        "Raw query failed: value 'sk_live_123' for key api_key",
        {
          code: "P2010",
          clientVersion: "7.10.0",
          meta: { modelName: "ApiKey", target: ["sk_live_123"] },
        },
      );

      new PrismaExceptionFilter().catch(error, host);

      expect(reported()).toEqual([
        {
          name: "PrismaClientKnownRequestError",
          message: "PrismaClientKnownRequestError P2010 on ApiKey",
        },
      ]);
    });
  });
});
