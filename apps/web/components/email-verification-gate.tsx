"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { safeReturnTo } from "@/lib/return-to";

export const VERIFY_EMAIL_PATH = "/auth/verify-email";

/**
 * Sends a signed-in account that has not verified its address to the
 * verification page from any other page, which returns to that page once the
 * address is verified. The API refuses such an account everything else
 * anyway; this keeps it from landing on pages that can only fail.
 */
export function EmailVerificationGate() {
  const { user } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const mustVerify = user !== null && !user.emailVerified;
  useEffect(() => {
    if (mustVerify && pathname !== VERIFY_EMAIL_PATH) {
      const returnTo = safeReturnTo(`${pathname}${window.location.search}`);
      router.replace(
        returnTo
          ? `${VERIFY_EMAIL_PATH}?return_to=${encodeURIComponent(returnTo)}`
          : VERIFY_EMAIL_PATH,
      );
    }
  }, [mustVerify, pathname, router]);
  return null;
}
