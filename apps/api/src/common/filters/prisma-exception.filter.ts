import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpStatus,
  Logger,
} from "@nestjs/common";
import {
  PrismaClientKnownRequestError,
  PrismaClientValidationError,
} from "../../../generated/prisma/internal/prismaNamespace";
import { Request, Response } from "express";
import { WORLD_BUSY } from "@loreum/types";
import {
  isRetryableConflict,
  isUnstorableText,
  UNSTORABLE_TEXT_MESSAGE,
  WORLD_BUSY_MESSAGE,
  WorldBusy,
} from "../database-conflicts";
import { reportServerError } from "./error-reporting.filter";

/**
 * Global exception filter that catches Prisma errors and maps them
 * to appropriate HTTP responses instead of leaking 500s with stack traces.
 *
 * Prisma error codes: https://www.prisma.io/docs/orm/reference/error-reference
 */
@Catch(PrismaClientKnownRequestError, PrismaClientValidationError, WorldBusy)
export class PrismaExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(PrismaExceptionFilter.name);

  catch(
    exception:
      PrismaClientKnownRequestError | PrismaClientValidationError | WorldBusy,
    host: ArgumentsHost,
  ) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();

    // A busy world, a lock timeout, or a deadlock with concurrent work; the
    // request can be sent again as it is.
    if (exception instanceof WorldBusy || isRetryableConflict(exception)) {
      const code =
        exception instanceof PrismaClientKnownRequestError
          ? exception.code
          : "world busy";
      this.logger.warn(`Request gave way to a concurrent change [${code}]`);
      response.status(HttpStatus.CONFLICT).json({
        statusCode: HttpStatus.CONFLICT,
        code: WORLD_BUSY,
        message: WORLD_BUSY_MESSAGE,
      });
      return;
    }

    if (isUnstorableText(exception)) {
      response.status(HttpStatus.BAD_REQUEST).json({
        statusCode: HttpStatus.BAD_REQUEST,
        message: UNSTORABLE_TEXT_MESSAGE,
      });
      return;
    }

    if (exception instanceof PrismaClientKnownRequestError) {
      return this.handleKnownError(exception, response, ctx.getRequest());
    }

    // PrismaClientValidationError — bad query shape, a bug in this server
    this.logger.error("Prisma validation error", exception.message);
    reportServerError(withoutQueryValues(exception), ctx.getRequest());
    response.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      message: "Internal server error",
    });
  }

  private handleKnownError(
    exception: PrismaClientKnownRequestError,
    response: Response,
    request: Request,
  ) {
    switch (exception.code) {
      // Unique constraint violation
      case "P2002": {
        const target =
          (exception.meta?.target as string[])?.join(", ") ?? "field";
        response.status(HttpStatus.CONFLICT).json({
          statusCode: HttpStatus.CONFLICT,
          message: `A record with that ${target} already exists`,
        });
        return;
      }

      // Record not found (update/delete on non-existent row)
      case "P2025": {
        response.status(HttpStatus.NOT_FOUND).json({
          statusCode: HttpStatus.NOT_FOUND,
          message: "Record not found",
        });
        return;
      }

      // Foreign key constraint failure
      case "P2003": {
        const field = (exception.meta?.field_name as string) ?? "reference";
        response.status(HttpStatus.BAD_REQUEST).json({
          statusCode: HttpStatus.BAD_REQUEST,
          message: `Referenced ${field} does not exist`,
        });
        return;
      }

      // Required relation not found
      case "P2018": {
        response.status(HttpStatus.BAD_REQUEST).json({
          statusCode: HttpStatus.BAD_REQUEST,
          message: "Required related record not found",
        });
        return;
      }

      default: {
        this.logger.error(
          `Unhandled Prisma error [${exception.code}]`,
          exception.message,
        );
        reportServerError(withoutQueryValues(exception), request);
        response.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
          statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
          message: "Internal server error",
        });
      }
    }
  }
}

/**
 * What is reported to the error tracker for a Prisma error: its class, code,
 * and model, and its stack. Prisma's message and meta can quote the query's
 * arguments, which hold user content, emails, and tokens, so they are left
 * out. The full message is in the API log.
 */
function withoutQueryValues(
  exception: PrismaClientKnownRequestError | PrismaClientValidationError,
): Error {
  const parts = [exception.name];
  if (exception instanceof PrismaClientKnownRequestError) {
    parts.push(exception.code);
    const model = exception.meta?.modelName;
    if (typeof model === "string") parts.push(`on ${model}`);
  }
  const report = new Error(parts.join(" "));
  report.name = exception.name;
  // The stack's first lines repeat the message; only the frames are kept.
  const frames = (exception.stack ?? "")
    .split("\n")
    .filter((line) => /^\s+at /.test(line));
  report.stack = [`${report.name}: ${report.message}`, ...frames].join("\n");
  return report;
}
