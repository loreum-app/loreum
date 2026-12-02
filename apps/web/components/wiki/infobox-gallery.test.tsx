import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { WikiGalleryImage } from "@loreum/types";
import { API_URL } from "@/lib/api";
import { InfoboxGallery } from "./infobox-gallery";

function image(
  imageId: string,
  extra: Partial<WikiGalleryImage> = {},
): WikiGalleryImage {
  return {
    imageId,
    url: `${API_URL}/images/${imageId}`,
    label: null,
    caption: null,
    isProfile: false,
    crop: { x: 50, y: 50 },
    width: 300,
    height: 400,
    ...extra,
  };
}

const gallery = [
  image("img-1", { label: "Clone Wars", isProfile: true }),
  image("img-2", { label: "Rebels", caption: "Older, on Lothal" }),
];

describe("InfoboxGallery", () => {
  it("steps to the next image and shows its caption", () => {
    render(
      <InfoboxGallery
        gallery={gallery}
        imageUrl={null}
        imageCrop={null}
        name="Ahsoka"
      />,
    );

    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Clone Wars (profile image)",
      "Rebels",
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Next image" }));

    expect(screen.getByRole("tab", { selected: true })).toHaveTextContent(
      "Rebels",
    );
    expect(
      screen.getByRole("img", { name: "Older, on Lothal" }),
    ).toHaveAttribute("src", `${API_URL}/images/img-2?w=640`);
    expect(screen.getByText("Older, on Lothal")).toBeInTheDocument();
  });

  it("opens the shown image in the full-size viewer", async () => {
    render(
      <InfoboxGallery
        gallery={gallery}
        imageUrl={null}
        imageCrop={null}
        name="Ahsoka"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "View full size" }));

    const viewer = await screen.findByRole("dialog");
    expect(within(viewer).getByRole("heading", { level: 2 })).toHaveTextContent(
      "Clone Wars",
    );
    expect(within(viewer).getByRole("img")).toHaveAttribute(
      "src",
      `${API_URL}/images/img-1?w=1600`,
    );
  });
});
