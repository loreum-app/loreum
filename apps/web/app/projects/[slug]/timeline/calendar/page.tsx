"use client";

import { useCallback, useEffect, useState } from "react";
import { CalendarEditor } from "@/components/calendar-editor/calendar-editor";
import { CalendarPreview } from "@/components/calendar-editor/calendar-preview";
import { LoadFailure } from "@/components/load-failure";
import { ListHeader } from "@/components/workspace/entity-list";
import { api, ApiError } from "@/lib/api";
import { useProject, useWorldReadOnly } from "@/lib/project-context";
import { chartCalendar } from "@/lib/timeline-chart/calendar";
import type { TimelineConfig } from "@/lib/timeline-dates";

/** The months, weeks, seasons, and moons that a world's dates are written in. */
export default function CalendarPage() {
  const { project } = useProject();
  const readOnly = useWorldReadOnly();
  const [config, setConfig] = useState<TimelineConfig | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(
    () =>
      api<TimelineConfig>(`/projects/${project.slug}/timeline-config`).then(
        (loaded) => {
          setConfig(loaded);
          setLoadError(null);
        },
        (err: unknown) =>
          setLoadError(
            err instanceof ApiError
              ? err.message
              : "Couldn't load the calendar",
          ),
      ),
    [project.slug],
  );
  useEffect(() => {
    void load();
  }, [load]);

  if (loadError) {
    return <LoadFailure message={loadError} onRetry={() => void load()} />;
  }
  if (!config) {
    return (
      <div className="flex items-center justify-center py-24">
        <p className="text-muted-foreground">Loading...</p>
      </div>
    );
  }
  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
      <ListHeader
        eyebrow="Timeline"
        title="Calendar"
        description="The months, weeks, seasons, and moons of your world. Dates everywhere in it are written in them."
      />
      <div className="mt-8">
        {!readOnly ? (
          <CalendarEditor
            projectId={project.id}
            projectSlug={project.slug}
            config={config}
            onSaved={setConfig}
          />
        ) : config.timelineCalendar ? (
          <div className="max-w-md">
            <CalendarPreview
              calendar={chartCalendar(config)}
              year={Math.floor(config.timelineStart ?? 1)}
            />
          </div>
        ) : (
          <p className="text-muted-foreground">
            This world has no calendar of its own.
          </p>
        )}
      </div>
    </div>
  );
}
