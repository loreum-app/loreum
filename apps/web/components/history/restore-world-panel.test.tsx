import { beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { MyWorldMembership, Project, RestoreReach } from "@loreum/types";
import { api, ApiError } from "@/lib/api";
import { MembershipProvider } from "@/lib/membership-context";
import { ProjectProvider } from "@/lib/project-context";
import { RestoreWorldPanel } from "./restore-world-panel";

vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const reach: RestoreReach = {
  since: "2026-12-01T15:04:30.000Z",
  limitedBy: "history",
  openRestoreId: null,
};
const project = { slug: "saltmere", readOnlySince: null } as Project;
const onChoose = vi.fn();

beforeEach(() => {
  onChoose.mockReset();
  vi.mocked(api).mockReset();
  vi.mocked(api).mockResolvedValue(reach);
});

function show(isAdmin = true) {
  return render(
    <MembershipProvider
      value={
        {
          role: "AUTHOR",
          status: "ACTIVE",
          isAdmin,
          viewingAs: null,
        } as MyWorldMembership
      }
    >
      <ProjectProvider value={{ project, setProject: () => {} }}>
        <RestoreWorldPanel
          projectSlug="saltmere"
          onChoose={onChoose}
          starting={false}
        />
      </ProjectProvider>
    </MembershipProvider>,
  );
}

it("sends the chosen local time as a moment", async () => {
  show();
  const time = await screen.findByLabelText("Date and time");
  // The minute that has begun is before the earliest moment.
  expect(new Date(time.getAttribute("min")!).toISOString()).toBe(
    "2026-12-01T15:05:00.000Z",
  );
  const preview = screen.getByRole("button", { name: "Preview" });
  expect(preview).toBeDisabled();

  fireEvent.change(time, { target: { value: "2026-12-05T09:30" } });
  fireEvent.click(preview);

  expect(onChoose).toHaveBeenCalledWith(
    new Date("2026-12-05T09:30").toISOString(),
  );
});

it("leads to a restore that is open", async () => {
  vi.mocked(api).mockResolvedValue({ ...reach, openRestoreId: "restore1" });
  show();

  expect(await screen.findByRole("link")).toHaveAttribute(
    "href",
    "/projects/saltmere/history/restore/restore1",
  );
  expect(screen.queryByLabelText("Date and time")).not.toBeInTheDocument();
});

it("doesn't show or ask anything for an author who isn't an admin", () => {
  const { container } = show(false);

  expect(container).toBeEmptyDOMElement();
  expect(api).not.toHaveBeenCalled();
});

it("shows nothing while the server has restoring turned off", async () => {
  vi.mocked(api).mockRejectedValue(new ApiError(404, null, "Not Found"));
  const { container } = show();

  await waitFor(() => expect(api).toHaveBeenCalled());
  expect(container).toBeEmptyDOMElement();
});
