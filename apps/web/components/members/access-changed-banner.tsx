"use client";

import { Lock } from "lucide-react";
import { Button } from "@loreum/ui/button";
import type { AccessChange } from "@/lib/access-watch";

/**
 * At the top of the workspace once the person's access to the world changed
 * while they had it open. Every button loads a page anew, which asks first
 * while something is unsaved.
 */
export function AccessChangedBanner({
  change,
  projectSlug,
}: {
  change: AccessChange;
  /** The world's slug in this page's address. */
  projectSlug: string;
}) {
  const [text, label, go] = messageOf(change, projectSlug);
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-signal/60 bg-signal/10 px-4 py-2 text-sm"
    >
      <Lock className="size-4 shrink-0" />
      <p className="min-w-0 flex-1">{text}</p>
      <Button size="sm" variant="outline" onClick={go}>
        {label}
      </Button>
    </div>
  );
}

function messageOf(
  change: AccessChange,
  projectSlug: string,
): [text: string, label: string, go: () => void] {
  switch (change.kind) {
    case "ended":
      return [
        "You can't open this world any more. Copy anything you haven't saved before you leave.",
        "Your worlds",
        () => window.location.assign("/projects"),
      ];
    case "moved":
      return [
        "This world has a new address.",
        "Open it there",
        () =>
          window.location.assign(
            window.location.pathname.replace(
              `/projects/${encodeURIComponent(projectSlug)}`,
              `/projects/${encodeURIComponent(change.slug)}`,
            ) + window.location.search,
          ),
      ];
    case "changed":
      return [
        "What you can do in this world changed. Copy anything you haven't saved, then reload the page.",
        "Reload",
        () => window.location.reload(),
      ];
  }
}
