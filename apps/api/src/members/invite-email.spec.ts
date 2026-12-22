import { describe, expect, it } from "vitest";
import { inviteEmail } from "./invite-email";

const invite = {
  sendKey: "inv_1:3f9a0c",
  to: "sam@example.com",
  inviterName: "Dana Whitlock",
  worldName: "Saltmere",
  worldKind: "GAME" as const,
  role: "PLAYER" as const,
  url: "https://loreum.app/invite/lrmi_abc",
  expiresAt: new Date("2026-12-28T12:00:00.000Z"),
};

describe("inviteEmail", () => {
  it("names the inviter, world, role, link, expiry, and the address that can accept", () => {
    expect(inviteEmail(invite)).toEqual({
      kind: "WORLD_INVITE",
      periodKey: "inv_1:3f9a0c",
      to: ["sam@example.com"],
      subject: "Dana Whitlock invited you to Saltmere on Loreum",
      text: [
        "Dana Whitlock invited you to join Saltmere on Loreum as a Player.",
        "Accept the invite: https://loreum.app/invite/lrmi_abc",
        "The link works only for the Loreum account that uses sam@example.com. It expires on December 28, 2026 (UTC).",
        [
          "To accept:",
          "1. Open the link.",
          "2. Sign in, or create a free account, with sam@example.com.",
          "3. Choose Join Saltmere.",
        ].join("\n"),
        "If you weren't expecting this invite, you can ignore this email.",
      ].join("\n\n"),
    });
  });

  it("calls a story world's player a Reader", () => {
    const email = inviteEmail({ ...invite, worldKind: "STORY" });

    expect(email.text.split("\n")[0]).toBe(
      "Dana Whitlock invited you to join Saltmere on Loreum as a Reader.",
    );
  });

  it("puts the inviter's name and the world's name on one line, cut to a length", () => {
    const email = inviteEmail({
      ...invite,
      inviterName: "Dana\r\nBcc: victim@example.com\u2028Buy now",
      worldName: `Saltmere ${"x".repeat(200)}`,
    });

    expect(email.subject).toBe(
      `Dana Bcc: victim@example.com Buy now invited you to Saltmere ${"x".repeat(70)}… on Loreum`,
    );
    expect(email.text).not.toMatch(/Dana\s*\n/);
  });

  it("keeps the link and the address out of the subject, which outbound_emails records", () => {
    const { subject } = inviteEmail(invite);

    expect(subject).not.toContain("lrmi_abc");
    expect(subject).not.toContain("sam@example.com");
  });
});
