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
      <Page>
        <h1>Restore this world</h1>
        <p className="mt-2 text-sm">
          This restore isn&apos;t there any more. You can start another one in{" "}
          {history}.
        </p>
      </Page>
    );
  }
  if (!restore) {
    return (
      <Page>
        <p role={error ? "alert" : "status"} className="text-sm">
          {error ?? "Loading..."}
        </p>
      </Page>
    );
  }

  const moment = formatMoment(restore.at);
  const { status, message } = restore;
  return (
    <Page>
      <h1>Restore to {moment}</h1>
      {restore.before && status !== "done" && (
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
          "Loreum is restoring the world. Nobody can change it until this is done."}
        {status === "done" && (
          <>
            The records of the world were restored to {moment}. Sharing,
            comments, notes, members and settings stayed as they were, and what
            was secret stayed secret. You can see what was restored, and undo
            it, in {history}.
          </>
        )}
        {status === "canceled" && (
          <>This restore was canceled, and nothing was changed. {history}</>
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
    </Page>
  );
}

function Page({ children }: { children: React.ReactNode }) {
  return <div className="mx-auto max-w-4xl px-4 py-10">{children}</div>;
}
