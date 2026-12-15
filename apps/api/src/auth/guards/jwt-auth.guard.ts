import { Injectable } from "@nestjs/common";
import { AuthGuard } from "@nestjs/passport";
import { AuthUser } from "../types/jwt.types";

@Injectable()
export class JwtAuthGuard extends AuthGuard("jwt") {}

/**
 * Signs the request in when it carries a valid session, and otherwise lets
 * it through signed out. An account that has not proved its address counts
 * as signed out here, so public pages stay readable to it.
 */
@Injectable()
export class OptionalJwtAuthGuard extends AuthGuard("jwt") {
  handleRequest<TUser>(_err: unknown, user: TUser): TUser {
    const authUser = user as AuthUser | false | null | undefined;
    return (authUser && authUser.emailVerified ? authUser : null) as TUser;
  }
}
