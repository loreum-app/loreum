import * as crypto from "crypto";
import { Request } from "express";
import type {
  Metadata,
  StateStore,
  StateStoreStoreCallback,
  StateStoreVerifyCallback,
} from "passport-oauth2";
import { AppConfig } from "../../config/app.config";
import { OAuthProvider } from "./providers";

/** What the flow that started at the provider's button was for. */
export type OAuthIntent =
  | { kind: "sign-in" }
  /** Attach the provider account to this signed-in user. */
  | { kind: "link"; userId: string };

/**
 * Request fields that carry the intent through passport: the start guard sets
 * `oauthLinkUserId` before the redirect, and the state store sets
 * `oauthIntent` when the callback's state checks out.
 */
export interface OAuthFlowRequest extends Request {
  oauthLinkUserId?: string;
  oauthIntent?: OAuthIntent;
}

interface StatePayload {
  /** Random value sent to the provider as `state`. */
  nonce: string;
  provider: OAuthProvider;
  linkUserId: string | null;
  /** When the flow started, in milliseconds since the epoch. */
  issuedAt: number;
}

const STATE_TTL_MS = 10 * 60 * 1000;

export function oauthStateCookieName(provider: OAuthProvider): string {
  return `oauth_state_${provider}`;
}

/**
 * Keeps the OAuth `state` parameter in a signed, short-lived, HttpOnly cookie
 * (the API has no server-side session). The callback is accepted only from
 * the browser that started the flow, which stops login CSRF and, for links,
 * stops another person's provider account from being attached to the
 * signed-in user. The cookie also records whether the flow links an account
 * and for which user, so the callback cannot be replayed as the other kind,
 * and when the flow started: the cookie's Max-Age is only a request to the
 * browser, so the 10-minute limit is also checked here.
 */
export class CookieStateStore implements StateStore {
  constructor(
    private readonly config: AppConfig,
    private readonly provider: OAuthProvider,
  ) {}

  // passport-oauth2 picks the call form by arity: these signatures have three
  // and four parameters, so it passes metadata to both.
  store(
    req: Request,
    metaOrCallback: Metadata | StateStoreStoreCallback,
    callback?: StateStoreStoreCallback,
  ): void {
    const done =
      typeof metaOrCallback === "function" ? metaOrCallback : callback!;
    const payload: StatePayload = {
      nonce: crypto.randomBytes(32).toString("base64url"),
      provider: this.provider,
      linkUserId: (req as OAuthFlowRequest).oauthLinkUserId ?? null,
      issuedAt: Date.now(),
    };
    const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
    req.res!.cookie(
      oauthStateCookieName(this.provider),
      `${encoded}.${this.sign(encoded)}`,
      { ...this.config.cookies, maxAge: STATE_TTL_MS },
    );
    done(null, payload.nonce);
  }

  verify(
    req: Request,
    providedState: string,
    metaOrCallback: Metadata | StateStoreVerifyCallback,
    callback?: StateStoreVerifyCallback,
  ): void {
    const done =
      typeof metaOrCallback === "function" ? metaOrCallback : callback!;
    const name = oauthStateCookieName(this.provider);
    const cookie: unknown = req.cookies?.[name];
    req.res!.clearCookie(name, { ...this.config.cookies, maxAge: 0 });

    const payload = typeof cookie === "string" ? this.parse(cookie) : null;
    if (
      !payload ||
      payload.provider !== this.provider ||
      !isFresh(payload.issuedAt) ||
      typeof providedState !== "string" ||
      !safeEqual(payload.nonce, providedState)
    ) {
      done(null, false, {
        message: "Unable to verify authorization request state.",
      });
      return;
    }
    (req as OAuthFlowRequest).oauthIntent = payload.linkUserId
      ? { kind: "link", userId: payload.linkUserId }
      : { kind: "sign-in" };
    done(null, true, undefined);
  }

  private sign(value: string): string {
    return crypto
      .createHmac("sha256", this.config.jwt.secret)
      .update(`oauth-state:${value}`)
      .digest("base64url");
  }

  private parse(cookie: string): StatePayload | null {
    const [encoded, signature] = cookie.split(".");
    if (!encoded || !signature || !safeEqual(signature, this.sign(encoded))) {
      return null;
    }
    try {
      const value: unknown = JSON.parse(
        Buffer.from(encoded, "base64url").toString("utf8"),
      );
      if (
        typeof value === "object" &&
        value !== null &&
        "nonce" in value &&
        typeof value.nonce === "string" &&
        "provider" in value &&
        typeof value.provider === "string" &&
        "linkUserId" in value &&
        (value.linkUserId === null || typeof value.linkUserId === "string") &&
        "issuedAt" in value &&
        typeof value.issuedAt === "number"
      ) {
        return value as StatePayload;
      }
    } catch {
      // A malformed cookie is treated like a missing one.
    }
    return null;
  }
}

/** Whether a flow that started at `issuedAt` is still within its lifetime. */
function isFresh(issuedAt: number): boolean {
  const age = Date.now() - issuedAt;
  return age >= 0 && age <= STATE_TTL_MS;
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}
