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
