import { useState } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MyProfile } from "@loreum/types";
import { api } from "@/lib/api";
import { countDrafts, writeDraft } from "@/lib/drafts";
import { PublicProfilePanel } from "./public-profile-panel";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const NOTE = "Restored unsaved changes from your last visit.";

const PROFILE: MyProfile = {
  handle: "mara",
  displayName: "Mara",
  bio: null,
  links: [],
  avatarStyle: "NONE",
  avatarImageId: null,
  avatarImageUrl: null,
  published: false,
};

/** The account page, which shows the profile each save answers with. */
function AccountPage({ initial }: { initial: MyProfile }) {
  const [profile, setProfile] = useState(initial);
  return (
    <PublicProfilePanel
      userId="user-1"
      profile={profile}
      onSaved={setProfile}
    />
  );
}

function renderPanel(profile: MyProfile = PROFILE) {
  return render(<AccountPage initial={profile} />);
}

function displayName() {
  return screen.getByLabelText("Display name");
}

beforeEach(() => {
  window.localStorage.clear();
  vi.mocked(api).mockReset();
});

describe("PublicProfilePanel", () => {
  it("reopens with unsaved edits after a reload, and says they were restored", () => {
    const first = renderPanel();
    fireEvent.change(displayName(), { target: { value: "Mara of the Reach" } });
    expect(screen.queryByText(NOTE)).not.toBeInTheDocument();
    first.unmount();

    renderPanel();

    expect(displayName()).toHaveValue("Mara of the Reach");
    expect(screen.getByText(NOTE)).toBeInTheDocument();
  });

  it("forgets the restored edits once they are saved", async () => {
    const saved: MyProfile = { ...PROFILE, displayName: "Mara of the Reach" };
    vi.mocked(api).mockResolvedValue(saved);
    const first = renderPanel();
    fireEvent.change(displayName(), { target: { value: "Mara of the Reach" } });
    first.unmount();
    const second = renderPanel();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    });
    expect(screen.queryByText(NOTE)).not.toBeInTheDocument();
    second.unmount();

    // The name changed elsewhere since; the panel shows it as stored.
    renderPanel({ ...PROFILE, displayName: "Mara Tidewright" });

    expect(displayName()).toHaveValue("Mara Tidewright");
  });

  it("drops kept edits that save as the profile already is", () => {
    writeDraft("user-1/public-profile", {
      handle: "mara",
      displayName: "Mara  ",
      bio: "",
      links: [{ label: "", url: "" }],
      avatarStyle: "NONE",
      avatarImageId: null,
      avatarImageUrl: null,
      published: false,
    });

    renderPanel();

    expect(countDrafts()).toBe(0);
    expect(displayName()).toHaveValue("Mara");
    expect(screen.queryByText(NOTE)).not.toBeInTheDocument();
  });
});
