"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { FullExportAllowance } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Checkbox } from "@loreum/ui/checkbox";
import { api, ApiError, downloadFile } from "@/lib/api";
import { useProject } from "@/lib/project-context";

type Format = "json" | "markdown" | "game-data";

/** Downloads of the whole world, for people with admin rights. */
export function ExportPanel() {
  const { project } = useProject();
  const base = `/projects/${project.slug}/export`;
  const [allowance, setAllowance] = useState<FullExportAllowance | null>(null);
  const [withSecrets, setWithSecrets] = useState(true);
  const [preparing, setPreparing] = useState<Format | null>(null);
  const [failure, setFailure] = useState<{
    format: Format;
    message: string;
  } | null>(null);
  // Bumped after each JSON download, which uses the day's allowance.
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let current = true;
    api<FullExportAllowance>(`${base}/allowance`)
      .then((answer) => {
        if (current) setAllowance(answer);
      })
      .catch(() => {
        // The download itself says why when it isn't allowed.
        if (current) setAllowance(null);
      });
    return () => {
      current = false;
    };
  }, [base, version]);

  const download = async (format: Format, path: string, filename: string) => {
    setPreparing(format);
    setFailure(null);
    try {
      await downloadFile(path, filename);
    } catch (err: unknown) {
      setFailure({
        format,
        message:
          err instanceof ApiError
            ? err.message
            : "The download stopped before it finished. Try again.",
      });
    } finally {
      setPreparing(null);
      if (format === "json") setVersion((v) => v + 1);
    }
  };

  const button = (format: Format, label: string, onClick: () => void) => (
    <Button
      variant="outline"
      className="shrink-0"
      disabled={
        preparing !== null ||
        (format === "json" && allowance?.state === "refused")
      }
      onClick={onClick}
    >
      {preparing === format ? "Preparing..." : label}
    </Button>
  );
  const error = (format: Format) =>
    failure?.format === format && (
      <p role="alert" className="text-sm text-destructive">
        {failure.message}
      </p>
    );

  return (
    <section id="export" className="scroll-mt-20 space-y-4">
      <div>
        <h2 className="text-lg font-semibold">Export</h2>
        <p className="text-sm text-muted-foreground">
          Exports contain this world&apos;s secrets, so check who you share them
          with. You can leave secrets out of game data.
        </p>
      </div>
      <div className="divide-y rounded-lg border">
        <div className="space-y-2 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1 basis-64">
              <h3 className="text-base font-medium">Whole world</h3>
              <p className="text-sm text-muted-foreground">
                Everything in one JSON file, for a backup. Images are listed
                with links to download them. Once a day.
              </p>
            </div>
            {button("json", "Download JSON", () =>
              download("json", base, `${project.slug}-export.json`),
            )}
          </div>
          {allowance?.state === "refused" && allowance.nextAllowedAt && (
            <p className="text-sm">
              Available again{" "}
              {new Date(allowance.nextAllowedAt).toLocaleString(undefined, {
                dateStyle: "medium",
                timeStyle: "short",
              })}
            </p>
          )}
          {error("json")}
        </div>
        <div className="space-y-2 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1 basis-64">
              <h3 className="text-base font-medium">Readable files</h3>
              <p className="text-sm text-muted-foreground">
                A Markdown file for each character, article, chapter, quest, and
                more, in a ZIP file.
              </p>
            </div>
            {button("markdown", "Download Markdown", () =>
              download(
                "markdown",
                `${base}/markdown`,
                `${project.slug}-markdown.zip`,
              ),
            )}
          </div>
          {error("markdown")}
        </div>
        <div className="space-y-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1 basis-64">
              <h3 className="text-base font-medium">Game data</h3>
              <p className="text-sm text-muted-foreground">
                Quests, conversations, and stat sheets as tables for Unreal
                Engine, Unity, Godot, or your own engine.{" "}
                <Link
                  href="/docs/export#game-data"
                  className="font-medium text-foreground underline decoration-signal decoration-2 underline-offset-4"
                >
                  How to import them
                </Link>
              </p>
            </div>
            {button("game-data", "Download game data", () =>
              download(
                "game-data",
                `${base}/game-data?secrets=${withSecrets ? "include" : "omit"}`,
                `${project.slug}-game-data.zip`,
              ),
            )}
          </div>
          <label className="flex w-fit cursor-pointer items-center gap-2 text-sm">
            <Checkbox checked={withSecrets} onCheckedChange={setWithSecrets} />
            Include secrets and notes
          </label>
          {error("game-data")}
        </div>
      </div>
    </section>
  );
}
