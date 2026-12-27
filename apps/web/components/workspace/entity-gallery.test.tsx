import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
import { EntityGallery } from "./entity-gallery";

function image(
  imageId: string,
  position: number,
  extra: Partial<GalleryImage> = {},
): GalleryImage {
  return {
    imageId,
    url: `${API_URL}/images/${imageId}`,
    label: null,
    caption: null,
    position,
    isProfile: false,
    crop: { x: 50, y: 50 },
    width: 300,
    height: 400,
    contentType: "image/png",
    byteSize: 1000,
    ...extra,
  };
}

const cloneWars = image("img-1", 0, { label: "Clone Wars" });
const rebels = image("img-2", 1, {
  label: "Rebels",
  caption: "Older, on Lothal",
  isProfile: true,
});
const unlabelled = image("img-3", 2);

function renderGallery(
  gallery: GalleryImage[],
  editing: boolean,
  onChange = vi.fn(),
) {
  render(
    <EntityGallery
      projectSlug="gallery-world"
      entitySlug="ahsoka"
      entityName="Ahsoka"
      icon={Users}
      gallery={gallery}
      editing={editing}
      onAnotherOpens={() => {}}
      onChange={onChange}
    />,
  );
  return onChange;
}

/** The large image's alt text and source. */
function stageImage() {
  const img = within(screen.getByRole("tabpanel")).getByRole("img");
  return { alt: img.getAttribute("alt"), src: img.getAttribute("src") };
}

/** Each thumbnail tab's name, whether it is selected, and its image. */
function thumbnails() {
  return screen.getAllByRole("tab").map((tab) => ({
    name: tab.textContent,
    selected: tab.getAttribute("aria-selected"),
    src: tab.querySelector("img")?.getAttribute("src"),
  }));
}

