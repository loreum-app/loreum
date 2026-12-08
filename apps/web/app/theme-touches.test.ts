import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const themesCss = readFileSync(path.resolve(__dirname, "themes.css"), "utf8");

/** Renders markup under <html data-project-theme={pageTheme}> with themes.css. */
function renderInTheme(pageTheme: string, markup: string) {
  document.documentElement.setAttribute("data-project-theme", pageTheme);
  document.head.innerHTML = `<style>${themesCss}</style>`;
  document.body.innerHTML = markup;
}

const style = (selector: string) =>
  getComputedStyle(document.querySelector(selector)!);

afterEach(() => {
  document.documentElement.removeAttribute("data-project-theme");
  document.head.innerHTML = "";
  document.body.innerHTML = "";
});

describe("theme touches", () => {
  it("styles a Console page's headings", () => {
    renderInTheme("console", `<h1 id="page">World</h1>`);
    expect(style("#page").textTransform).toBe("uppercase");
  });

  it("gives a Loreum preview inside a Fantasy page none of Fantasy's touches", () => {
    renderInTheme(
      "fantasy",
      `<h1 id="page" style="font-size: 10px">World</h1>` +
        `<div data-project-theme="loreum"><h1 id="preview" style="font-size: 10px">Aa</h1></div>`,
    );
    // Fantasy spaces headings at 0.02em, which is 0.2px at 10px.
    expect(style("#page").letterSpacing).toBe("0.2px");
    expect(style("#preview").letterSpacing).toBe("normal");
  });

  it("gives a Loreum preview inside a Console page none of Console's touches", () => {
    renderInTheme(
      "console",
      `<div data-project-theme="loreum"><h1 id="preview">Aa</h1></div>`,
    );
    expect(style("#preview").textTransform).toBe("none");
  });

  it("draws a galaxy label on a Flat page as a pill, and one in a Loreum preview inside it with no pill", () => {
    renderInTheme(
      "flat",
      `<div data-slot="galaxy-label" id="page">Luke Skywalker</div>` +
        `<div data-project-theme="loreum"><div data-slot="galaxy-label" id="preview">Luke Skywalker</div></div>`,
    );
    // jsdom does not compute text-shadow: none, so the glow's removal is checked in the browser.
    expect({
      padding: style("#page").padding,
      borderRadius: style("#page").borderRadius,
      fontWeight: style("#page").fontWeight,
    }).toEqual({ padding: "1px 5px", borderRadius: "4px", fontWeight: "600" });
    expect({
      padding: style("#preview").padding,
      borderRadius: style("#preview").borderRadius,
      fontWeight: style("#preview").fontWeight,
    }).toEqual({ padding: "0", borderRadius: "", fontWeight: "normal" });
  });

  it("sets galaxy labels on a Fantasy page in italic, except the upright focus label", () => {
    renderInTheme(
      "fantasy",
      `<div data-slot="galaxy-label" data-kind="entity" id="entity">Tatooine</div>` +
        `<div data-slot="galaxy-label" data-kind="focus" id="focus">Luke Skywalker</div>`,
    );
    expect({
      entity: style("#entity").fontStyle,
      focus: style("#focus").fontStyle,
    }).toEqual({ entity: "italic", focus: "normal" });
  });

  it("sets galaxy labels on a Console page in spaced capitals, with relationship labels as pills", () => {
    renderInTheme(
      "console",
      `<div data-slot="galaxy-label" data-kind="entity" id="entity">Tatooine</div>` +
        `<div data-slot="galaxy-label" data-kind="relationship" id="relationship">Son of</div>`,
    );
    // The letter spacing is 0.06em at the 10.5px label size.
    expect({
      textTransform: style("#entity").textTransform,
      letterSpacing: style("#entity").letterSpacing,
    }).toEqual({ textTransform: "uppercase", letterSpacing: "0.63px" });
    expect({
      textTransform: style("#relationship").textTransform,
      borderRadius: style("#relationship").borderRadius,
      padding: style("#relationship").padding,
    }).toEqual({
      textTransform: "uppercase",
      borderRadius: "999px",
      padding: "3px 6px",
    });
  });

  it("gives a Fantasy preview inside a Console page Fantasy's touches", () => {
    renderInTheme(
      "console",
      `<div data-project-theme="fantasy"><h1 id="preview" style="font-size: 10px">Aa</h1></div>`,
    );
    expect(style("#preview").textTransform).toBe("none");
    expect(style("#preview").letterSpacing).toBe("0.2px");
  });
});
