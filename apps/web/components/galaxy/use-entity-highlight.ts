import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  type FocusEvent,
  type PointerEvent,
} from "react";
import type { GalaxyAction } from "@/lib/galaxy/state";

/**
 * Highlights an entity on the map while the mouse, a pen, or the keyboard is
 * on its row in a panel. `highlight(id)` gives the row's button its handlers.
 * `rowsShown` holds the entities that have a row: a row that goes away fires
 * no leave or blur event, so its highlight is cleared here, and so it is when
 * the panel closes. Touch has no hover, so a tap highlights nothing.
 */
export function useEntityHighlight(
  dispatch: (action: GalaxyAction) => void,
  rowsShown: ReadonlySet<string>,
) {
  const highlighted = useRef<string | null>(null);
  const latest = useRef(dispatch);
  useLayoutEffect(() => {
    latest.current = dispatch;
  });
  const set = useCallback((id: string | null) => {
    highlighted.current = id;
    latest.current({ type: "hover", id });
  }, []);

  useEffect(() => {
    const id = highlighted.current;
    if (id !== null && !rowsShown.has(id)) set(null);
  }, [rowsShown, set]);
  useEffect(
    () => () => {
      if (highlighted.current !== null) set(null);
    },
    [set],
  );

  return useCallback(
    (id: string) => ({
      onPointerEnter: (event: PointerEvent) => {
        if (event.pointerType !== "touch") set(id);
      },
      onPointerLeave: (event: PointerEvent) => {
        if (event.pointerType !== "touch") set(null);
      },
      onFocus: (event: FocusEvent) => {
        // A click focuses the button too; only a keyboard's focus shows.
        if (event.currentTarget.matches(":focus-visible")) set(id);
      },
      onBlur: () => {
        if (highlighted.current === id) set(null);
      },
    }),
    [set],
  );
}
