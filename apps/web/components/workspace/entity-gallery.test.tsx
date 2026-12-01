import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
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
      onChange={onChange}
    />,
  );
  return onChange;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("EntityGallery", () => {
  it("opens on the profile image with a labelled tab per image", () => {
    renderGallery([cloneWars, rebels], false);

    expect(
      screen
        .getAllByRole("tab")
        .map((tab) => [tab.textContent, tab.getAttribute("aria-selected")]),
    ).toEqual([
      ["Clone Wars", "false"],
      ["Rebels", "true"],
    ]);
    expect(
      screen.getByRole("img", { name: "Older, on Lothal" }),
    ).toHaveAttribute("src", `${API_URL}/images/img-2?w=640`);
    expect(screen.getByText("Older, on Lothal")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /profile image/i }),
    ).not.toBeInTheDocument();
  });

  it("shows another image when its tab is chosen", () => {
    renderGallery([cloneWars, rebels], false);

    fireEvent.click(screen.getByRole("tab", { name: "Clone Wars" }));

    expect(screen.getByRole("img", { name: "Clone Wars" })).toHaveAttribute(
      "src",
      `${API_URL}/images/img-1?w=640`,
    );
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
});
