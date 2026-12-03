import { describe, expect, it } from "vitest";
import {
  decodePathname,
  decodeRouteParam,
  decodeRouteParams,
} from "./route-params";

describe("decodeRouteParam", () => {
  it.each([
    ["%D1%84%D0%BE%D1%80%D1%82%D1%83%D0%BD%D0%B0", "фортуна"],
    ["%EC%9D%BC%EB%A0%A8%EB%B2%88%ED%98%B8", "일련번호"],
    ["star-wars", "star-wars"],
  ])("decodes the encoded slug %j to %j", (value, slug) => {
    expect(decodeRouteParam(value)).toBe(slug);
  });

  it("leaves a slug that is already decoded unchanged", () => {
    expect(decodeRouteParam("фортуна")).toBe("фортуна");
  });

  it.each([
    ["x%2Fy", "x%2Fy"],
    ["x/y?z", "x%2Fy%3Fz"],
    ["100%25", "100%25"],
  ])(
    "keeps %j percent-encoded because it decodes to characters no slug has",
    (value, result) => {
      expect(decodeRouteParam(value)).toBe(result);
    },
  );

  it("returns malformed percent-encoding unchanged", () => {
    expect(decodeRouteParam("%E0%A4%A")).toBe("%E0%A4%A");
  });
});

describe("decodeRouteParams", () => {
  it("decodes every param", () => {
    expect(
      decodeRouteParams({ slug: "%D1%84", entitySlug: "luke-skywalker" }),
    ).toEqual({ slug: "ф", entitySlug: "luke-skywalker" });
  });
});

describe("decodePathname", () => {
  it("decodes each segment and keeps the slashes between them", () => {
    expect(
      decodePathname("/projects/%D1%84%D0%BE/entities/%EC%9D%BC/x%2Fy"),
    ).toBe("/projects/фо/entities/일/x%2Fy");
  });
});
