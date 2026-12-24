"use client";

import { useEffect, useRef, useState } from "react";
import type {
  NotificationLevel,
  NotificationSettingsResponse,
  UpdateNotificationSettingRequest,
  WorldNotificationSetting,
} from "@loreum/types";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loreum/ui/select";
import { api, ApiError } from "@/lib/api";
import { SignalPanel } from "@/components/signal-panel";

const LEVELS: { value: NotificationLevel; label: string }[] = [
  { value: "ALL", label: "Everything" },
  { value: "REPLIES", label: "Replies to me" },
  { value: "NONE", label: "Nothing" },
];

const labelOf = (level: NotificationLevel) =>
  LEVELS.find((one) => one.value === level)!.label;

/** The panel's address, which every email about a world links to. */
const PANEL_ID = "email-notifications";

/**
 * What Loreum emails the signed-in person about, for each world they own or
 * belong to. Choices save at once. Shows nothing while the server sends no
 * such emails, or for someone with no worlds.
 */
export function EmailNotificationsPanel() {
  const [settings, setSettings] = useState<NotificationSettingsResponse | null>(
    null,
  );
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [failed, setFailed] = useState<{ id: string; message: string } | null>(
    null,
  );
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api<NotificationSettingsResponse>("/notification-settings")
      .then(setSettings)
      .catch((err: unknown) => {
        // The API hides the route while worlds can't be shared.
        if (err instanceof ApiError && err.status === 404) return;
        setLoadError("Couldn't load your email settings.");
      });
  }, []);

  // The panel isn't there yet when the browser looks for the address's part.
  const shown =
    settings !== null && settings.emailsAvailable && settings.worlds.length > 0;
  useEffect(() => {
    if (shown && window.location.hash === `#${PANEL_ID}`) {
      panel.current?.scrollIntoView?.({ block: "start" });
    }
  }, [shown]);

  const choose = async (
    world: WorldNotificationSetting,
    level: NotificationLevel,
  ) => {
    setSaving(world.projectId);
    setFailed(null);
    try {
      const saved = await api<WorldNotificationSetting>(
        `/notification-settings/${world.projectId}`,
        {
          method: "PUT",
          body: JSON.stringify({
            level,
          } satisfies UpdateNotificationSettingRequest),
        },
      );
      setSettings(
        (current) =>
          current && {
            ...current,
            worlds: current.worlds.map((one) =>
              one.projectId === saved.projectId ? saved : one,
            ),
          },
      );
    } catch (err) {
      setFailed({
        id: world.projectId,
        message:
          err instanceof ApiError ? err.message : "Couldn't save your choice.",
      });
    } finally {
      setSaving(null);
    }
  };

  if (loadError) {
    return (
      <SignalPanel label="Email notifications">
        <p role="alert" className="p-6 text-sm text-destructive">
          {loadError}
        </p>
      </SignalPanel>
    );
  }
  if (!shown) return null;

  return (
    <div id={PANEL_ID} ref={panel} className="scroll-mt-20">
      <SignalPanel label="Email notifications">
        <div className="space-y-2 border-b px-6 py-4 text-sm leading-relaxed text-muted-foreground">
          <p>
            Loreum emails you about a world at most once an hour, and only when
            you haven&apos;t opened it since something happened.
          </p>
          <p>
            <b className="font-medium text-foreground">Replies to me</b> covers
            replies in comment threads you wrote in, and records shared with
            you. <b className="font-medium text-foreground">Everything</b> adds
            other people&apos;s changes, and all comments in worlds you write
            in.
          </p>
        </div>
        <ul className="divide-y">
          {settings.worlds.map((world) => (
            <li key={world.projectId} className="px-6 py-3 text-sm">
              <div className="flex items-center justify-between gap-4">
                <span className="min-w-0 truncate font-medium">
                  {world.name}
                </span>
                <Select
                  value={world.level}
                  disabled={saving !== null}
                  onValueChange={(value) => {
                    const picked = LEVELS.find((one) => one.value === value);
                    if (picked && picked.value !== world.level) {
                      void choose(world, picked.value);
                    }
                  }}
                >
                  <SelectTrigger
                    aria-label={`Emails about ${world.name}`}
                    className="w-40 shrink-0"
                  >
                    <SelectValue>{labelOf(world.level)}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {LEVELS.map((level) => (
                      <SelectItem key={level.value} value={level.value}>
                        {level.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {failed?.id === world.projectId && (
                <p role="alert" className="mt-2 text-destructive">
                  {failed.message}
                </p>
              )}
            </li>
          ))}
        </ul>
      </SignalPanel>
    </div>
  );
}
