import type { SceneDraftStatus as PrismaSceneDraftStatus } from "../../../generated/prisma/client";

export const SCENE_DRAFT_STATUSES = [
  "outline",
  "drafting",
  "revising",
  "final",
] as const satisfies readonly PrismaSceneDraftStatus[];

export type SceneDraftStatus = (typeof SCENE_DRAFT_STATUSES)[number];
