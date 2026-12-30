"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { Project, SharedWorld, WorldImport } from "@loreum/types";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { signUpPath } from "@/lib/return-to";
import { DocLink } from "@/components/docs/prose";
import { ImportList } from "@/components/imports/import-list";
import { UploadForm, type ImportWorld } from "@/components/imports/upload-form";
import { LoadFailure } from "@/components/load-failure";
import { PageContainer } from "@/components/page-container";
import { SessionLoading } from "@/components/session-loading";

/**
 * Uploads files to import (?world=<slug> chooses the world) and lists the
 * imports that are already there.
 */
export default function ImportPage() {
  return (
    <Suspense fallback={<Loading />}>
      <ImportStart />
    </Suspense>
  );
}

function Loading() {
  return (
    <div className="flex items-center justify-center py-24">
      <p className="text-muted-foreground">Loading...</p>
    </div>
  );
}

interface Loaded {
  imports: WorldImport[];
  worlds: ImportWorld[];
}

function ImportStart() {
  const { user, loading: authLoading } = useAuth();
  const router = useRouter();
  const requestedWorld = useSearchParams().get("world");
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failure, setFailure] = useState<"off" | "failed" | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      const query = requestedWorld
        ? `?world=${encodeURIComponent(requestedWorld)}`
        : "";
      router.replace(signUpPath(`/import${query}`));
      return;
    }
    Promise.all([
      api<WorldImport[]>("/me/imports"),
      api<Project[]>("/projects"),
      api<SharedWorld[]>("/memberships"),
    ])
      .then(([imports, own, shared]) => {
        setLoaded({
          imports,
          worlds: [
            ...own.filter(({ readOnlySince }) => readOnlySince === null),
            ...shared.filter(
              ({ role, status }) => role === "AUTHOR" && status === "ACTIVE",
            ),
          ].map(({ slug, name }) => ({ slug, name })),
        });
        setFailure(null);
      })
      .catch((error: unknown) =>
        // The API has no import routes while the feature is off.
        setFailure(
          error instanceof ApiError && error.status === 404 ? "off" : "failed",
        ),
      );
  }, [user, authLoading, router, requestedWorld, attempt]);

  if (failure === "failed") {
    return (
      <LoadFailure
        message="Couldn't load your imports."
        onRetry={() => setAttempt((count) => count + 1)}
      />
    );
  }
  if (failure === "off") {
    return (
      <p className="py-24 text-center text-sm text-muted-foreground">
        Importing files isn&apos;t turned on here.
      </p>
    );
  }
  if (authLoading || !user || !loaded) {
    return (
      <SessionLoading>
        <Loading />
      </SessionLoading>
    );
  }

  return (
    <PageContainer width="narrow">
      <h1>Import</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Bring in a spreadsheet, Markdown notes, or a World Anvil export. You see
        what Loreum made of the files, and can change it, before anything is
        saved. <DocLink href="/docs/import">How importing works</DocLink>
      </p>
      <ImportList
        imports={loaded.imports}
        onRemoved={(id) =>
          setLoaded({
            ...loaded,
            imports: loaded.imports.filter((one) => one.id !== id),
          })
        }
      />
      <UploadForm
        worlds={loaded.worlds}
        requestedWorld={requestedWorld}
        onUploaded={({ id }) => router.push(`/import/${id}`)}
      />
    </PageContainer>
  );
}
