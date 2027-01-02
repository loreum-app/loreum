/**
 * The tables whose rows no history entry holds, each with the reason. Every
 * other table is recorded: history-coverage.ts checks that a change to it is
 * covered by an entry.
 */
const SITE = "about an account or the site, not a world";
const PEOPLE = "a restore leaves a world's people and their settings as is";
const DERIVED = "worked out from recorded rows";
const NOTES = "people's own words beside the world, which a restore keeps";

export const UNRECORDED_TABLES: Readonly<Record<string, string>> = {
  accounts: SITE,
  admin_actions: SITE,
  billing_start: SITE,
  first_vat_sales: SITE,
  history_retention: SITE,
  complimentary_plans: SITE,
  email_code_limits: SITE,
  email_verifications: SITE,
  invite_codes: SITE,
  notification_settings: SITE,
  notifications: SITE,
  oauth_access_tokens: SITE,
  oauth_authorization_codes: SITE,
  oauth_clients: SITE,
  oauth_refresh_tokens: SITE,
  outbound_emails: SITE,
  removed_sign_in_methods: SITE,
  sessions: SITE,
  stripe_events: SITE,
  subscriptions: SITE,
  user_preferences: SITE,
  user_profiles: SITE,
  users: SITE,
  world_visits: SITE,
  api_keys: PEOPLE,
  character_assignments: PEOPLE,
  mcp_connections: PEOPLE,
  world_invites: PEOPLE,
  world_members: PEOPLE,
  comments: NOTES,
  dismissed_problems:
    "what authors hid from the Consistency page, which a restore keeps",
  unlinked_name_dismissals:
    "names that authors want no link for, which a restore keeps",
  member_notes: NOTES,
  content_references: DERIVED,
  removed_sections: DERIVED,
  search_entries: DERIVED,
  search_fills: DERIVED,
  text_documents: DERIVED,
  imports: "a person's upload; the records it saves are recorded",
  world_restores: "restores themselves; what they change is recorded",
  world_restore_records: "the preview of a restore",
  field_export_names:
    "names of fields in the game data export, which stay once given",
  image_variants: "belongs to an image",
  images: "the image sweep keeps files that history mentions",
  ledger_entries: "the history itself",
  _prisma_migrations: "not the app's",
};
