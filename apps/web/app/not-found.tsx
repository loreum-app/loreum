import Link from "next/link";
import { SignalDot } from "@/components/signal-panel";
import { primaryCta, secondaryCta } from "@/components/landing/cta-styles";

export default function NotFound() {
  return (
    <div className="relative isolate mx-auto flex min-h-[70vh] max-w-7xl flex-col justify-center px-4 py-24 sm:px-6">
      <div
        aria-hidden
        className="pointer-events-none absolute left-1/2 top-1/3 -z-10 size-[28rem] -translate-x-1/2 rounded-full bg-signal opacity-[0.12] blur-3xl"
      />
      <p className="eyebrow flex items-center gap-2.5 text-muted-foreground">
        <SignalDot />
        Error 404
      </p>
      <h1 className="mt-5 text-[clamp(2.5rem,6vw,4.5rem)] leading-[1.02] tracking-[-0.04em]">
        This page isn&apos;t <span className="text-signal">on the map.</span>
      </h1>
      <p className="mt-5 max-w-xl text-lg leading-relaxed text-muted-foreground">
        The page you&apos;re looking for doesn&apos;t exist or has moved.
      </p>
      <div className="mt-9 flex flex-wrap gap-3">
        <Link href="/" className={primaryCta}>
          Go home
        </Link>
        <Link href="/worlds" className={secondaryCta}>
          Explore worlds
        </Link>
      </div>
    </div>
  );
}
