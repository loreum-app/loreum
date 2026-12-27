"use client";

import { useEffect, useState } from "react";
import { Button } from "@loreum/ui/button";
import { useClosesForOthers } from "@/lib/live/open-sections";
import type { TextTogetherProps } from "./text-together";

type TextTogether = React.ComponentType<TextTogetherProps>;

/**
 * TextTogether, loaded when a text is first opened: it brings Yjs, which the
 * other pages don't need. A download that fails, as when the browser is
 * offline, can be tried again.
 */
export function TogetherLoader(props: TextTogetherProps) {
  const [loaded, setLoaded] = useState<{ component: TextTogether } | null>(
    null,
  );
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let stale = false;
    import("./text-together").then(
      ({ TextTogether }) => {
        if (!stale) setLoaded({ component: TextTogether });
      },
      () => {
        if (!stale) setFailed(true);
      },
    );
    return () => {
      stale = true;
    };
  }, [attempt]);

  const { onDone, holdsEarlierChanges } = props;
  useClosesForOthers(!loaded && !!onDone && !holdsEarlierChanges, () =>
    onDone?.("another-section"),
  );

  if (loaded) return <loaded.component {...props} />;
  return (
    <div className="flex min-h-24 flex-wrap items-center justify-between gap-3 rounded-lg border px-3 py-2 text-sm text-muted-foreground">
      <span role="status">
        {failed ? "The editor couldn't be loaded." : "Opening the text..."}
      </span>
      {failed && (
        <span className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setFailed(false);
              setAttempt((n) => n + 1);
            }}
          >
            Try again
          </Button>
          <Button size="sm" variant="ghost" onClick={() => props.onUseForm()}>
            Write without live editing
          </Button>
        </span>
      )}
    </div>
  );
}
