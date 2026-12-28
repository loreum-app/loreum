import { api } from "@/lib/api";
import type { CreateRequest } from "./record";

/** The texts a request sends that a saved record gives back unchanged. */
const TEXTS = ["summary", "description", "secrets", "notes", "content"];

/**
 * The address of the record a request made, for when its answer was lost: the
 * one with the same name and the same texts. Null when there is none, so the
 * request can be sent again without making a second one.
 */
export async function findSaved({
  path,
  body,
}: CreateRequest): Promise<{ slug: string } | null> {
  const sent = body as unknown as Record<string, unknown>;
  const name = String(sent.name ?? sent.title);
  const named = await api<{ slug: string; name?: string; title?: string }[]>(
    `${path}?q=${encodeURIComponent(name)}`,
  );
  for (const { slug, ...row } of named) {
    if ((row.name ?? row.title) !== name) continue;
    const saved = await api<Record<string, unknown>>(
      `${path}/${encodeURIComponent(slug)}`,
    );
    if (TEXTS.every((key) => (saved[key] || "") === (sent[key] || ""))) {
      return { slug };
    }
  }
  return null;
}
