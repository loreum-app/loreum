"use client";

import { useWorldReadOnly } from "@/lib/project-context";
import { EmptyBox } from "./empty-box";

/**
 * An empty list of a world. How to start it, in the hint and the action, is
 * left out in a read-only world.
 */
export function EmptyList({
  hint,
  action,
  ...box
}: React.ComponentProps<typeof EmptyBox>) {
  const readOnly = useWorldReadOnly();
  return <EmptyBox {...box} {...(!readOnly && { hint, action })} />;
}
