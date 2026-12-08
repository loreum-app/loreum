import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import ProjectLayout from "./layout";

const cookieValue = vi.hoisted(() => ({
  current: undefined as string | undefined,
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === "loreum-project-theme" && cookieValue.current !== undefined
        ? { name, value: cookieValue.current }
        : undefined,
  }),
}));

vi.mock("./project-workspace-layout", () => ({
  ProjectWorkspaceLayout: ({ children }: { children: React.ReactNode }) =>
    children,
}));

async function renderLayout(slug: string) {
  return renderToStaticMarkup(
    await ProjectLayout({
      params: Promise.resolve({ slug }),
      children: <p>workspace</p>,
    }),
  );
}

describe("the project workspace's server layout", () => {
  it("renders the remembered theme script with the decoded slug of a world in another script", async () => {
    cookieValue.current = "console";
    const markup = await renderLayout(
      "%D1%84%D0%BE%D1%80%D1%82%D1%83%D0%BD%D0%B0",
    );
    expect(markup).toBe(
      '<script>window.__loreumTheme&&window.__loreumTheme.applyProjectTheme("console","фортуна")</script><p>workspace</p>',
    );
  });

  it("renders no theme script on a first visit, so the runtime keeps the page hidden until the project loads", async () => {
    cookieValue.current = undefined;
    expect(await renderLayout("ashen")).toBe("<p>workspace</p>");
  });

  it("ignores a cookie that holds no known theme", async () => {
    cookieValue.current = "neon";
    expect(await renderLayout("ashen")).toBe("<p>workspace</p>");
  });
});
