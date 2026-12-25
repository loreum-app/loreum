"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { WorldImport } from "@loreum/types";
import { Button, buttonVariants } from "@loreum/ui/button";
import { useAuth } from "@/lib/auth-context";
import { IMPORT_SOURCES, timeLeftLabel, useImport } from "@/lib/imports";
import { useRouteParams } from "@/lib/use-route-params";
import {
  filesLabel,
  RemoveImportDialog,
} from "@/components/imports/import-list";
import { ImportOutcome } from "@/components/imports/import-outcome";
import { ImportReviewForm } from "@/components/imports/import-review-form";
import { LoadFailure } from "@/components/load-failure";
import { SessionLoading } from "@/components/session-loading";

export default function ImportDetailPage() {
  const { importId } = useRouteParams<{ importId: string }>();
  const { user, loading } = useAuth();
  const router = useRouter();
  useEffect(() => {
    if (!loading && !user) router.replace("/auth/signin");
  }, [loading, user, router]);

  if (loading || !user) return <SessionLoading>{null}</SessionLoading>;
  return <ImportSteps key={importId} id={importId} />;
}

/** One import: reading, the review, saving, and the result. */
function ImportSteps({ id }: { id: string }) {
  const router = useRouter();
  const work = useImport(id);
  const [removing, setRemoving] = useState<WorldImport | null>(null);
  const { data, error } = work;
  const state = data?.state;
  // Each step starts at the top; the button for it is far down the review.
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [state]);

  if (work.notFound) {
    return (
      <div className="py-24 text-center text-sm text-muted-foreground">
        <p>This import doesn&apos;t exist any more.</p>
        <Link
          href="/import"
          className={buttonVariants({ variant: "outline", className: "mt-4" })}
        >
          Start a new one
        </Link>
      </div>
    );
  }
  if (!data) {
    return error ? (
      <LoadFailure message={error} onRetry={() => void work.reload()} />
    ) : null;
  }

  return (
    <div className="mx-auto max-w-5xl px-4 py-10">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="break-words">{filesLabel(data)}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {data.source && `${IMPORT_SOURCES[data.source]}, going `}
            {data.source ? "into " : "Going into "}
            {data.world ? (
              <Link
                href={`/projects/${data.world.slug}`}
                className="underline underline-offset-4 hover:text-foreground"
              >
                {data.world.name}
              </Link>
            ) : (
              <>a new world called {data.newWorldName}</>
            )}
          </p>
        </div>
        {data.state !== "SAVING" && data.state !== "DONE" && (
          <Button variant="outline" onClick={() => setRemoving(data)}>
            Cancel import
          </Button>
        )}
      </div>

      {(error ?? data.error) && (
        <p
          role="alert"
          className="mt-6 rounded-lg border border-destructive/50 bg-destructive/10 p-4 text-sm"
        >
          {error ?? data.error}
        </p>
      )}

      {data.state === "READING" && (
        <Progress
          title="Reading the files"
          note="You can leave this page. The import waits for you."
        />
      )}
      {data.state === "SAVING" && (
        <Progress
          title="Saving"
          done={data.progress.done}
          total={data.progress.total}
          secondsLeft={data.progress.secondsLeft}
          note="You can leave this page. Saving goes on without it."
        />
      )}
      {data.state === "FAILED" && (
        <Link href="/import" className={buttonVariants({ className: "mt-6" })}>
          Choose other files
        </Link>
      )}
      {data.state !== "SAVING" &&
        data.result &&
        data.result.parts.length > 0 && <ImportOutcome data={data} />}
      {data.state === "READY" && data.review && (
        <ImportReviewForm data={data} review={data.review} work={work} />
      )}

      <RemoveImportDialog
        removing={removing}
        onClose={() => setRemoving(null)}
        onRemoved={() => router.push("/import")}
      />
    </div>
  );
}

function Progress({
  title,
  note,
  done = 0,
  total = 0,
  secondsLeft = null,
}: {
  title: string;
  note: string;
  done?: number;
  total?: number;
  secondsLeft?: number | null;
}) {
  return (
    <div role="status" className="mt-10 space-y-3">
      <p className="text-sm font-medium">
        {title}
        {total > 0 &&
          `: ${done.toLocaleString("en")} of ${total.toLocaleString("en")}`}
        {secondsLeft === null ? "..." : `, ${timeLeftLabel(secondsLeft)}`}
      </p>
      <progress
        aria-label={title}
        className="h-2 w-full max-w-md"
        // Without a value the browser shows that work goes on.
        {...(total > 0 && { value: done, max: total })}
      />
      <p className="text-sm text-muted-foreground">{note}</p>
    </div>
  );
}
