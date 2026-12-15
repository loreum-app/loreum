"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import type {
  OAuthProvider,
  RemoveSignInMethodResponse,
  SignInMethod,
} from "@loreum/types";
import { Button, buttonVariants } from "@loreum/ui/button";
import { api, ApiError } from "@/lib/api";
import { linkUrl } from "@/lib/auth-urls";
import { cn } from "@/lib/utils";
import { SignalPanel } from "./signal-panel";
import {
  PROVIDER_NAMES,
  ProviderIcon,
  providerFromParam,
  useSignInProviders,
} from "./sign-in-providers";

function formatLinkedDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

/** Explains the result of a link the API redirected back with. */
function linkResultMessage(
  params: URLSearchParams,
): { text: string; failed: boolean } | null {
  const linked = providerFromParam(params.get("linked"));
  if (linked) {
    return {
      text: `${PROVIDER_NAMES[linked]} is linked. You can now sign in with it.`,
      failed: false,
    };
  }
  const error = params.get("link_error");
  if (!error) return null;
  const provider = providerFromParam(params.get("provider"));
  const name = provider ? PROVIDER_NAMES[provider] : "that provider";
  switch (error) {
    case "identity_taken":
      return {
        text: `That ${name} account already signs in to another Loreum account.`,
        failed: true,
      };
    case "provider_already_linked":
      return {
        text: `A different ${name} account is already linked. Remove it first to link this one.`,
        failed: true,
      };
    case "session_changed":
      return {
        text: `You were signed out while linking ${name}. Sign in and try again.`,
        failed: true,
      };
    default:
      return {
        text: `Linking ${name} didn't finish. Try again.`,
        failed: true,
      };
  }
}

/**
 * The provider accounts the user can sign in with: link another, or remove
 * one while another remains whose provider is turned on. Removing one signs
 * out the user's other sessions; `onRemoved` lets the page refresh its list
 * of them. API keys and AI connections are per world and are not tied to a
 * sign-in method, so removing one leaves them working.
 */
export function SignInMethodsPanel({ onRemoved }: { onRemoved?: () => void }) {
  const searchParams = useSearchParams();
  const { providers } = useSignInProviders();
  const [methods, setMethods] = useState<SignInMethod[] | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [removedNote, setRemovedNote] = useState<string | null>(null);

  const load = useCallback(
    () => api<SignInMethod[]>("/auth/sign-in-methods").then(setMethods),
    [],
  );

  useEffect(() => {
    load().catch(() => setError("Couldn't load your sign-in methods."));
  }, [load]);

  const remove = async (method: SignInMethod) => {
    setRemoving(method.id);
    setError(null);
    setRemovedNote(null);
    try {
      const { signedOutSessions } = await api<RemoveSignInMethodResponse>(
        `/auth/sign-in-methods/${method.id}`,
        { method: "DELETE" },
      );
      const name = PROVIDER_NAMES[method.provider];
      setRemovedNote(
        signedOutSessions > 0
          ? `${name} is removed, and your other devices are signed out.`
          : `${name} is removed.`,
      );
      onRemoved?.();
      await load();
    } catch (err: unknown) {
      setError(
        err instanceof ApiError
          ? err.message
          : `Couldn't remove ${PROVIDER_NAMES[method.provider]}.`,
      );
    } finally {
      setRemoving(null);
    }
  };

  const linkResult = linkResultMessage(searchParams);
  const linkedProviders = new Set(methods?.map((method) => method.provider));
  const linkable: OAuthProvider[] =
    providers?.filter((provider) => !linkedProviders.has(provider)) ?? [];
  const enabled = new Set(providers ?? []);
  // Mirrors the API: another method must remain that can still sign in.
  const removable = (method: SignInMethod) =>
    providers !== null &&
    (methods ?? []).some(
      (other) => other.id !== method.id && enabled.has(other.provider),
    );
  const onlyWorkingMethod =
    providers !== null &&
    (methods ?? []).some(
      (method) => enabled.has(method.provider) && !removable(method),
    );
  const anyRemovable = (methods ?? []).some(removable);

  return (
    <SignalPanel label="Sign-in methods">
      {linkResult && (
        <p
          role={linkResult.failed ? "alert" : "status"}
          className={cn(
            "border-b px-6 py-3 text-sm",
            linkResult.failed ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {linkResult.text}
        </p>
      )}
      {removedNote && (
        <p
          role="status"
          className="border-b px-6 py-3 text-sm text-muted-foreground"
        >
          {removedNote}
        </p>
      )}
      {error && (
        <p role="alert" className="border-b px-6 py-3 text-sm text-destructive">
          {error}
        </p>
      )}
      {methods === null ? (
        <p className="p-6 text-sm text-muted-foreground">Loading...</p>
      ) : (
        <ul className="divide-y">
          {methods.map((method) => (
            <li
              key={method.id}
              className="flex items-center justify-between gap-4 px-6 py-3"
            >
              <span className="flex items-center gap-3 text-sm">
                <ProviderIcon provider={method.provider} />
                <span>
                  <span className="font-medium">
                    {PROVIDER_NAMES[method.provider]}
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    Linked {formatLinkedDate(method.linkedAt)}
                    {providers !== null &&
                      !enabled.has(method.provider) &&
                      ` · ${PROVIDER_NAMES[method.provider]} sign-in is turned off`}
                  </span>
                </span>
              </span>
              <Button
                variant="ghost"
                size="sm"
                aria-label={`Remove ${PROVIDER_NAMES[method.provider]}`}
                disabled={!removable(method) || removing !== null}
                onClick={() => remove(method)}
              >
                {removing === method.id ? "Removing..." : "Remove"}
              </Button>
            </li>
          ))}
          {linkable.map((provider) => (
            <li
              key={provider}
              className="flex items-center justify-between gap-4 px-6 py-3"
            >
              <span className="flex items-center gap-3 text-sm">
                <ProviderIcon provider={provider} />
                <span className="font-medium">{PROVIDER_NAMES[provider]}</span>
              </span>
              <a
                href={linkUrl(provider)}
                aria-label={`Link ${PROVIDER_NAMES[provider]}`}
                className={buttonVariants({ variant: "outline", size: "sm" })}
              >
                Link
              </a>
            </li>
          ))}
        </ul>
      )}
      {onlyWorkingMethod && (
        <p className="border-t px-6 py-4 text-xs leading-relaxed text-muted-foreground">
          This is your only way to sign in, so it can&apos;t be removed. Link
          another first.
        </p>
      )}
      {anyRemovable && (
        <p className="border-t px-6 py-4 text-xs leading-relaxed text-muted-foreground">
          When you remove a method, Loreum stops signing you in with it and
          signs out your other devices. API keys and AI connections keep
          working; you can revoke them in{" "}
          <Link
            href="/projects"
            className="underline underline-offset-4 hover:text-foreground"
          >
            each world&apos;s settings
          </Link>
          .
        </p>
      )}
    </SignalPanel>
  );
}
