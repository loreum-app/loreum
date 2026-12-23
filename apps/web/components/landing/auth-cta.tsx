"use client";

import Link from "next/link";
import { cn } from "@/lib/utils";
import { useAuth } from "@/lib/auth-context";
import { newWorldPath, signUpPath } from "@/lib/return-to";
import { primaryCta } from "./cta-styles";

/**
 * Primary call to action: for visitors, sign-up followed by the new-world
 * page; for members, the project list.
 */
export function AuthCta({ className }: { className?: string }) {
  const { user } = useAuth();

  return user ? (
    <Link href="/projects" className={cn(primaryCta, className)}>
      Go to your worlds
    </Link>
  ) : (
    <Link
      href={signUpPath(newWorldPath())}
      className={cn(primaryCta, className)}
    >
      Start your world, free
    </Link>
  );
}
