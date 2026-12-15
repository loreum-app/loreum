import { SetMetadata } from "@nestjs/common";

export const ALLOW_UNVERIFIED_EMAIL = "loreum:allow-unverified-email";

/**
 * Marks a route that an account which has not proved its address may call:
 * reading itself, verifying, changing the address, and signing out.
 * EmailVerifiedInterceptor refuses every other route to such an account.
 */
export const AllowUnverifiedEmail = () =>
  SetMetadata(ALLOW_UNVERIFIED_EMAIL, true);
