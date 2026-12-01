import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { API_URL } from "@/lib/api";
import { RichText } from "./rich-text";

describe("RichText", () => {
  it("loads an uploaded image written as image:<id> from the API", () => {
    render(<RichText>{"The coast.\n\n![The harbour](image:cm1abc)"}</RichText>);

    expect(screen.getByRole("img", { name: "The harbour" })).toHaveAttribute(
      "src",
      `${API_URL}/images/cm1abc`,
    );
  });

  it("keeps an external image URL as written", () => {
    render(<RichText>{"![Map](https://example.com/map.png)"}</RichText>);

    expect(screen.getByRole("img", { name: "Map" })).toHaveAttribute(
      "src",
      "https://example.com/map.png",
    );
  });
});
