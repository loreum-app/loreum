"use client";

import { Search } from "lucide-react";
import { cn } from "@/lib/utils";

export function SearchTrigger({
  onOpen,
  className,
}: {
  onOpen: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn(
        "flex h-9 w-full items-center gap-2 rounded-lg border bg-card px-3 text-sm text-muted-foreground transition-colors hover:border-foreground/25 hover:text-foreground",
        className,
      )}
    >
      <Search aria-hidden className="size-3.5" />
      Search this world
      <kbd className="ml-auto rounded border px-1.5 font-mono text-[10px]">
        /
      </kbd>
    </button>
  );
}
