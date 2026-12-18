"use client";

import { createContext, useContext } from "react";
import type { Project } from "@loreum/types";

interface ProjectContextValue {
  project: Project;
  /**
   * Replaces the project, or updates it from the current one. Use the updater
   * form when a response carries only some fields that are still current, so
   * a slower response can't overwrite a newer one's fields.
   */
  setProject: (update: Project | ((current: Project) => Project)) => void;
  /**
   * The signed-in person can read the world but not change it: a member
   * the owner's plan made read-only.
   */
  viewerReadOnly?: boolean;
}

const ProjectContext = createContext<ProjectContextValue | null>(null);

export const ProjectProvider = ProjectContext.Provider;

export function useProject(): ProjectContextValue {
  const ctx = useContext(ProjectContext);
  if (!ctx) {
    throw new Error("useProject must be used within a project layout");
  }
  return ctx;
}

/**
 * Whether the open world is read-only for the signed-in person: the owner's
 * plan covers fewer worlds than they have, or fewer members, and the API
 * refuses their writes. Create, edit, and delete controls check this one
 * flag and are hidden while it is set; the workspace's banners explain why.
 * False outside a world's workspace, so shared components can ask without
 * a project layout.
 */
export function useWorldReadOnly(): boolean {
  const ctx = useContext(ProjectContext);
  return (
    ctx !== null &&
    (ctx.project.readOnlySince !== null || ctx.viewerReadOnly === true)
  );
}

/** Renders its children only while the open world accepts writes. */
export function WhenWritable({ children }: { children: React.ReactNode }) {
  return useWorldReadOnly() ? null : children;
}
