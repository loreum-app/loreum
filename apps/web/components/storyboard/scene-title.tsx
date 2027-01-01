"use client";

import { useState } from "react";
import { useProject } from "@/lib/project-context";
import { labelled } from "@/lib/live/use-meanwhile";
import {
  EDIT_ON_HOVER,
  SectionEditButton,
  SectionForm,
} from "@/components/workspace/section-edit";
import { SmoothHeight } from "@/components/workspace/smooth-height";
import { TitleField } from "./scene-fields";
import type { OutlineScene } from "./scene-form";
import { splitOutlineDraft, useOutlineField } from "./scene-outline-fields";

const TITLE_WORDS = labelled({ title: "Title" });

/** The heading of the scene being written, edited in place. */
export function SceneTitle({
  scene,
  save,
}: {
  scene: OutlineScene;
  /** Saves an update of the scene, and shows the scene as saved. */
  save: (update: Record<string, unknown>) => Promise<void>;
}) {
  const { project } = useProject();
  useState(() => splitOutlineDraft(project.id, scene));
  const title = useOutlineField("title", {
    projectId: project.id,
    scene,
    words: TITLE_WORDS,
    save,
  });
  return (
    <SmoothHeight view={title.editing}>
      {title.editing ? (
        <SectionForm section={title}>
          <TitleField {...title.input} />
        </SectionForm>
      ) : (
        <div className="group/part flex items-start gap-2">
          <h1 className="min-w-0 text-[clamp(1.6rem,3vw,2.2rem)] leading-tight tracking-[-0.03em] wrap-anywhere">
            {scene.title ?? "Untitled scene"}
          </h1>
          <SectionEditButton
            section={title}
            label="title"
            empty={scene.title === null}
            className={`mt-1.5 ${EDIT_ON_HOVER}`}
          />
        </div>
      )}
    </SmoothHeight>
  );
}
