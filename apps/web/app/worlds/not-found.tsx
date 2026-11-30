import Link from "next/link";

export default function WorldNotFound() {
  return (
    <div className="mx-auto flex min-h-[60vh] max-w-7xl flex-col items-center justify-center gap-3 px-4 text-center">
      <h1 className="text-3xl tracking-[-0.035em]">World not found</h1>
      <p className="max-w-sm text-sm text-muted-foreground">
        This world doesn&apos;t exist, or its owner hasn&apos;t made it public.
      </p>
      <Link
        href="/worlds"
        className="text-sm font-medium underline decoration-signal decoration-2 underline-offset-4"
      >
        Explore public worlds
      </Link>
    </div>
  );
}
