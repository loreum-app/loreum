import { Injectable } from "@nestjs/common";
import { PassportStrategy } from "@nestjs/passport";
import { Strategy, ExtractJwt } from "passport-jwt";
import { Request } from "express";
import { AppConfig } from "../../config/app.config";
import { AuthService } from "../services/auth.service";
import { CookieService } from "../services/cookie.service";
import { JwtPayload, AuthUser, SESSION_ALGORITHM } from "../types/jwt.types";

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    private appConfig: AppConfig,
    private authService: AuthService,
    private cookieService: CookieService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromExtractors([
        // Cookie auth only — Bearer is handled by ApiKeyAuthGuard for lrm_ keys
        (request: Request) => request?.cookies?.["auth_token"] ?? null,
      ]),
      ignoreExpiration: true, // We handle expiration via session validation
      secretOrKey: appConfig.jwt.secret,
      algorithms: [SESSION_ALGORITHM],
      passReqToCallback: true,
    });
  }

  async validate(req: Request, payload: JwtPayload): Promise<AuthUser> {
    const res = req.res!;

    const { user, newToken } = await this.authService.validateAndRefreshToken(
      payload,
      req.ip,
      req.headers["user-agent"],
    );

    // A rotated token, or the session's newest one re-sent to a browser that
    // presented a superseded one.
    if (newToken && req.cookies?.["auth_token"]) {
      this.cookieService.setCookie(res, newToken);
      this.cookieService.setCsrfCookie(res, user.sessionId);
    }

    return user;
  }
}
