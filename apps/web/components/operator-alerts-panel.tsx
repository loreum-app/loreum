"use client";

import { useEffect, useState } from "react";
import type {
  OperatorAlertSettings,
  UpdateOperatorAlertSettingsRequest,
} from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import { api, ApiError } from "@/lib/api";
import { SignalPanel } from "@/components/signal-panel";

/**
 * An admin's operator alert setting: whether alerts about the service reach
 * this account by email, and at which address. Shown to admins only; the
 * API refuses everyone else.
 */
export function OperatorAlertsPanel() {
  const [saved, setSaved] = useState<OperatorAlertSettings | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [email, setEmail] = useState("");
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const show = (settings: OperatorAlertSettings) => {
    setSaved(settings);
    setEnabled(settings.enabled);
    setEmail(settings.email ?? "");
  };

  useEffect(() => {
    api<OperatorAlertSettings>("/admin/operator-alerts")
      .then(show)
      .catch((err: unknown) =>
        setError(
          err instanceof ApiError
            ? err.message
            : "Couldn't load your alert setting.",
        ),
      );
  }, []);

  const dirty =
    saved !== null &&
    (enabled !== saved.enabled || email.trim() !== (saved.email ?? ""));

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving || !dirty) return;
    setSaving(true);
    setError(null);
    try {
      const request: UpdateOperatorAlertSettingsRequest = {
        enabled,
        email: email.trim() || null,
      };
      show(
        await api<OperatorAlertSettings>("/admin/operator-alerts", {
          method: "PUT",
          body: JSON.stringify(request),
        }),
      );
      setJustSaved(true);
    } catch (err: unknown) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Couldn't save your alert setting.",
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <SignalPanel
      label="Operator alerts"
      meta={saved ? (saved.enabled ? "On" : "Off") : undefined}
    >
      {saved === null ? (
        <p className="p-6 text-sm text-muted-foreground">
          {error ?? "Loading..."}
        </p>
      ) : (
        <form onSubmit={handleSave} className="divide-y">
          <div className="flex items-start gap-3 px-6 py-4">
            <input
              id="operator-alerts-enabled"
              type="checkbox"
              className="mt-0.5 h-4 w-4 accent-primary"
              checked={enabled}
              onChange={(e) => {
                setEnabled(e.target.checked);
                setJustSaved(false);
              }}
            />
            <div className="space-y-1">
              <Label htmlFor="operator-alerts-enabled">
                Email me operator alerts
              </Label>
              <p className="text-xs leading-relaxed text-muted-foreground">
                The API emails every admin who turns this on when it sees
                possible abuse, loses Redis, or has jobs piling up in a queue.
                It sends at most one email per subject an hour.
              </p>
            </div>
          </div>

          <div className="space-y-2 px-6 py-4">
            <Label htmlFor="operator-alerts-email">Send alerts to</Label>
            <Input
              id="operator-alerts-email"
              type="email"
              value={email}
              placeholder={saved.signInEmail}
              onChange={(e) => {
                setEmail(e.target.value);
                setJustSaved(false);
              }}
            />
            <p className="text-xs text-muted-foreground">
              Leave this empty to use your sign-in email.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 px-6 py-4">
            <Button type="submit" disabled={saving || !dirty}>
              {saving ? "Saving..." : "Save alert setting"}
            </Button>
            {justSaved && !dirty && (
              <span className="text-sm text-muted-foreground">Saved</span>
            )}
            {error && (
              <p role="alert" className="w-full text-sm text-destructive">
                {error}
              </p>
            )}
          </div>
        </form>
      )}
    </SignalPanel>
  );
}
