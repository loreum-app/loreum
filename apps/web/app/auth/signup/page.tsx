"use client";

import { Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { SignInOptions } from "@/components/sign-in-providers";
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
      <SignInOptions
        returnTo={returnTo}
        error={searchParams.get("error")}
        errorProvider={searchParams.get("provider")}
        existingProviders={searchParams.get("existing")}
      />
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
