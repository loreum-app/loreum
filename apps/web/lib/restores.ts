"use client";

import { useCallback, useEffect, useState } from "react";
import type {
  HistoryRecord,
  RestoreChoices,
  RestoreFlag,
  RestoreHeading,
  RestoreReach,
  RestoreRecordList,
  WorldRestore,
} from "@loreum/types";
import { api, ApiError } from "@/lib/api";

/** What happens to a record, as the preview says it. */
export const HEADINGS: Record<RestoreHeading, string> = {
  back: "Comes back",
  away: "Goes away",
  changed: "Changes",
  moved: "Changes place",
  same: "Stays the same",
};

/** A record in a sentence or a list. */
export const nameOf = ({ kind, name }: HistoryRecord) =>
  name ? `${name} (${kind})` : kind;

/**
 * The moment of a restore, with the seconds, since several changes can be made
 * in a minute, and with the reader's time zone.
 */
export const formatMoment = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    timeZoneName: "short",
  });

const path = (slug: string, id?: string) =>
  `/projects/${slug}/restores${id ? `/${id}` : ""}`;

export const restorePage = (slug: string, id: string) =>
  `/projects/${slug}/history/restore/${id}`;

/**
 * How far back the world can be restored. Null when this server has restoring
 * turned off, or the person may not do it.
 */
export async function fetchRestoreReach(
  slug: string,
): Promise<RestoreReach | null> {
  try {
    return await api<RestoreReach>(`/projects/${slug}/restore/reach`);
  } catch (error) {
    if (error instanceof ApiError && [403, 404].includes(error.status)) {
      return null;
    }
    throw error;
  }
}

/** Starts the preview of a restore; nothing changes yet. */
export const startRestore = (
  slug: string,
  moment: { at: string } | { beforeEntryId: string },
) =>
  api<WorldRestore>(path(slug), {
    method: "POST",
    body: JSON.stringify(moment),
  });

export interface RestoreRecordFilter {
  heading?: RestoreHeading;
  flag?: RestoreFlag;
  q?: string;
  offset?: number;
}

export function fetchRestoreRecords(
  slug: string,
  id: string,
  { heading, flag, q, offset }: RestoreRecordFilter,
): Promise<RestoreRecordList> {
  const query = new URLSearchParams({
    ...(heading && { heading }),
    ...(flag && { flag }),
    ...(q && { q }),
    ...(offset && { offset: String(offset) }),
  });
  return api<RestoreRecordList>(`${path(slug, id)}/records?${query}`);
}

/** Whether a job works on the restore, so its page has to look again. */
const isBusy = ({ status }: WorldRestore) =>
  status === "planning" || status === "applying";

const POLL_MS = 1_500;

/** One restore, read again while a job works on it. */
export function useRestore(slug: string, id: string) {
  const [restore, setRestore] = useState<WorldRestore | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  /** A request that changes the restore is on its way. */
  const [sending, setSending] = useState(false);

  const reload = useCallback(
    () =>
      api<WorldRestore>(path(slug, id)).then(setRestore, (err: unknown) => {
        if (err instanceof ApiError && [403, 404].includes(err.status)) {
          setNotFound(true);
        } else setError("Couldn't load this restore.");
      }),
    [slug, id],
  );

  useEffect(() => {
    void reload();
  }, [reload]);

  const busy = restore !== null && isBusy(restore);
  useEffect(() => {
    if (!busy) return;
    const timer = window.setInterval(() => void reload(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [busy, reload]);

  const change = async (request: () => Promise<WorldRestore | void>) => {
    setSending(true);
    setError(null);
    try {
      const next = await request();
      if (next) setRestore(next);
      else await reload();
    } catch (err) {
      // Someone else may have gone on with it.
      await reload();
      setError(err instanceof ApiError ? err.message : "Couldn't do that.");
    } finally {
      setSending(false);
    }
  };

  return {
    restore,
    error,
    notFound,
    sending,
    choose: (choices: RestoreChoices) =>
      change(() =>
        api<WorldRestore>(path(slug, id), {
          method: "PATCH",
          body: JSON.stringify(choices),
        }),
      ),
    apply: (seen: string) =>
      change(() =>
        api<WorldRestore>(`${path(slug, id)}/apply`, {
          method: "POST",
          body: JSON.stringify({ seen }),
        }),
      ),
    cancel: () => change(() => api<void>(path(slug, id), { method: "DELETE" })),
  };
}
