import type { WorldCreditKind } from "../profiles";

export type ProjectVisibility = "PRIVATE" | "PUBLIC" | "UNLISTED";

export interface Project {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  visibility: ProjectVisibility;
  ownerId: string;
  creditKind: WorldCreditKind;
  creditName: string | null;
  creditUrl: string | null;
  createdAt: string;
  updatedAt: string;
}
