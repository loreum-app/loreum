"use client";

import Link from "next/link";
import { cn } from "@/lib/utils";
import { useAuth } from "@/lib/auth-context";
import { primaryCta } from "./cta-styles";

/** Primary call to action: sign-up for visitors, the project list for members. */
export function AuthCta({ className }: { className?: string }) {
  const { user } = useAuth();

  return user ? (
    <Link href="/projects" className={cn(primaryCta, className)}>
      Go to your projects
    </Link>
  ) : (
    <Link href="/auth/signup" className={cn(primaryCta, className)}>
      Start your world, free
    </Link>
  );
}
