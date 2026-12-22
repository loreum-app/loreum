"use client";

import { LoadFailure } from "@/components/load-failure";
import { useAuth } from "@/lib/auth-context";

/**
 * What a page for signed-in people shows until it knows who is signed in:
 * `children`, or why it is still waiting when the API doesn't answer.
 */
export function SessionLoading({ children }: { children: React.ReactNode }) {
  const { loading, failed, refresh } = useAuth();
  if (!loading || !failed) return children;
  return (
    <LoadFailure
      message="Couldn't reach Loreum. Check your connection, or try again in a moment."
      onRetry={() => void refresh()}
    />
  );
}
