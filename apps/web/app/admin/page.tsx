"use client";

import { useEffect, useState } from "react";
import type { AdminMetrics } from "@loreum/types";
import { useAuth } from "@/lib/auth-context";
import { api, ApiError } from "@/lib/api";
import { PageHeader } from "@/components/page-header";
import { AdminDashboard } from "@/components/admin/admin-dashboard";
import NotFound from "../not-found";

const generatedAt = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

/**
 * Sign-up and usage figures for the site's admins. Everyone else, signed in
 * or not, sees the site's not-found page, so the page's existence is not
 * advertised; the API refuses the figures to them in any case.
 */
export default function AdminPage() {
  const { user, loading } = useAuth();
  const isAdmin = user?.roles.includes("ADMIN") ?? false;
  const [metrics, setMetrics] = useState<AdminMetrics | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isAdmin) return;
    api<AdminMetrics>("/admin/metrics")
      .then(setMetrics)
      .catch((err: unknown) =>
        setError(
          err instanceof ApiError ? err.message : "Couldn't load the figures.",
        ),
      );
  }, [isAdmin]);

  if (loading) {
    return (
      <p className="mx-auto max-w-7xl px-4 py-24 text-sm text-muted-foreground sm:px-6">
        Loading...
      </p>
    );
  }

  if (!isAdmin) return <NotFound />;

  return (
    <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 sm:py-20">
      <PageHeader
        eyebrow="Admin"
        title="Usage"
        lede="Whether people are signing up and coming back to build their worlds."
      />
      <div className="mt-12">
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : metrics ? (
          <>
            <p className="mb-4 text-xs text-muted-foreground">
              As of {generatedAt.format(new Date(metrics.generatedAt))}. Weeks
              start on Monday, UTC.
            </p>
            <AdminDashboard metrics={metrics} />
          </>
        ) : (
          <p className="text-sm text-muted-foreground">Loading...</p>
        )}
      </div>
    </div>
  );
}
