"use client";

import Link from "next/link";
import { RestorePreview } from "@/components/restore/restore-preview";
import { useBreadcrumbLabel } from "@/lib/breadcrumb-labels";
import { formatMoment, useRestore } from "@/lib/restores";
import { useRouteParams } from "@/lib/use-route-params";

export default function RestorePage() {
  const { slug, id } = useRouteParams<{ slug: string; id: string }>();
  const work = useRestore(slug, id);
  const { restore, error, notFound } = work;
  useBreadcrumbLabel(restore ? "Restore" : undefined);
  const history = (
    <Link href={`/projects/${slug}/history`} className="underline">
      Change History
    </Link>
  );

  if (notFound) {
    return (
      <>
        <h1>Restore this world</h1>
        <p className="mt-2 text-sm">
          This restore isn&apos;t there any more. You can start another one in{" "}
          {history}.
        </p>
      </>
    );
  }
  if (!restore) {
    return (
      <>
        <p role={error ? "alert" : "status"} className="text-sm">
          {error ?? "Loading..."}
        </p>
      </>
    );
  }

  const moment = formatMoment(restore.at);
  const { status, message, undoes } = restore;
  return (
    <>
      <h1>
        {undoes
          ? `Undo the restore to ${formatMoment(undoes)}`
          : `Restore to ${moment}`}
      </h1>
      {undoes && status !== "done" && (
        <p className="mt-1 text-sm text-muted-foreground">
          Your world goes back to how it was before that restore.
        </p>
      )}
      {!undoes && restore.before && status !== "done" && (
        <p className="mt-1 text-sm break-words text-muted-foreground">
          The next change after this time was: {restore.before}
        </p>
      )}
      {(message ?? error) && (
        <p role="alert" className="mt-4 rounded-md border px-3 py-2 text-sm">
          {[error, message].filter(Boolean).join(" ")}
        </p>
      )}
      <div role="status" className="mt-6 text-sm">
        {status === "planning" && "Loreum is working out what would change..."}
        {status === "applying" &&
          (undoes
            ? "Loreum is undoing the restore. Nobody can change the world until this is done."
            : "Loreum is restoring the world. Nobody can change it until this is done.")}
        {status === "done" && (
          <>
            {undoes
              ? "The restore is undone. You can restore again in "
              : `Your world is back to ${moment}. You can undo this in `}
            {history}.
          </>
        )}
        {status === "canceled" && (
          <>This was canceled, and nothing was changed. {history}</>
        )}
        {status === "failed" && <>You can choose another time in {history}.</>}
      </div>
      {status === "ready" && restore.preview && (
        <RestorePreview
          projectSlug={slug}
          restore={restore}
          preview={restore.preview}
          work={work}
        />
      )}
    </>
  );
}
