import {
  clearDraft,
  matchesShape,
  readDraft,
  readDraftOpened,
  sameValues,
  writeDraft,
} from "@/lib/drafts";
import type { ConflictWords } from "@/lib/live/use-meanwhile";
import {
  sectionDraftKey,
  useSectionEdit,
  type SectionEdit,
} from "@/components/workspace/section-edit";
import {
  sceneFormValues,
  sceneUpdateBody,
  upgradeSceneValues,
  type OutlineScene,
  type SceneFormValues,
} from "./scene-form";

/** What an author edits on the scene's page, one field at a time. */
export type OutlineField = Exclude<keyof SceneFormValues, "draftStatus">;

const FIELDS: OutlineField[] = [
  "title",
  "description",
  "cast",
  "locationSlugs",
  "plotlineSlugs",
  "timelineEventId",
  "styleNotes",
];

const fieldKey = (projectId: string, sceneId: string, field: OutlineField) =>
  sectionDraftKey(projectId, sceneId, `outline-${field}`);

/**
 * Up to 0.18.0 one form edited the whole outline and kept one draft. Gives
 * each field that the draft changed a draft of its own, so its editor opens
 * with it. Call before the first useOutlineField of the page.
 */
export function splitOutlineDraft(
  projectId: string,
  scene: OutlineScene,
): void {
  const key = sectionDraftKey(projectId, scene.id, "outline");
  const draft = readDraft(key);
  if (draft === undefined) return;
  const stored = sceneFormValues(scene);
  const typed = upgradeSceneValues(draft) as Partial<SceneFormValues> | null;
  const opened = upgradeSceneValues(
    readDraftOpened(key),
  ) as Partial<SceneFormValues> | null;
  for (const field of FIELDS) {
    const value = typed?.[field];
    if (!matchesShape(stored[field], value)) continue;
    const before = opened?.[field];
    const from = matchesShape(stored[field], before) ? before : stored[field];
    if (sameValues(value, from)) continue;
    const ownKey = fieldKey(projectId, scene.id, field);
    if (readDraft(ownKey) === undefined)
      writeDraft(ownKey, { [field]: value }, { [field]: from });
  }
  clearDraft(key);
}

/** One field of the form's values, under its own name. */
type Only<K extends OutlineField> = Pick<SceneFormValues, K>;

const only = <K extends OutlineField>(field: K, value: SceneFormValues[K]) =>
  ({ [field]: value }) as unknown as Only<K>;

export type OutlineFieldEdit<K extends OutlineField> = SectionEdit<Only<K>> & {
  /** For the field's input. */
  input: {
    id: string;
    value: SceneFormValues[K];
    onChange: (value: SceneFormValues[K]) => void;
  };
};

/** Editing one field of a scene's outline: its form saves only that field. */
export function useOutlineField<K extends OutlineField>(
  field: K,
  {
    projectId,
    scene,
    words,
    save,
  }: {
    projectId: string;
    scene: OutlineScene;
    words: ConflictWords;
    save: (update: Record<string, unknown>) => Promise<void>;
  },
): OutlineFieldEdit<K> {
  const section = useSectionEdit<Only<K>>({
    draftKey: fieldKey(projectId, scene.id, field),
    initial: only(field, sceneFormValues(scene)[field]),
    meanwhile: words,
    onSave: (values) => save(sceneUpdateBody(values)),
  });
  return {
    ...section,
    input: {
      id: `outline-${field}`,
      value: section.values[field],
      onChange: (value) => section.setValues(only(field, value)),
    },
  };
}
