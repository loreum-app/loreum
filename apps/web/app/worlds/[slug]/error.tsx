"use client";

export default function WikiError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="flex min-h-[50vh] flex-col items-start justify-center gap-3">
      <p className="eyebrow text-muted-foreground">Error</p>
      <h1 className="text-3xl tracking-[-0.035em]">
        This page couldn&apos;t load
      </h1>
      <p role="alert" className="max-w-md text-sm text-muted-foreground">
        The wiki couldn&apos;t reach its data just now.
      </p>
      <button
        type="button"
        onClick={reset}
        className="text-sm font-medium underline decoration-signal decoration-2 underline-offset-4"
      >
        Try again
      </button>
    </div>
  );
}
