"use client";

import { useState } from "react";
import Link from "next/link";
import { Copy, Download } from "lucide-react";
import { Button, buttonVariants } from "@loreum/ui/button";
import { ApiError, downloadFile } from "@/lib/api";
import {
  connectedAppInstructions,
  spreadsheetInstructions,
} from "@/lib/import-instructions";
import { CopyButton } from "@/components/copy-button";
import { DocLink } from "@/components/docs/prose";
import type { ImportWorld } from "@/components/imports/upload-form";

/**
 * Two ways to bring in notes that Loreum can't read itself, both with an AI
 * app of the person's own. `world` is null for a new world.
 */
export function OtherFormats({ world }: { world: ImportWorld | null }) {
  const [outcome, setOutcome] = useState("");
  return (
    <section aria-labelledby="other-formats" className="mt-12 border-t pt-8">
      <h2 id="other-formats" className="text-lg font-medium">
        Have your notes in another format?
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Loreum can&apos;t read Word files, Google Docs, or plain text. An AI app
        that you use can bring them in for you.
      </p>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <Route title="Use your AI app" recommended>
          <p>
            Connect an app such as Claude or ChatGPT to your world. It reads
            your notes, shows you a plan, and adds the records for you.
          </p>
          <p>
            It can add relationships, timeline events, and quests too. It can
            add a map only if it can send Loreum the picture.
          </p>
          <p>
            The app saves as it goes. In your world&apos;s History, you can undo
            its changes one batch at a time.
          </p>
          {world ? (
            <>
              <div className="flex flex-wrap gap-2 pt-1">
                <Link
                  href={`/projects/${world.slug}/settings#connect-ai`}
                  className={buttonVariants({ variant: "outline" })}
                >
                  Connect an app
                </Link>
                <CopyButton
                  label="Copy instructions"
                  icon={Copy}
                  onOutcome={setOutcome}
                >
                  {() => connectedAppInstructions(world)}
                </CopyButton>
              </div>
              <p>
                Connect the app to {world.name} with read and write access. Then
                give it the instructions and your notes.{" "}
                <DocLink href="/docs/mcp">How to connect</DocLink>
              </p>
              <Instructions text={connectedAppInstructions(world)} />
            </>
          ) : (
            <>
              <p className="text-foreground">
                An app can only connect to a world that exists. Create the world
                first, then choose it above.
              </p>
              <Link
                href="/projects/new"
                className={buttonVariants({ variant: "outline" })}
              >
                Create a world
              </Link>
            </>
          )}
        </Route>
        <Route title="Use a spreadsheet">
          <p>
            Give the blank spreadsheet and your notes to any AI chat that can
            make files, or fill it in yourself. Then upload it above.
          </p>
          <p>
            You can check everything before it is saved. A spreadsheet
            can&apos;t bring in relationships, timeline events, or maps.
          </p>
          <div className="flex flex-wrap gap-2 pt-1">
            <DownloadTemplate world={world} />
            <CopyButton
              label="Copy instructions"
              icon={Copy}
              onOutcome={setOutcome}
            >
              {() => spreadsheetInstructions(world)}
            </CopyButton>
          </div>
          <p>
            {world
              ? `The file has the types and fields of ${world.name}.`
              : "The file has sheets for characters, locations, organizations, and lore."}
          </p>
          <Instructions text={spreadsheetInstructions(world)} />
        </Route>
      </div>
      <p role="status" className="sr-only">
        {outcome}
      </p>
    </section>
  );
}

function Route({
  title,
  recommended = false,
  children,
}: {
  title: string;
  recommended?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="min-w-0 space-y-3 rounded-lg border bg-card p-4 text-sm text-muted-foreground">
      <h3 className="flex flex-wrap items-center gap-2 text-sm font-medium text-foreground">
        {title}
        {recommended && (
          <span className="rounded bg-muted px-1.5 py-0.5 text-xs font-normal">
            Recommended
          </span>
        )}
      </h3>
      {children}
    </div>
  );
}

/** The text that is copied, to read first or to select where copying fails. */
function Instructions({ text }: { text: string }) {
  return (
    <details>
      <summary className="cursor-pointer rounded-sm outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50">
        Read the instructions
      </summary>
      <pre
        tabIndex={0}
        aria-label="Instructions"
        className="mt-2 max-h-64 overflow-y-auto rounded-md border bg-muted p-3 font-sans text-xs whitespace-pre-wrap text-foreground"
      >
        {text}
      </pre>
    </details>
  );
}

function DownloadTemplate({ world }: { world: ImportWorld | null }) {
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const download = async () => {
    setDownloading(true);
    setError(null);
    try {
      const query = world
        ? `?projectSlug=${encodeURIComponent(world.slug)}`
        : "";
      await downloadFile(`/me/imports/template${query}`, "loreum-import.xlsx");
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Couldn't download the spreadsheet. Check your connection and try again.",
      );
    } finally {
      setDownloading(false);
    }
  };
  return (
    <>
      <Button variant="outline" onClick={download} disabled={downloading}>
        <Download aria-hidden />
        {downloading ? "Downloading..." : "Download blank spreadsheet"}
      </Button>
      {error && (
        <p role="alert" className="w-full text-destructive">
          {error}
        </p>
      )}
    </>
  );
}
