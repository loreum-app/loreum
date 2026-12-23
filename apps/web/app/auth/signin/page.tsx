"use client";

import { Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { SignInOptions } from "@/components/sign-in-providers";
import { AuthShell } from "@/components/auth-shell";

export default function SignInPage() {
  return (
    <Suspense fallback={null}>
      <SignInInner />
    </Suspense>
  );
}

function SignInInner() {
  const searchParams = useSearchParams();
  const returnTo = searchParams.get("return_to");
  const connecting = returnTo?.startsWith("/authorize");

  return (
    <AuthShell
      eyebrow="Sign in"
      title="Welcome back"
      description={
        connecting
          ? "Sign in to connect your AI assistant to your Loreum world."
          : "Sign in to pick up where you left off."
      }
    >
      <SignInOptions
        returnTo={returnTo}
        error={searchParams.get("error")}
        errorProvider={searchParams.get("provider")}
        existingProviders={searchParams.get("existing")}
      />
      <p className="mt-8 border-t pt-6 text-sm text-muted-foreground">
        New to Loreum?{" "}
        <Link
          href={`/auth/signup${returnTo ? `?return_to=${encodeURIComponent(returnTo)}` : ""}`}
          className="font-medium text-foreground underline decoration-signal decoration-2 underline-offset-4"
        >
          Create an account
        </Link>
      </p>
    </AuthShell>
  );
}
