"use client";

import { Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { buttonVariants } from "@loreum/ui/button";
import { cn } from "@/lib/utils";
import { googleLoginUrl } from "@/lib/auth-urls";
import { GoogleIcon } from "@/components/google-icon";
import { AuthShell } from "@/components/auth-shell";

export default function SignUpPage() {
  return (
    <Suspense fallback={null}>
      <SignUpInner />
    </Suspense>
  );
}

function SignUpInner() {
  const searchParams = useSearchParams();
  const returnTo = searchParams.get("return_to");

  return (
    <AuthShell
      eyebrow="Create an account"
      title="Start your world"
      description="Free to start, no card required."
    >
      <a
        href={googleLoginUrl(returnTo)}
        className={cn(
          buttonVariants({ variant: "outline", size: "lg" }),
          "h-11 w-full gap-2.5",
        )}
      >
        <GoogleIcon />
        Continue with Google
      </a>
      <p className="mt-8 border-t pt-6 text-sm text-muted-foreground">
        Already have an account?{" "}
        <Link
          href={`/auth/signin${returnTo ? `?return_to=${encodeURIComponent(returnTo)}` : ""}`}
          className="font-medium text-foreground underline decoration-signal decoration-2 underline-offset-4"
        >
          Sign in
        </Link>
      </p>
    </AuthShell>
  );
}
