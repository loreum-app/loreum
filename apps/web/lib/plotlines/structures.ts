import { useEffect, useState } from "react";
import type {
  CreatePlotlineRequest,
  CreatePlotStructureRequest,
  Plotline,
  PlotStructure,
  PlotStructureListResponse,
  UpdatePlotStructureRequest,
} from "@loreum/types";
import { api, apiWithHistoryEntry, ApiError } from "@/lib/api";
import { useStoryboardNotices } from "@/components/storyboard/storyboard-notices";

const storyboardPath = (projectSlug: string) =>
  `/projects/${projectSlug}/storyboard`;

/** Creates a plotline, and returns it with its history entry. */
export function createPlotline(
  projectSlug: string,
  request: CreatePlotlineRequest,
): Promise<{ data: Plotline; historyEntryId: string | null }> {
  return apiWithHistoryEntry(`${storyboardPath(projectSlug)}/plotlines`, {
    method: "POST",
    body: JSON.stringify(request),
  });
}

export function savePlotlineAsStructure(
  projectSlug: string,
  request: CreatePlotStructureRequest,
): Promise<PlotStructure> {
  return api(`${storyboardPath(projectSlug)}/structures`, {
    method: "POST",
    body: JSON.stringify(request),
  });
}

export function updateStructure(
  projectSlug: string,
  id: string,
  request: UpdatePlotStructureRequest,
): Promise<PlotStructure> {
  return api(`${storyboardPath(projectSlug)}/structures/${id}`, {
    method: "PATCH",
    body: JSON.stringify(request),
  });
}

/** Deletes a structure, and returns the history entry that restores it. */
export async function deleteStructure(
  projectSlug: string,
  id: string,
): Promise<string | null> {
  const { historyEntryId } = await apiWithHistoryEntry<void>(
    `${storyboardPath(projectSlug)}/structures/${id}`,
    { method: "DELETE" },
  );
  return historyEntryId;
}

/** Pages in the workspace. */
export const newPlotlineHref = (projectSlug: string, structureId?: string) =>
  `${storyboardPath(projectSlug)}/new-plotline${
    structureId ? `?structure=${encodeURIComponent(structureId)}` : ""
  }`;

export const structuresHref = (projectSlug: string) =>
  `${storyboardPath(projectSlug)}/structures`;

export const plotlineHref = (projectSlug: string, plotlineSlug: string) =>
  `${storyboardPath(projectSlug)}/plotlines/${plotlineSlug}`;

/**
 * The world's own structures, by name; null until they load. Loads them again
 * after an undo offered on a storyboard page.
 */
export function useOwnStructures(projectSlug: string) {
  const { undone } = useStoryboardNotices();
  const [own, setOwn] = useState<PlotStructure[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let stale = false;
    api<PlotStructureListResponse>(`${storyboardPath(projectSlug)}/structures`)
      .then((list) => {
        if (stale) return;
        setOwn(list.own);
        setError(null);
      })
      .catch((err: unknown) => {
        if (stale) return;
        setError(
          err instanceof ApiError
            ? err.message
            : "Couldn't load this world's structures",
        );
      });
    return () => {
      stale = true;
    };
  }, [projectSlug, attempt, undone]);

  return {
    own,
    setOwn,
    error,
    retry: () => {
      setError(null);
      setAttempt((n) => n + 1);
    },
  };
}
