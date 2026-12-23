import type { WorkFormat } from "@loreum/types";
import { WorkFormat as PrismaWorkFormat } from "../../../generated/prisma/client";

/** Every format a work can have, as the REST and MCP inputs accept them. */
export const WORK_FORMATS = Object.values(
  PrismaWorkFormat,
) satisfies readonly WorkFormat[];
