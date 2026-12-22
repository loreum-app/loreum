import { describe, expect, it } from "vitest";
import { inviteEmail } from "./invite-email";

const invite = {
  sendKey: "inv_1:3f9a0c",
  to: "sam@example.com",
  inviterName: "Dana Whitlock",
  worldName: "Saltmere",
  worldKind: "TABLETOP" as const,
  role: "PLAYER" as const,
  url: "https://loreum.app/invite/lrmi_abc",
  expiresAt: new Date("2026-12-28T12:00:00.000Z"),
  signIn: { direct: ["Google"], byCode: ["Discord", "LinkedIn"] },
};

describe("inviteEmail", () => {
  it("names the inviter, world, role, link, expiry, and the address that can accept, and how to use it", () => {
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
        "To use sam@example.com, choose a Google account with that address. You can also sign up with Discord or LinkedIn and change the address to sam@example.com on the page that asks for a code.",
        "If you weren't expecting this invite, you can ignore this email.",
      ].join("\n\n"),
    });
  });

  it("names only the sign-in providers that are on", () => {
    const email = inviteEmail({
      ...invite,
      signIn: { direct: ["Google"], byCode: [] },
    });

    expect(email.text).toContain(
      "\n\nTo use sam@example.com, choose a Google account with that address.\n\n",
    );
    expect(email.text).not.toMatch(/Discord|LinkedIn/);
  });

  it("calls a story world's player a Reader", () => {
    const email = inviteEmail({ ...invite, worldKind: "STORY" });

    expect(email.text.split("\n")[0]).toBe(
      "Dana Whitlock invited you to join Saltmere on Loreum as a Reader.",
    );
  });

  it("puts each name on one line, cut to a length", () => {
    const email = inviteEmail({
      ...invite,
      inviterName: "Dana\r\nWhitlock\u2028the Second",
      worldName: `Saltmere ${"x".repeat(200)}`,
    });

    expect(email.subject).toBe(
      `Dana Whitlock the Second invited you to Saltmere ${"x".repeat(70)}… on Loreum`,
    );
  });

  it.each([
    ["a link", "Free gold at https://evil.example/claim"],
    ["a link without a scheme", "Visit www.evil.example"],
    ["a domain", "Claim it at evil-prizes.com now"],
    ["a domain in another alphabet", "Claim it at приз.рф, not evil"],
    ["a domain with a full-width dot", "Claim it at evil．example now"],
    ["an email address", "Dana\r\nBcc: victim@example.com"],
    ["a mailto link", "mailto:victim@example.com"],
  ])(
    "uses neutral words for a name holding %s, which a mail client would link",
    (_case, name) => {
      const email = inviteEmail({
        ...invite,
        inviterName: name,
        worldName: name,
      });

      expect(email.subject).toBe(
        "A Loreum user invited you to a world on Loreum",
      );
      expect(email.text.split("\n")[0]).toBe(
        "A Loreum user invited you to join a world on Loreum as a Player.",
      );
      expect(email.text).toContain("\n3. Choose Join.\n");
      expect(email.text).not.toContain("evil");
      expect(email.text).not.toContain("victim");
    },
  );

  it("removes bidirectional and zero-width characters and keeps ordinary names", () => {
    const email = inviteEmail({
      ...invite,
      inviterName: "Dr. Vane\u202e\u200b",
      worldName: "St. Mary's\u2066 Isle\u2069\ufeff",
    });

    expect(email.subject).toBe(
      "Dr. Vane invited you to St. Mary's Isle on Loreum",
    );
  });

  it("keeps the link and the address out of the subject, which outbound_emails records", () => {
    const { subject } = inviteEmail(invite);

    expect(subject).not.toContain("lrmi_abc");
    expect(subject).not.toContain("sam@example.com");
  });
});
