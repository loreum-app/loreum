import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import type { FieldDefinition } from "@loreum/types";
import { customFieldRows } from "./parts";

const homepage: FieldDefinition = {
  key: "homepage",
  label: "Homepage",
  type: "url",
};

function renderValue(value: string) {
  const [row] = customFieldRows([homepage], { homepage: value });
  return render(<>{row!.value}</>);
}

describe("customFieldRows", () => {
  it("links an http or https URL field value", () => {
    renderValue("https://mira.example/about");

    expect(screen.getByRole("link").getAttribute("href")).toBe(
      "https://mira.example/about",
    );
    expect(screen.getByRole("link").textContent).toBe("mira.example/about");
    expect(screen.getByRole("link").getAttribute("rel")).toBe(
      "noopener noreferrer nofollow ugc",
    );
  });

  it("shows a stored javascript: URL as plain text, not a link", () => {
    const { container } = renderValue("javascript:alert(document.cookie)");

    expect(screen.queryByRole("link")).toBeNull();
    expect(container.textContent).toBe("javascript:alert(document.cookie)");
  });
});
