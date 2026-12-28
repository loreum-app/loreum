"use client";

import { useRef, useState } from "react";
import type { Project } from "@loreum/types";
import { api, ApiError } from "@/lib/api";
import { useProject } from "@/lib/project-context";

/** Project settings that save on change, with no history entry and no undo. */
export type PlainProjectSetting =
  | "usePronouns"
  | "theme"
  | "kind"
  | "playersSeePartySheets"
  | "playersSeeNpcSheets"
  | "playersSeeStoryboard";

/**
 * Saves one plain project setting as soon as it changes. `save` sends only
 * that setting, copies the saved value of that one setting into the project
 * the layout holds, and resolves true. Copying one field keeps a slower
 * response for another setting from undoing this one. It resolves false, without sending, while an earlier save is still in
 * flight, and false after a failure, which it describes in `error`.
 */
export function usePlainProjectSetting<K extends PlainProjectSetting>(
  key: K,
): {
  save(value: Project[K]): Promise<boolean>;
  saving: boolean;
  error: string | null;
} {
  const { project, setProject } = useProject();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // React applies state updates on the next render, so two calls in one event
  // would both read `saving` as false. The ref records the save at once.
  const inFlight = useRef(false);

  const save = async (value: Project[K]): Promise<boolean> => {
    if (inFlight.current) return false;
    inFlight.current = true;
    setSaving(true);
    setError(null);
    try {
      const updated = await api<Project>(`/projects/${project.slug}`, {
        method: "PATCH",
        body: JSON.stringify({ [key]: value }),
      });
      setProject((current) => ({ ...current, [key]: updated[key] }));
      return true;
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Couldn't save the setting.",
      );
      return false;
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  };

  return { save, saving, error };
}
