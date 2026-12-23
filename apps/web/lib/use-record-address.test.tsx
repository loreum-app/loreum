import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { useRecordAddress } from "./use-record-address";

let pathname: string;
vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
  useParams: () => ({}),
}));

beforeEach(() => {
  pathname = "/projects/reach/quests/the-quiet-relay";
  window.history.replaceState(null, "", pathname);
});

it("shows a renamed record's address and keeps asking for the slug it loaded", () => {
  const { result, rerender } = renderHook(() => useRecordAddress());
  const loud = "/projects/reach/quests/the-loud-relay";
  act(() => result.current.follow("the-loud-relay", loud));
  expect(window.location.pathname).toBe(loud);
  expect(result.current.slug).toBe("the-quiet-relay");
  // The router reports the new pathname a render later.
  pathname = loud;
  rerender();
  expect(result.current.slug).toBe("the-quiet-relay");
});

it("loads another record that took the renamed one's old slug", () => {
  const { result, rerender } = renderHook(() => useRecordAddress());
  const { visit } = result.current;
  const loud = "/projects/reach/quests/the-loud-relay";
  act(() => result.current.follow("the-loud-relay", loud));
  pathname = loud;
  rerender();
  expect(result.current.visit).toBe(visit);
  pathname = "/projects/reach/quests/the-quiet-relay";
  rerender();
  expect(result.current.slug).toBe("the-quiet-relay");
  expect(result.current.visit).not.toBe(visit);
});

it("asks for the new slug when the page is opened again", () => {
  pathname = "/projects/reach/quests/the-loud-relay";
  const { result } = renderHook(() => useRecordAddress());
  expect(result.current.slug).toBe("the-loud-relay");
});

it("asks for another record's slug after going to it", () => {
  const { result, rerender } = renderHook(() => useRecordAddress());
  pathname = "/projects/reach/quests/old-debts";
  rerender();
  expect(result.current.slug).toBe("old-debts");
});
