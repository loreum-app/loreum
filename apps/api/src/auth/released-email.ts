/**
 * The address given to an account moved off an email address it never
 * proved (see AuthService.resolveSignInUser). `.invalid` is reserved by
 * RFC 2606, so no mail can be delivered to it and no provider can verify it.
 */
export function releasedEmailFor(userId: string): string {
  return `${userId}@released.invalid`;
}

/** Whether an account's address is a released placeholder with no mailbox. */
export function isReleasedEmail(email: string): boolean {
  return email.endsWith("@released.invalid");
}
