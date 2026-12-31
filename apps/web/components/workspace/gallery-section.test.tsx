import { useState } from "react";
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

const noIconChange = async () => {};

describe("GallerySection", () => {
  it("lets an author choose the record's icon while it has no images", async () => {
    const onIconChange = vi.fn(async () => {});
    render(
      <GallerySection
        projectSlug="north"
        entitySlug="cap"
        entityName="Cap"
        icon={Users}
        ownIcon="anchor"
        onIconChange={onIconChange}
        gallery={[]}
        onChange={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Icon" }));
    fireEvent.click(await screen.findByRole("button", { name: "flame" }));
    expect(onIconChange).toHaveBeenLastCalledWith("flame");

    fireEvent.click(screen.getByRole("button", { name: "Icon" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Use the type's icon" }),
    );
    expect(onIconChange).toHaveBeenLastCalledWith(null);
  });

  it("shows the icon's button only while the images are edited, when there are some", () => {
    render(
      <GallerySection
        projectSlug="north"
        entitySlug="cap"
        entityName="Cap"
        icon={Users}
        ownIcon={null}
        onIconChange={noIconChange}
        gallery={[cap]}
        onChange={() => {}}
      />,
    );
    expect(screen.queryByRole("button", { name: "Icon" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Edit images" }));
    expect(screen.getByRole("button", { name: "Icon" })).toBeVisible();
  });

  it("says so when the icon can't be saved", async () => {
    render(
      <GallerySection
        projectSlug="north"
        entitySlug="cap"
        entityName="Cap"
        icon={Users}
        ownIcon={null}
        onIconChange={() => Promise.reject(new Error("offline"))}
        gallery={[]}
        onChange={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Icon" }));
    fireEvent.click(await screen.findByRole("button", { name: "flame" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/save the icon/);
  });

  it("closes with a Done button placed after the gallery's controls", () => {
    render(
      <GallerySection
        projectSlug="north"
        entitySlug="cap"
        entityName="Cap"
        icon={Users}
        ownIcon={null}
        onIconChange={noIconChange}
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

  /** The gallery of an entity, on a page that shows what it saves. */
  function Gallery({ entityName }: { entityName: string }) {
    const [gallery, setGallery] = useState([cap]);
    return (
      <div data-testid={entityName}>
        <GallerySection
          projectSlug="north"
          entitySlug={entityName.toLowerCase()}
          entityName={entityName}
          icon={Users}
          ownIcon={null}
          onIconChange={noIconChange}
          gallery={gallery}
          onChange={setGallery}
        />
      </div>
    );
  }

  /** Shows the galleries of two entities, for two sections of a page. */
  const showTwo = () =>
    render(
      <OpenSections>
        <Gallery entityName="Cap" />
        <Gallery entityName="Vela" />
      </OpenSections>,
    );
  const inside = (name: string) => within(screen.getByTestId(name));
  /** Pressing a button moves focus to it first, as in a browser. */
  const press = (name: string, button: string) => {
    const target = inside(name).getByRole("button", { name: button });
    act(() => target.focus());
    fireEvent.click(target);
  };
  const isOpen = (name: string) =>
    inside(name).queryByRole("button", { name: "Done" }) !== null;

  it("closes when another section opens, unless a picture is being repositioned", () => {
    showTwo();

    press("Cap", "Edit images");
    press("Vela", "Edit images");
    expect([isOpen("Cap"), isOpen("Vela")]).toEqual([false, true]);

    press("Vela", "Reposition");
    press("Cap", "Edit images");
    expect([isOpen("Cap"), isOpen("Vela")]).toEqual([true, true]);
  });

  it("stays open for another section while a caption is being saved, and after that fails", async () => {
    const answers: ((response: Response) => void)[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>((resolve) => answers.push(resolve))),
    );
    showTwo();
    press("Cap", "Edit images");
    const caption = inside("Cap").getByRole("textbox", {
      name: "Image caption",
    });
    act(() => caption.focus());
    fireEvent.change(caption, { target: { value: "At the pier" } });

    press("Vela", "Edit images");
    expect([isOpen("Cap"), isOpen("Vela")]).toEqual([true, true]);

    await waitFor(() => expect(answers).toHaveLength(1));
    answers[0]!(Response.json({ message: "Try again later" }, { status: 503 }));
    await inside("Cap").findByRole("alert");
    press("Vela", "Done");
    press("Vela", "Edit images");
    expect(isOpen("Cap")).toBe(true);
    expect(caption).toHaveValue("At the pier");

    act(() => caption.focus());
    act(() => caption.blur());
    await waitFor(() => expect(answers).toHaveLength(2));
    answers[1]!(Response.json([{ ...cap, caption: "At the pier" }]));
    await waitFor(() => expect(inside("Cap").queryByRole("alert")).toBeNull());
    await act(async () => {});
    press("Vela", "Done");
    press("Vela", "Edit images");
    expect([isOpen("Cap"), isOpen("Vela")]).toEqual([false, true]);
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
        ownIcon={null}
        onIconChange={noIconChange}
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
