import {
  Global,
  Module,
  MiddlewareConsumer,
  RequestMethod,
} from "@nestjs/common";
import { PassportModule } from "@nestjs/passport";
import { JwtModule } from "@nestjs/jwt";
import { AppConfig } from "../config/app.config";
import { AuthService } from "./services/auth.service";
import { SESSION_ALGORITHM } from "./types/jwt.types";
import { CookieService } from "./services/cookie.service";
import { EmailVerificationService } from "./services/email-verification.service";
import { JwtStrategy } from "./strategies/jwt.strategy";
import { GoogleStrategy } from "./strategies/google.strategy";
import { DiscordStrategy } from "./strategies/discord.strategy";
import { LinkedInStrategy } from "./strategies/linkedin.strategy";
import { AuthController } from "./controllers/auth.controller";
import { CsrfMiddleware } from "./middleware/csrf.middleware";

// Global: @nestjs/passport 12 requires PassportModule's options wherever an
// AuthGuard-derived guard is used, and guards are used in almost every module.
@Global()
@Module({
  imports: [
    PassportModule.register({ defaultStrategy: "jwt" }),
    JwtModule.registerAsync({
      inject: [AppConfig],
      useFactory: (config: AppConfig) => ({
        secret: config.jwt.secret,
        signOptions: {
          algorithm: SESSION_ALGORITHM,
          expiresIn: config.jwt.accessTTL,
        },
        verifyOptions: { algorithms: [SESSION_ALGORITHM] },
      }),
    }),
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    EmailVerificationService,
    CookieService,
    JwtStrategy,
    GoogleStrategy,
    // Optional providers register with passport only when configured; the
    // OAuth guards answer 404 for the others.
    {
      provide: DiscordStrategy,
      inject: [AppConfig],
      useFactory: (config: AppConfig) =>
        config.discord ? new DiscordStrategy(config, config.discord) : null,
    },
    {
      provide: LinkedInStrategy,
      inject: [AppConfig],
      useFactory: (config: AppConfig) =>
        config.linkedin ? new LinkedInStrategy(config, config.linkedin) : null,
    },
  ],
  exports: [AuthService, PassportModule],
})
export class AuthModule {
  configure(consumer: MiddlewareConsumer) {
    consumer
      .apply(CsrfMiddleware)
      .exclude(
        // OAuth redirects don't need CSRF
        { path: "auth/google", method: RequestMethod.GET },
        { path: "auth/google/callback", method: RequestMethod.GET },
        // Bearer-auth endpoints (MCP, mobile) skip CSRF
        // The middleware itself also skips when no auth cookie is present
      )
      .forRoutes("*path");
  }
}