function selectedThumbnail() {
  return screen.getByRole("tab", { selected: true }).textContent;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("EntityGallery", () => {
  it("opens on the profile image, with a thumbnail tab per image", () => {
    renderGallery([cloneWars, rebels, unlabelled], false);

    expect(thumbnails()).toEqual([
      {
        name: "Clone Wars",
        selected: "false",
        src: `${API_URL}/images/img-1?w=160`,
      },
      {
        name: "Rebels (profile image)",
        selected: "true",
        src: `${API_URL}/images/img-2?w=160`,
      },
      {
        name: "Image 3",
        selected: "false",
        src: `${API_URL}/images/img-3?w=160`,
      },
    ]);
    expect(stageImage()).toEqual({
      alt: "Older, on Lothal",
      src: `${API_URL}/images/img-2?w=640`,
    });
    expect(screen.getByText("2 / 3")).toBeInTheDocument();
    expect(screen.getByText("Older, on Lothal")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /profile image/i }),
    ).not.toBeInTheDocument();
  });

  it("captions the shown image inside its frame with its label and caption", () => {
    renderGallery([cloneWars, rebels, unlabelled], false);
    const frame = screen.getByRole("figure");

    expect(
      [...frame.querySelectorAll("figcaption p")].map((p) => p.textContent),
    ).toEqual(["Rebels", "Older, on Lothal"]);

    fireEvent.click(screen.getByRole("tab", { name: "Image 3" }));
    expect(frame.querySelector("figcaption")).toBeNull();
  });

  it("leaves the caption to the edit fields while editing", () => {
    renderGallery([rebels], true);

    expect(screen.getByRole("figure").querySelector("figcaption")).toBeNull();
    expect(screen.getByRole("textbox", { name: "Image caption" })).toHaveValue(
      "Older, on Lothal",
    );
  });

  it("steps through the images with the arrow buttons, wrapping at the ends", () => {
    renderGallery([cloneWars, rebels, unlabelled], false);

    fireEvent.click(screen.getByRole("button", { name: "Next image" }));
    expect(stageImage()).toEqual({
      alt: "Ahsoka",
      src: `${API_URL}/images/img-3?w=640`,
    });
    expect(selectedThumbnail()).toBe("Image 3");
    expect(screen.getByText("3 / 3")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Next image" }));
    expect(selectedThumbnail()).toBe("Clone Wars");
    expect(screen.getByText("1 / 3")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Previous image" }));
    expect(selectedThumbnail()).toBe("Image 3");
  });

  it("changes image with the Left and Right keys while the image has focus", () => {
    renderGallery([cloneWars, rebels, unlabelled], false);
    const image = screen.getByRole("button", { name: "View full size" });

    image.focus();
    fireEvent.keyDown(image, { key: "ArrowRight" });
    expect(selectedThumbnail()).toBe("Image 3");

    fireEvent.keyDown(image, { key: "ArrowLeft" });
    fireEvent.keyDown(image, { key: "ArrowLeft" });
    expect(selectedThumbnail()).toBe("Clone Wars");
    expect(stageImage()).toEqual({
      alt: "Clone Wars",
      src: `${API_URL}/images/img-1?w=640`,
    });
    expect(image).toHaveFocus();
  });

  it("moves between thumbnails with the arrow keys, Home, and End, keeping focus on the selected one", () => {
    renderGallery([cloneWars, rebels, unlabelled], false);
    const profileTab = screen.getByRole("tab", { selected: true });

    profileTab.focus();
    fireEvent.keyDown(profileTab, { key: "ArrowLeft" });
    expect(screen.getByRole("tab", { name: "Clone Wars" })).toHaveFocus();
    expect(selectedThumbnail()).toBe("Clone Wars");

    fireEvent.keyDown(document.activeElement!, { key: "End" });
    expect(screen.getByRole("tab", { name: "Image 3" })).toHaveFocus();
    expect(selectedThumbnail()).toBe("Image 3");
  });

  it("shows another image when its thumbnail is chosen", () => {
    renderGallery([cloneWars, rebels], false);

    fireEvent.click(screen.getByRole("tab", { name: "Clone Wars" }));

    expect(stageImage()).toEqual({
      alt: "Clone Wars",
      src: `${API_URL}/images/img-1?w=640`,
    });
  });

  it("shows a single image without arrows, a position, or thumbnails", () => {
    renderGallery([cloneWars], false);

    expect(screen.getByRole("img", { name: "Clone Wars" })).toHaveAttribute(
      "src",
      `${API_URL}/images/img-1?w=640`,
    );
    expect(
      screen.queryByRole("button", { name: "Next image" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
    expect(screen.queryByText("1 / 1")).not.toBeInTheDocument();
  });

  it("opens a full-size viewer on the image, steps through it, and closes it with Escape", async () => {
    renderGallery([cloneWars, rebels, unlabelled], false);

    fireEvent.click(screen.getByRole("button", { name: "View full size" }));
    const viewer = await screen.findByRole("dialog");
    expect(within(viewer).getByRole("heading", { level: 2 })).toHaveTextContent(
      "Rebels",
    );
    expect(within(viewer).getByText("2 / 3")).toBeInTheDocument();
    expect(within(viewer).getByText("Older, on Lothal")).toBeInTheDocument();
    expect(within(viewer).getByRole("img")).toHaveAttribute(
      "src",
      `${API_URL}/images/img-2?w=1600`,
    );

    fireEvent.click(within(viewer).getByRole("button", { name: "Next image" }));
    expect(within(viewer).getByRole("heading", { level: 2 })).toHaveTextContent(
      "Ahsoka",
    );
    expect(within(viewer).getByRole("img")).toHaveAttribute(
      "src",
      `${API_URL}/images/img-3?w=1600`,
    );

    fireEvent.keyDown(viewer, { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(selectedThumbnail()).toBe("Image 3");
  });

  it("zooms the viewer's image in and back out with the zoom button", async () => {
    renderGallery([cloneWars], false);

    fireEvent.click(screen.getByRole("button", { name: "View full size" }));
    const viewer = await screen.findByRole("dialog");
    fireEvent.click(within(viewer).getByRole("button", { name: "Zoom in" }));
    expect(within(viewer).getByRole("img").parentElement).toHaveStyle({
      transform: "translate(0px, 0px) scale(2.5)",
    });

    fireEvent.click(within(viewer).getByRole("button", { name: "Zoom out" }));
    expect(within(viewer).getByRole("img").parentElement).toHaveStyle({
      transform: "translate(0px, 0px) scale(1)",
    });
  });

  it("shows an empty state without upload controls outside edit mode", () => {
    renderGallery([], false);

    expect(screen.getByText("No images yet")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /upload image/i }),
    ).not.toBeInTheDocument();
  });

  it("offers an upload prompt for an empty gallery in edit mode", () => {
    renderGallery([], true);

    expect(
      screen.getByRole("button", { name: "Upload image" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Or drop or paste an image here."),
    ).toBeInTheDocument();
  });

  it("makes the shown image the profile image when asked", async () => {
    const saved = [
      { ...cloneWars, isProfile: true },
      { ...rebels, isProfile: false },
    ];
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify(saved), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const onChange = renderGallery([cloneWars, rebels], true);

    fireEvent.click(screen.getByRole("tab", { name: "Clone Wars" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Set as profile image" }),
    );

    await waitFor(() => expect(onChange).toHaveBeenCalledWith(saved));
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe(
      `${API_URL}/projects/gallery-world/entities/ahsoka/images/img-1`,
    );
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(init.body as string)).toEqual({ isProfile: true });
  });

  it("keeps the caption editable while the label saves, so Tab lands in it", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>(() => {})),
    );
    renderGallery([cloneWars], true);
    const label = screen.getByRole("textbox", { name: "Image label" });
    const caption = screen.getByRole("textbox", { name: "Image caption" });

    label.focus();
    fireEvent.change(label, { target: { value: "Season 7" } });
    act(() => caption.focus());

    expect(caption).toBeEnabled();
    expect(caption).toHaveFocus();
  });

  it("saves a label and then a caption in order, showing the gallery as last saved", async () => {
    const afterLabel = [{ ...cloneWars, label: "Season 7" }];
    const afterCaption = [
      { ...cloneWars, label: "Season 7", caption: "On Mandalore" },
    ];
    const pending: Array<(response: Response) => void> = [];
    const fetchMock = vi.fn(
      () => new Promise<Response>((resolve) => pending.push(resolve)),
    );
    vi.stubGlobal("fetch", fetchMock);
    const onChange = renderGallery([cloneWars], true);
    const label = screen.getByRole("textbox", { name: "Image label" });
    const caption = screen.getByRole("textbox", { name: "Image caption" });

    label.focus();
    fireEvent.change(label, { target: { value: "Season 7" } });
    caption.focus();
    fireEvent.change(caption, { target: { value: "On Mandalore" } });
    caption.blur();

    // The caption is not sent until the label's save has answered.
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await act(async () => {});
    expect(fetchMock).toHaveBeenCalledTimes(1);
    pending[0]!(Response.json(afterLabel));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    pending[1]!(Response.json(afterCaption));
    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith(afterCaption),
    );

    const bodies = fetchMock.mock.calls.map((call) =>
      JSON.parse((call as unknown as [string, RequestInit])[1].body as string),
    );
    expect(bodies).toEqual([
      { label: "Season 7" },
      { caption: "On Mandalore" },
    ]);
  });

  it("asks before the page unloads while a typed label has not been sent, and not once its save answers", async () => {
    const pending: Array<(response: Response) => void> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>((resolve) => pending.push(resolve))),
    );
    // The record page shows the gallery each save answers with.
    function RecordPage() {
      const [gallery, setGallery] = useState([cloneWars]);
      return (
        <EntityGallery
          projectSlug="gallery-world"
          entitySlug="ahsoka"
          entityName="Ahsoka"
          icon={Users}
          gallery={gallery}
          editing
          onAnotherOpens={() => {}}
          onChange={setGallery}
        />
      );
    }
    render(<RecordPage />);
    const label = screen.getByRole("textbox", { name: "Image label" });
    const unload = () => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };

    label.focus();
    fireEvent.change(label, { target: { value: "Season 7" } });
    // Closing the tab does not move focus, so the label has not saved.
    expect(unload()).toBe(true);

    act(() => label.blur());
    expect(unload()).toBe(false);

    await waitFor(() => expect(pending).toHaveLength(1));
    await act(async () => {
      pending[0]!(Response.json([{ ...cloneWars, label: "Season 7" }]));
    });
    // The image's alt text is its label once the saved gallery is shown.
    await screen.findByAltText("Season 7");
    expect(unload()).toBe(false);
  });

  it("asks again before unloading when a label's save fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(Response.json({ message: "Down" }, { status: 503 })),
      ),
    );
    renderGallery([cloneWars], true);
    const label = screen.getByRole("textbox", { name: "Image label" });
    const unload = () => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };

    label.focus();
    fireEvent.change(label, { target: { value: "Season 7" } });
    act(() => label.blur());

    await screen.findByText("Down");
    expect(label).toHaveValue("Season 7");
    // The error shows just before the field counts as unsaved again.
    await waitFor(() => expect(unload()).toBe(true));
  });

  it("draws a repositioned image cropped where the user placed it", () => {
    renderGallery(
      [
        image("img-1", 0, {
          width: 300,
          height: 450,
          crop: { x: 50, y: 20 },
        }),
      ],
      false,
    );

    expect(screen.getByRole("img")).toHaveStyle({
      objectPosition: "50% 20%",
    });
  });

  describe("repositioning", () => {
    // jsdom lays nothing out: the avatar preview is given its real 96px size,
    // so a 300×400 portrait overflows it by 32px vertically.
    beforeEach(() => {
      vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
        DOMRect.fromRect({ width: 96, height: 96 }),
      );
      HTMLElement.prototype.setPointerCapture = vi.fn();
    });

    function dragAvatarDown(pixels: number) {
      const avatar = screen.getByRole("group", {
        name: "Image position in square avatars",
      });
      fireEvent.pointerDown(avatar, {
        button: 0,
        pointerId: 1,
        clientX: 0,
        clientY: 0,
      });
      fireEvent.pointerMove(avatar, {
        pointerId: 1,
        clientX: 0,
        clientY: pixels,
      });
      fireEvent.pointerUp(avatar, { pointerId: 1 });
    }

    it("saves the position chosen by dragging the avatar preview", async () => {
      const saved = [{ ...cloneWars, crop: { x: 50, y: 25 } }];
      const fetchMock = vi.fn(async () => Response.json(saved));
      vi.stubGlobal("fetch", fetchMock);
      const onChange = renderGallery([cloneWars], true);

      fireEvent.click(screen.getByRole("button", { name: "Reposition" }));
      // Dragging down a quarter of the 32px overflow shows more of the top.
      dragAvatarDown(8);
      fireEvent.click(screen.getByRole("button", { name: "Save position" }));

      await waitFor(() => expect(onChange).toHaveBeenCalledWith(saved));
      const [url, init] = fetchMock.mock.calls[0] as unknown as [
        string,
        RequestInit,
      ];
      expect(url).toBe(
        `${API_URL}/projects/gallery-world/entities/ahsoka/images/img-1`,
      );
      expect(JSON.parse(init.body as string)).toEqual({
        crop: { x: 50, y: 25 },
      });
      expect(
        await screen.findByRole("button", { name: "Reposition" }),
      ).toBeInTheDocument();
    });

    it("discards an unsaved position on Cancel", () => {
      const fetchMock = vi.fn();
      vi.stubGlobal("fetch", fetchMock);
      renderGallery([cloneWars], true);

      fireEvent.click(screen.getByRole("button", { name: "Reposition" }));
      dragAvatarDown(8);
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      fireEvent.click(screen.getByRole("button", { name: "Reposition" }));

      expect(
        screen
          .getByRole("group", { name: "Image position in square avatars" })
          .querySelector("img"),
      ).toHaveStyle({ objectPosition: "50% 50%" });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("asks before the page unloads only while a moved position is unsaved", () => {
      vi.stubGlobal("fetch", vi.fn());
      renderGallery([cloneWars], true);
      const unload = () => {
        const event = new Event("beforeunload", { cancelable: true });
        window.dispatchEvent(event);
        return event.defaultPrevented;
      };

      fireEvent.click(screen.getByRole("button", { name: "Reposition" }));
      expect(unload()).toBe(false);

      dragAvatarDown(8);
      expect(unload()).toBe(true);

      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      expect(unload()).toBe(false);
    });
  });

  it("shows the new order right away and saves it when the shown image moves later", async () => {
    const saved = [
      { ...rebels, position: 0 },
      { ...cloneWars, position: 1 },
      { ...unlabelled, position: 2 },
    ];
    let answer: (response: Response) => void = () => {};
    const fetchMock = vi.fn(
      () => new Promise<Response>((resolve) => (answer = resolve)),
    );
    vi.stubGlobal("fetch", fetchMock);
    const onChange = renderGallery([cloneWars, rebels, unlabelled], true);

    fireEvent.click(screen.getByRole("tab", { name: "Clone Wars" }));
    fireEvent.click(screen.getByRole("button", { name: "Move later" }));

    expect(thumbnails().map((thumb) => thumb.name)).toEqual([
      "Rebels (profile image)",
      "Clone Wars",
      "Image 3",
    ]);
    expect(selectedThumbnail()).toBe("Clone Wars");
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe(
      `${API_URL}/projects/gallery-world/entities/ahsoka/images/order`,
    );
    expect(init.method).toBe("PUT");
    expect(JSON.parse(init.body as string)).toEqual({
      imageIds: ["img-2", "img-1", "img-3"],
    });

    answer(Response.json(saved));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(saved));
  });
});
