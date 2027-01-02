import { describe, expect, it } from "vitest";
import { inviteCodeEmail, inviteEmail } from "./invite-email";

const invite = {
  sendKey: "inv_1:3f9a0c",
  to: "sam@example.com",
  inviterName: "Dana Whitlock",
  worldName: "Saltmere",
  worldKind: "TABLETOP" as const,
  role: "PLAYER" as const,
  url: "https://loreum.app/invite/lrmi_abc",
  expiresAt: new Date("2026-12-28T12:00:00.000Z"),
  signInProviders: ["Google", "Discord", "LinkedIn"],
};

describe("inviteEmail", () => {
  it("names the inviter, world, role, link, expiry, and invited address, and how to accept with another address", () => {
    expect(inviteEmail(invite)).toEqual({
      kind: "WORLD_INVITE",
      periodKey: "inv_1:3f9a0c",
      to: ["sam@example.com"],
      subject: "You have an invite on Loreum",
      text: [
        "Dana Whitlock invited you to join Saltmere on Loreum as a Player.",
        "Accept the invite: https://loreum.app/invite/lrmi_abc",
        "The invite is for sam@example.com and expires on December 28, 2026 (UTC).",
        [
          "To accept:",
          "1. Open the link.",
          "2. Sign in, or create a free account, with Google, Discord, or LinkedIn.",
          "3. Choose Join Saltmere.",
        ].join("\n"),
        "If your Loreum account uses another address, the invite page can email a code to sam@example.com. Enter it there to join.",
        "If you weren't expecting this invite, you can ignore this email.",
      ].join("\n\n"),
    });
  });

  it("names only the sign-in providers that are on", () => {
    const email = inviteEmail({
      ...invite,
      signInProviders: ["Google"],
    });

    expect(email.text).toContain(
      "\n2. Sign in, or create a free account, with Google.\n",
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

    expect(email.text.split("\n")[0]).toBe(
      `Dana Whitlock the Second invited you to join Saltmere ${"x".repeat(70)}… on Loreum as a Player.`,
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
    ["a phone number", "Card declined, call evil +1 (800) 555-0199"],
    ["a phone number without spaces", "evil 8005550199"],
    ["a phone number in other digits", "evil ٨٠٠ ٥٥٥ ٠١٩٩"],
    ["a link with its dot in brackets", "evil-prizes[.]com"],
    ["a link with its dot spelled out", "evil-prizes (dot) com"],
    ["a link with its scheme disguised", "hxxps evil prizes"],
  ])("uses neutral words for a name holding %s", (_case, name) => {
    const email = inviteEmail({
      ...invite,
      inviterName: name,
      worldName: name,
    });

    expect(email.text.split("\n")[0]).toBe(
      "A Loreum user invited you to join a world on Loreum as a Player.",
    );
    expect(email.text).toContain("\n3. Choose Join.\n");
    expect(email.text).not.toContain("evil");
    expect(email.text).not.toContain("victim");
  });

  it("removes bidirectional and zero-width characters and keeps ordinary names", () => {
    const email = inviteEmail({
      ...invite,
      inviterName: "Dr. Vane\u202e\u200b",
      worldName: "St. Mary's\u2066 Isle\u2069\ufeff",
    });

    expect(email.text.split("\n")[0]).toBe(
      "Dr. Vane invited you to join St. Mary's Isle on Loreum as a Player.",
    );
  });

  it.each(["Blade Runner 2049", "Year 1,000,000", "Dot and the 7 Kings"])(
    "keeps the ordinary name %s",
    (worldName) => {
      expect(inviteEmail({ ...invite, worldName }).text).toContain(
        ` invited you to join ${worldName} on Loreum `,
      );
    },
  );

  it("has the same subject for every invite, so no name, link, or address is in it", () => {
    const other = inviteEmail({
      ...invite,
      to: "jo@example.com",
      inviterName: "Mira",
      worldName: "Elsewhere",
      url: "https://loreum.app/invite/lrmi_def",
    });

    expect(other.subject).toBe(inviteEmail(invite).subject);
  });
});

describe("inviteCodeEmail", () => {
  it("carries the code in the text only, with no link", () => {
    expect(
      inviteCodeEmail({
        sendKey: "inv_1:mira:2026-12-21T10:00:00.000Z",
        to: "sam@example.com",
        worldName: "Saltmere",
        code: "042917",
      }),
    ).toEqual({
      kind: "INVITE_CODE",
      periodKey: "inv_1:mira:2026-12-21T10:00:00.000Z",
      to: ["sam@example.com"],
      subject: "Your Loreum invite code",
      text: [
        "Your code to join Saltmere on Loreum is 042917.",
        "Enter it on the invite page to join with the account you're signed in to. It works for 10 minutes.",
        "If you didn't ask for this code, don't share it. Someone else may have your invite link, and they can't join without the code.",
      ].join("\n\n"),
    });
  });

  it("uses neutral words for a world name a mail client would link", () => {
    const email = inviteCodeEmail({
      sendKey: "key",
      to: "sam@example.com",
      worldName: "Claim it at evil-prizes.com",
      code: "042917",
    });

    expect(email.text.split("\n")[0]).toBe(
      "Your code to join a world on Loreum is 042917.",
    );
  });
});
