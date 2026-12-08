import { beforeEach, describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { applyProjectTheme, clearProjectTheme } from "./runtime";
import {
  installMatchMedia,
  installThemeRuntime,
  resetThemeDom,
} from "./test-support";
import { useProjectTheme } from "./use-project-theme";

beforeEach(() => {
  resetThemeDom();
  installMatchMedia(false);
  installThemeRuntime("/");
});

describe("useProjectTheme", () => {
  it("follows a world's theme and mode, and reports Loreum once the world is left", async () => {
    const { result } = renderHook(() => useProjectTheme());
    expect(result.current).toEqual({ theme: "loreum", mode: "light" });
    await act(async () => applyProjectTheme("console", "ashen"));
    expect(result.current).toEqual({ theme: "console", mode: "dark" });
    await act(async () => clearProjectTheme());
    expect(result.current).toEqual({ theme: "loreum", mode: "light" });
  });
});
