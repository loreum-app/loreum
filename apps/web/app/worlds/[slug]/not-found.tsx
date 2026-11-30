"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/** A page inside an existing world that doesn't exist (renamed or removed). */
export default function WikiPageNotFound() {
  const pathname = usePathname();
  const worldHome = pathname.split("/").slice(0, 3).join("/");

  return (
    <div className="flex min-h-[50vh] flex-col items-start justify-center gap-3">
      <p className="eyebrow text-muted-foreground">Not found</p>
      <h1 className="text-3xl tracking-[-0.035em]">
        This page isn&apos;t in the wiki
      </h1>
      <p className="max-w-md text-sm text-muted-foreground">
        It may have been renamed or removed. Try searching this world with{" "}
        <kbd className="rounded border px-1 font-mono text-xs">/</kbd>.
      </p>
      <Link
        href={worldHome}
        className="text-sm font-medium underline decoration-signal decoration-2 underline-offset-4"
      >
        Back to the world overview
      </Link>
    </div>
  );
}
