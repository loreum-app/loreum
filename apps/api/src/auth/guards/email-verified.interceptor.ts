import {
  CallHandler,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  NestInterceptor,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { Request } from "express";
import { Observable } from "rxjs";
import { ALLOW_UNVERIFIED_EMAIL } from "../decorators/allow-unverified-email.decorator";
import { AuthUser } from "../types/jwt.types";

/**
 * Refuses every route to a signed-in account that has not proved its
 * address, except those marked @AllowUnverifiedEmail(). Registered for the
 * whole app, so it runs after each route's guards, once `req.user` is known,
 * and no route can be left out by forgetting a guard. Routes whose guard
 * makes sign-in optional see such an account as signed out (see
 * OptionalJwtAuthGuard). The MCP endpoint and API keys check the owner of
 * the credential instead (McpCredentials, ApiKeysService.validate).
 */
@Injectable()
export class EmailVerifiedInterceptor implements NestInterceptor {
  constructor(private reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() === "http") {
      // `req.user` is an AuthUser after the session and API key guards, and
      // something else after others (the OAuth callback's outcome), which
      // carries no emailVerified flag and is not a signed-in account.
      const user = context.switchToHttp().getRequest<Request>().user as
        Partial<AuthUser> | null | undefined;
      if (user?.emailVerified === false && !this.allows(context)) {
        throw new ForbiddenException({
          statusCode: 403,
          error: "email_unverified",
          message: "Enter the code we emailed you to verify your address.",
        });
      }
    }
    return next.handle();
  }

  private allows(context: ExecutionContext): boolean {
    return (
      this.reflector.getAllAndOverride<boolean>(ALLOW_UNVERIFIED_EMAIL, [
        context.getHandler(),
        context.getClass(),
      ]) === true
    );
  }
}
