import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { API_URL } from "@/lib/api";
import { EntityPortrait, EntityThumb } from "./entity-image";

describe("EntityThumb", () => {
  it("draws a type's icon in its color, and ignores a stored color that isn't a hex color", () => {
    const icons = (color: string) =>
      renderToStaticMarkup(
        <>
          <EntityThumb
            imageUrl={null}
            imageCrop={null}
            type="LOCATION"
            builtInColor={color}
          />
          <EntityThumb
            imageUrl={null}
            imageCrop={null}
            type="ITEM"
            itemType={{ icon: null, color }}
          />
        </>,
      );

    expect(icons("#3366cc").match(/color:#3366cc/g)).toHaveLength(2);
    expect(icons("red;position:fixed")).not.toContain("position:fixed");
  });

  it("loads the 160-pixel copy of an uploaded image, sized for its slot", () => {
    const { container } = render(
      <EntityThumb
        imageCrop={null}
        imageUrl={`${API_URL}/images/cm1abc`}
        type="CHARACTER"
        size="xs"
      />,
    );

    const img = container.querySelector("img")!;
    expect(img.getAttribute("src")).toBe(`${API_URL}/images/cm1abc?w=160`);
    expect(img.getAttribute("sizes")).toBe("28px");
    expect(img.getAttribute("srcset")).toContain(
      `${API_URL}/images/cm1abc?w=160 160w`,
    );
  });

  it("crops the square at the position chosen for the profile image", () => {
    const { container } = render(
      <EntityThumb
        imageUrl={`${API_URL}/images/cm1abc`}
        imageCrop={{ x: 50, y: 15 }}
        type="CHARACTER"
      />,
    );

    expect(container.querySelector("img")).toHaveStyle({
      objectPosition: "50% 15%",
    });
  });

  it("shows an external image URL as written", () => {
    const { container } = render(
      <EntityThumb
        imageCrop={null}
        imageUrl="https://example.com/a.png"
        type="CHARACTER"
      />,
    );

    const img = container.querySelector("img")!;
    expect(img.getAttribute("src")).toBe("https://example.com/a.png");
    expect(img.hasAttribute("srcset")).toBe(false);
  });

  it("draws a built-in type's icon in the color chosen for it", () => {
    const { container } = render(
      <EntityThumb
        imageCrop={null}
        imageUrl={null}
        type="LOCATION"
        builtInColor="#22c55e"
      />,
    );

    const icon = container.querySelector("svg.lucide-map-pin") as SVGElement;
    expect(icon.style.color).toBe("rgb(34, 197, 94)");
  });
});

describe("EntityPortrait", () => {
  it("loads the 640-pixel copy of an uploaded image", () => {
    render(
      <EntityPortrait
        imageCrop={null}
        imageUrl={`${API_URL}/images/cm1abc`}
        name="Ahsoka"
      />,
    );

    expect(screen.getByRole("img", { name: "Ahsoka" })).toHaveAttribute(
      "src",
      `${API_URL}/images/cm1abc?w=640`,
    );
  });

  it("renders nothing for an entry without an image", () => {
    const { container } = render(
      <EntityPortrait imageCrop={null} imageUrl={null} name="Ahsoka" />,
    );

    expect(container).toBeEmptyDOMElement();
  });
});
