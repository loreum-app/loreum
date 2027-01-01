import { expect, it } from "vitest";
import { buttonVariants } from "./button";

it("gives a link the border of the outline variant, without the transparent one", () => {
  const classes = buttonVariants({ variant: "outline" }).split(" ");
  expect(classes).toContain("border-border");
  expect(classes).not.toContain("border-transparent");
});
