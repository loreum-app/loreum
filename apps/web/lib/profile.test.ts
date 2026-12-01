import { describe, it, expect } from "vitest";
import {
  creatorPath,
  initialsFor,
  normalizeHandleInput,
  profileCreditPreview,
  readableProfileError,
} from "./profile";

describe("initials", () => {
  it("takes the first letter of the first two words", () => {
    expect(initialsFor("ada quill lovelace")).toBe("AQ");
  });

  it("uses one letter for a one-word name and ignores extra spaces", () => {
    expect(initialsFor("  Ada  ")).toBe("A");
  });

  it("keeps a letter outside the basic plane whole", () => {
    expect(initialsFor("𝒜da Quill")).toBe("𝒜Q");
  });
});

describe("handle input", () => {
  it("drops a leading @ and lowercases", () => {
    expect(normalizeHandleInput(" @Ada_Quill ")).toBe("ada_quill");
  });
});

describe("creator links", () => {
  it("encodes the handle into the profile path", () => {
    expect(creatorPath("ada-quill")).toBe("/creators/ada-quill");
  });
});

describe("byline preview", () => {
  it("previews a profile credit with initials", () => {
    expect(
      profileCreditPreview({
        handle: "@Ada",
        displayName: " Ada Quill ",
        avatarStyle: "INITIALS",
        avatarImageUrl: null,
      }),
    ).toEqual({
      kind: "profile",
      handle: "ada",
      name: "Ada Quill",
      avatar: { kind: "initials", initials: "AQ" },
    });
  });

  it("previews without an avatar when none is chosen", () => {
    expect(
      profileCreditPreview({
        handle: "ada",
        displayName: "Ada Quill",
        avatarStyle: "NONE",
        avatarImageUrl: null,
      }),
    ).toEqual({
      kind: "profile",
      handle: "ada",
      name: "Ada Quill",
      avatar: { kind: "none" },
    });
  });

  it("previews the uploaded image as the avatar", () => {
    expect(
      profileCreditPreview({
        handle: "ada",
        displayName: "Ada Quill",
        avatarStyle: "IMAGE",
        avatarImageUrl: "https://api.example.com/v1/images/img1",
      }),
    ).toEqual({
      kind: "profile",
      handle: "ada",
      name: "Ada Quill",
      avatar: { kind: "image", url: "https://api.example.com/v1/images/img1" },
    });
  });

  it("shows nothing until the draft has both a name and a handle", () => {
    expect(
      profileCreditPreview({
        handle: "ada",
        displayName: "  ",
        avatarStyle: "INITIALS",
        avatarImageUrl: null,
      }),
    ).toBeNull();
    expect(
      profileCreditPreview({
        handle: null,
        displayName: "Ada Quill",
        avatarStyle: "INITIALS",
        avatarImageUrl: null,
      }),
    ).toBeNull();
  });
});

describe("profile save errors", () => {
  it("names links by their position in the form", () => {
    expect(
      readableProfileError(
        "links.0.Add a label; links.2.Use an http or https URL",
      ),
    ).toBe("Link 1: Add a label; Link 3: Use an http or https URL");
  });

  it("leaves other messages unchanged", () => {
    expect(readableProfileError("That handle is already taken")).toBe(
      "That handle is already taken",
    );
  });
});
