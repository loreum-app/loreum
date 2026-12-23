/**
 * What Loreum emails a person about in one world. ALL: everything below,
 * comments on its records (for its owner and authors), and changes other
 * people make. REPLIES: replies in comment threads they wrote in,
 * and records shared with them. NONE: nothing.
 */
export type NotificationLevel = "ALL" | "REPLIES" | "NONE";

export interface WorldNotificationSetting {
  projectId: string;
  slug: string;
  name: string;
  /** The level in effect: the person's choice, or their role's default. */
  level: NotificationLevel;
}

export interface NotificationSettingsResponse {
  /** False when this server sends no email to users. */
  emailsAvailable: boolean;
  worlds: WorldNotificationSetting[];
}

export interface UpdateNotificationSettingRequest {
  level: NotificationLevel;
}

/** What an email's unsubscribe link is for. */
export interface UnsubscribeView {
  /** Null once the person has left the world. */
  worldName: string | null;
  /** Whether emails about the world are already off. */
  off: boolean;
}
