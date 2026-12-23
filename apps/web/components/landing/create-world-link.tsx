"use client";

import Link from "next/link";
import { useAuth } from "@/lib/auth-context";
import { newWorldPath, signUpPath } from "@/lib/return-to";
import { primaryCta } from "./cta-styles";

/**
 * A link that starts a new world, from `templateKey` when given. A signed-in
 * visitor goes straight to the new-world page; anyone else signs up first
 * and comes back to it with the same template.
 */
export function CreateWorldLink({
  templateKey,
  className = primaryCta,
  children,
}: {
  templateKey?: string;
  className?: string;
  children: React.ReactNode;
}) {
  const { user } = useAuth();
  const target = newWorldPath(templateKey);
  return (
    <Link href={user ? target : signUpPath(target)} className={className}>
      {children}
    </Link>
  );
}
