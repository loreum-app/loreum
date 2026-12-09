import Image from "next/image";
import { SignalDot, SignalFrame } from "./signal-panel";

/**
 * Two-column frame for sign-in, sign-up, and consent screens: the hero art on
 * the left (large screens only, veiled with the theme background like the
 * landing hero) and the form in a signal frame on the right.
 */
export function AuthShell({
  eyebrow,
  title,
  description,
  children,
}: {
  eyebrow: string;
  title: string;
  description: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="grid min-h-[calc(100svh-3.5rem)] lg:grid-cols-[1.1fr_1fr]">
      <div className="relative hidden overflow-hidden lg:block">
        <Image
          src="/images/landing/hero.webp"
          alt=""
          fill
          // The column is taller than the art's 1.79 aspect ratio, so
          // object-cover draws the image at about 1.79 times its height.
          sizes="max(55vw, 170vh)"
          className="object-cover object-[62%_40%]"
        />
        <div
          aria-hidden
          className="absolute inset-0"
          style={{
            background:
              "linear-gradient(90deg, transparent 55%, var(--background) 100%), linear-gradient(0deg, color-mix(in oklch, var(--background) 55%, transparent), transparent 40%)",
          }}
        />
      </div>

      <div className="flex items-center justify-center px-4 py-16 sm:px-8">
        <SignalFrame className="w-full max-w-md p-8 sm:p-10">
          <span
            aria-hidden
            className="block size-9 bg-foreground [mask:url(/loreum-mark.svg)_center/contain_no-repeat]"
          />
          <p className="eyebrow mt-8 flex items-center gap-2.5 text-muted-foreground">
            <SignalDot />
            {eyebrow}
          </p>
          <h1 className="mt-3 text-3xl tracking-[-0.035em]">{title}</h1>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            {description}
          </p>
          <div className="mt-8">{children}</div>
        </SignalFrame>
      </div>
    </div>
  );
}
