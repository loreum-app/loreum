"use client";

import { useState } from "react";
import type { ProjectTheme } from "@loreum/types";
import { useProject, useWorldReadOnly } from "@/lib/project-context";
import { usePlainProjectSetting } from "@/lib/use-plain-project-setting";
import { ThemePicker } from "@/components/theme-picker";

/**
 * The world's theme, saved as soon as the owner picks one. The picker shows
 * the new choice at once and returns to the saved theme if saving fails.
 */
export function ProjectThemePanel() {
  const { project } = useProject();
  const readOnly = useWorldReadOnly();
  const setting = usePlainProjectSetting("theme");
  // The choice being saved; null shows the project's saved theme.
  const [pending, setPending] = useState<ProjectTheme | null>(null);

  const choose = async (theme: ProjectTheme) => {
    setPending(theme);
    await setting.save(theme);
    setPending(null);
  };

  return (
    <section className="space-y-4">
      <div>
        <h2 id="project-theme-heading" className="text-lg font-semibold">
          Theme
        </h2>
        <p className="text-sm text-muted-foreground">
          How this world looks in the workspace and on its public wiki. Changing
          it is not recorded in history.
        </p>
      </div>
      <ThemePicker
        aria-labelledby="project-theme-heading"
        value={pending ?? project.theme}
        onChange={(theme) => void choose(theme)}
        disabled={readOnly || setting.saving}
      />
      {setting.error && (
        <p role="alert" className="text-sm text-destructive">
          {setting.error}
        </p>
      )}
    </section>
  );
}
