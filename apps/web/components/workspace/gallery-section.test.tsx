import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Users } from "lucide-react";
import type { GalleryImage } from "@loreum/types";
import { API_URL } from "@/lib/api";
import { OpenSections } from "@/lib/live/open-sections";
import { GallerySection } from "./gallery-section";

const cap: GalleryImage = {
  imageId: "img-1",
  url: `${API_URL}/images/img-1`,
  label: "North 49",
  caption: null,
  position: 0,
  isProfile: true,
  crop: { x: 50, y: 50 },
  width: 400,
  height: 300,
  contentType: "image/png",
  byteSize: 1000,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("GallerySection", () => {
  it("closes with a Done button placed after the gallery's controls", () => {
    render(
      <GallerySection
        projectSlug="north"
        entitySlug="cap"
        entityName="Cap"
        icon={Users}
        gallery={[cap]}
        onChange={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Edit images" }));
    const done = screen.getByRole("button", { name: "Done" });
    const remove = screen.getByRole("button", { name: "Remove image" });
    expect(
      remove.compareDocumentPosition(done) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    fireEvent.click(done);
    expect(screen.queryByRole("button", { name: "Done" })).toBeNull();
    expect(screen.getByRole("button", { name: "Edit images" })).toHaveFocus();
  });

  it("closes when another section opens, unless a picture is being repositioned", () => {
    // The galleries of two entities stand for two sections of a page.
    const gallery = (entityName: string) => (
      <div data-testid={entityName}>
        <GallerySection
          projectSlug="north"
          entitySlug={entityName.toLowerCase()}
          entityName={entityName}
          icon={Users}
          gallery={[cap]}
          onChange={() => {}}
        />
      </div>
    );
    render(
      <OpenSections>
        {gallery("Cap")}
        {gallery("Vela")}
      </OpenSections>,
    );
    const inside = (name: string) => within(screen.getByTestId(name));
    const press = (name: string, button: string) =>
      fireEvent.click(inside(name).getByRole("button", { name: button }));
    const isOpen = (name: string) =>
      inside(name).queryByRole("button", { name: "Done" }) !== null;

    press("Cap", "Edit images");
    press("Vela", "Edit images");
    expect([isOpen("Cap"), isOpen("Vela")]).toEqual([false, true]);

    press("Vela", "Reposition");
    press("Cap", "Edit images");
    expect([isOpen("Cap"), isOpen("Vela")]).toEqual([true, true]);
  });

  it("saves a caption typed just before pressing Done", async () => {
    const saved = [{ ...cap, caption: "Test" }];
    const fetchMock = vi.fn(async () => Response.json(saved));
    vi.stubGlobal("fetch", fetchMock);
    const onChange = vi.fn();
    render(
      <GallerySection
        projectSlug="north"
        entitySlug="cap"
        entityName="Cap"
        icon={Users}
        gallery={[cap]}
        onChange={onChange}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Edit images" }));
    const caption = screen.getByRole("textbox", { name: "Image caption" });
    act(() => caption.focus());
    fireEvent.change(caption, { target: { value: "Test" } });
    const done = screen.getByRole("button", { name: "Done" });
    // Pressing a button moves focus to it first, as in a browser.
    act(() => done.focus());
    fireEvent.click(done);

    await waitFor(() => expect(onChange).toHaveBeenCalledWith(saved));
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe(`${API_URL}/projects/north/entities/cap/images/img-1`);
    expect(JSON.parse(init.body as string)).toEqual({ caption: "Test" });
  });
});
