"use client";

import { useEffect, useId, useState } from "react";
import Link from "next/link";
import type { RestoreReach } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import { useMembership } from "@/lib/membership-context";
import { useCanAuthor } from "@/lib/project-context";
import { fetchRestoreReach, restorePage } from "@/lib/restores";
import { formatHistoryDate } from "./history-entry";

/**
 * Lets an admin choose a time to restore the world to. Shows nothing to
 * anyone else, and while the server has restoring turned off.
 */
export function RestoreWorldPanel({
  projectSlug,
  onChoose,
  starting,
}: {
  projectSlug: string;
  /** Gets the chosen time as an ISO string. */
  onChoose: (at: string) => void;
  starting: boolean;
}) {
  const inputId = useId();
  const membership = useMembership();
  const mayRestore = useCanAuthor() && membership?.isAdmin !== false;
  const [reach, setReach] = useState<RestoreReach | null>(null);
  const [at, setAt] = useState("");

  useEffect(() => {
    if (!mayRestore) return;
    let stale = false;
    // Without an answer the page is the history alone.
    fetchRestoreReach(projectSlug).then(
      (found) => !stale && setReach(found),
      () => {},
    );
    return () => {
      stale = true;
    };
  }, [projectSlug, mayRestore]);

  if (!mayRestore || !reach?.since) return null;
  return (
    <section className="mb-6 rounded-lg border px-4 py-3">
      <h2 className="text-base">Restore this world</h2>
      {reach.openRestoreId ? (
        <p className="mt-1 text-sm">
          A restore is open.{" "}
          <Link
            href={restorePage(projectSlug, reach.openRestoreId)}
            className="underline"
          >
            Go on with it
          </Link>
        </p>
      ) : (
        <>
          <p className="mt-1 text-sm text-muted-foreground">
            You can take the whole world back to any time since{" "}
            {formatHistoryDate(reach.since)}. You see everything that would
            change before you confirm.
            {reach.limitedBy === "incomplete" &&
              " Earlier changes were recorded without all that a restore needs."}
          </p>
          <form
            className="mt-3 flex flex-wrap items-end gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              onChoose(new Date(at).toISOString());
            }}
          >
            <div>
              <Label htmlFor={inputId} className="mb-1">
                Date and time
              </Label>
              <Input
                id={inputId}
                type="datetime-local"
                required
                min={localTime(reach.since)}
                value={at}
                onChange={(event) => setAt(event.target.value)}
              />
            </div>
            <Button type="submit" variant="outline" disabled={!at || starting}>
              {starting ? "Starting..." : "Preview"}
            </Button>
          </form>
        </>
      )}
    </section>
  );
}

/**
 * A time as the date and time input takes it, in the person's own time zone.
 * The input knows whole minutes, so it is the next one.
 */
function localTime(iso: string): string {
  const time = new Date(Math.ceil(Date.parse(iso) / 60_000) * 60_000);
  const two = (part: number) => String(part).padStart(2, "0");
  return `${time.getFullYear()}-${two(time.getMonth() + 1)}-${two(time.getDate())}T${two(time.getHours())}:${two(time.getMinutes())}`;
}
