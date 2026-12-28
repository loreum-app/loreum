"use client";

import { createContext, useContext } from "react";
import type { Project, WorldKind } from "@loreum/types";
import {
  membershipCanAuthor,
  playerCharacterIds,
  useMembership,
} from "@/lib/membership-context";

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

/** The open world, or null outside a world's workspace. */
export function useOpenProject(): Project | null {
  return useContext(ProjectContext)?.project ?? null;
}

/** The open world's type, or null outside a world's workspace. */
export function useWorldKind(): WorldKind | null {
  return useContext(ProjectContext)?.project.kind ?? null;
}

/**
 * Whether the signed-in person may create and edit the open world's records:
 * the world accepts writes (the owner's plan covers it), and they are its
 * owner or an active Author/GM who isn't viewing the world as a player.
 * Without a membership (collaboration is off) only the owner can open the
 * workspace, so they may. True outside a world's workspace, so shared
 * components can ask without a project layout.
 */
export function useCanAuthor(): boolean {
  const ctx = useContext(ProjectContext);
  const isAuthor = useIsAuthor();
  return isAuthor && (ctx === null || ctx.project.readOnlySince === null);
}

/**
 * Whether the signed-in person is one of the world's authors, also while the
 * world itself is read-only: they may still take their work out of it.
 */
export function useIsAuthor(): boolean {
  const ctx = useContext(ProjectContext);
  const membership = useMembership();
  if (ctx === null) return true;
  // A member over the owner's plan limits.
  if (ctx.viewerReadOnly === true) return false;
  return membership === null || membershipCanAuthor(membership);
}

/**
 * Whether the text editor offers to make secret sections: the person is an
 * author here, and the server has them turned on (SECRET_SECTIONS_ENABLED),
 * which it says on the project.
 */
export function useOffersSecretSections(): boolean {
  const ctx = useContext(ProjectContext);
  const canAuthor = useCanAuthor();
  return canAuthor && ctx?.project?.secretSectionsEnabled === true;
}

/**
 * Whether the texts of the open world's records are written together here,
 * and save by themselves: the server has it turned on (CO_EDITING_ENABLED),
 * and the person is an author. Everyone else has the form with Save.
 */
export function useWritesTogether(): boolean {
  const ctx = useContext(ProjectContext);
  const canAuthor = useCanAuthor();
  return canAuthor && ctx?.project?.coEditingEnabled === true;
}

/**
 * Whether a map offers to make its layers secret, by the same rule as secret
 * sections (MAP_LAYERS_ENABLED on the server).
 */
export function useOffersSecretMapLayers(): boolean {
  const ctx = useContext(ProjectContext);
  const canAuthor = useCanAuthor();
  return canAuthor && ctx?.project?.secretMapLayersEnabled === true;
}

/**
 * Whether the signed-in person may edit a character: an author may edit any,
 * and a player their assigned characters, in the parts the API accepts from
 * them. An author viewing the world as a player gets that player's answer,
 * and the API refuses to save. Nobody may in a read-only world. Matches canEditCharacter in lib/members.ts.
 */
export function useCanEditCharacter(characterId: string): boolean {
  const ctx = useContext(ProjectContext);
  const membership = useMembership();
  const canAuthor = useCanAuthor();
  if (canAuthor) return true;
  if (ctx === null || ctx.project.readOnlySince !== null) return false;
  return (
    membership !== null && playerCharacterIds(membership).includes(characterId)
  );
}

/**
 * Set by EditableWhen for one part of a record, such as the sections of a
 * character that its player may edit.
 */
const EditableOverrideContext = createContext<boolean | null>(null);

/**
 * Decides whether the edit controls inside it show, in place of the
 * world-wide rule in useCanAuthor. A character page uses it to let a player
 * edit the parts of their character the API accepts from them, and nests it
 * again with useCanAuthor's answer around the parts only authors edit.
 */
export function EditableWhen({
  editable,
  children,
}: {
  editable: boolean;
  children: React.ReactNode;
}) {
  return (
    <EditableOverrideContext.Provider value={editable}>
      {children}
    </EditableOverrideContext.Provider>
  );
}

/**
 * Whether edit controls are hidden here: the world is read-only (the owner's
 * plan covers fewer worlds than they have), the signed-in person is a player
 * or a member over the plan limits, or an author is viewing the world as a
 * player. The API refuses those writes. Create, edit, and delete controls
 * check this one flag; inside EditableWhen its `editable` decides instead.
 * The workspace's ReadOnlyWorldBanner explains a read-only world. False
 * outside a world's workspace, so shared components can ask without a
 * project layout.
 */
export function useWorldReadOnly(): boolean {
  const override = useContext(EditableOverrideContext);
  const canAuthor = useCanAuthor();
  if (override !== null) return !override;
  return !canAuthor;
}

/** Renders its children only while edit controls show (see useWorldReadOnly). */
export function WhenWritable({ children }: { children: React.ReactNode }) {
  return useWorldReadOnly() ? null : children;
}
