"use client";

import { Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { buttonVariants } from "@loreum/ui/button";
import { cn } from "@/lib/utils";
import { googleLoginUrl } from "@/lib/auth-urls";
import { GoogleIcon } from "@/components/google-icon";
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
