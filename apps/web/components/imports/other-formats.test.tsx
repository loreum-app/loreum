import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { ApiError, downloadFile } from "@/lib/api";
import { OtherFormats } from "./other-formats";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  downloadFile: vi.fn(),
}));
const download = vi.mocked(downloadFile);
const writeText = vi.fn();

const saltmere = { slug: "saltmere-2", name: "Saltmere" };

beforeEach(() => {
  vi.clearAllMocks();
  writeText.mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
});

const copyButtons = () =>
  screen.getAllByRole("button", { name: "Copy instructions" });

it("copies instructions that name the chosen world, and confirms it", async () => {
  render(<OtherFormats world={saltmere} />);
  fireEvent.click(copyButtons()[0]!);

  expect(await screen.findByRole("status")).toHaveTextContent("Copied");
  expect(screen.getByRole("button", { name: "Copied" })).toBeInTheDocument();
  const text = writeText.mock.calls[0]![0] as string;
  expect(text).toContain('my Loreum world "Saltmere"');
  expect(text).toContain('slug is "saltmere-2"');
  expect(text).toContain("Wait for my OK.");
  expect(screen.getByRole("link", { name: "Connect an app" })).toHaveAttribute(
    "href",
    "/projects/saltmere-2/settings#connect-ai",
  );
});

it("says when copying failed", async () => {
  writeText.mockRejectedValue(new Error("denied"));
  render(<OtherFormats world={saltmere} />);
  fireEvent.click(copyButtons()[1]!);
  expect(
    await screen.findByRole("button", { name: "Couldn't copy" }),
  ).toBeInTheDocument();
});

it("asks to create a new world before an app can connect to it", () => {
  render(<OtherFormats world={null} />);
  expect(
    screen.getByText(/can only connect to a world that exists/),
  ).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Create a world" })).toHaveAttribute(
    "href",
    "/projects/new",
  );
  expect(copyButtons()).toHaveLength(1);
});

it.each([
  [saltmere, "/me/imports/template?projectSlug=saltmere-2"],
  [null, "/me/imports/template"],
])("downloads the spreadsheet for %j", async (world, path) => {
  render(<OtherFormats world={world} />);
  fireEvent.click(
    screen.getByRole("button", { name: "Download blank spreadsheet" }),
  );
  await waitFor(() =>
    expect(download).toHaveBeenCalledWith(path, "loreum-import.xlsx"),
  );
});

it("shows why a download was refused", async () => {
  download.mockRejectedValue(new ApiError(403, {}, "This world is read-only."));
  render(<OtherFormats world={saltmere} />);
  fireEvent.click(
    screen.getByRole("button", { name: "Download blank spreadsheet" }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "This world is read-only.",
  );
});
