import { countWords } from "@loreum/references";
import { updateRecordRow, type LedgerModel, type Tx } from "./record-snapshot";

/**
 * Writes whole texts of a record's own row, and what is worked out from
 * them: a scene's word count. Restoring a version and saving a text that is
 * edited together both write through it. The caller holds the record's lock,
 * has saved the texts' secret sections, and records the change.
 */
export async function writeRecordTexts(
  tx: Tx,
  model: LedgerModel,
  id: string,
  texts: Readonly<Record<string, string | null>>,
): Promise<void> {
  const data: Record<string, unknown> = { ...texts };
  if (model === "Scene" && "content" in texts) {
    data.wordCount = countWords(texts.content ?? "");
  }
  // The one text that isn't nullable.
  if (model === "LoreArticle" && texts.content === null) data.content = "";
  await updateRecordRow(tx, model, id, data);
}
