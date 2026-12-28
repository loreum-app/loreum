import { act, render, screen } from "@testing-library/react";
import { useReducer, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { buildGalaxyModel } from "@/lib/galaxy/model";
import { galaxyReducer, initialGalaxyState } from "@/lib/galaxy/state";
import { galaxyFixture } from "@/lib/galaxy/test-fixtures";
import { GalaxyMobile } from "./galaxy-mobile";

// jsdom can't drive Base UI's swipe gestures, so this stand-in drawer hands
// its props to the test, which then calls them the way Base UI does.
type DrawerProps = {
  open: boolean;
  snapPoint: number;
  onOpenChange: (
    open: boolean,
    event: { reason: string; cancel: () => void; allowPropagation: () => void },
  ) => void;
  onSnapPointChange: (point: number | null) => void;
  children?: ReactNode;
};
const drawerProps: { current: DrawerProps | null } = { current: null };

vi.mock("@loreum/ui/drawer", () => ({
  Drawer: (props: DrawerProps) => {
    drawerProps.current = props;
    return (
      <div
        data-testid="drawer"
        data-open={props.open}
        data-snap={props.snapPoint}
      />
    );
  },
  DrawerContent: () => null,
  DrawerHeader: () => null,
  DrawerTitle: () => null,
}));

const model = buildGalaxyModel(galaxyFixture());
const reducer = galaxyReducer(model, { reducedMotion: false, editable: false });

function PhoneLayout() {
  const [state, dispatch] = useReducer(
    reducer,
    initialGalaxyState(
      model,
      { focusId: "luke", year: null },
      { mobile: true },
    ),
  );
  return (
    <GalaxyMobile
      state={state}
      dispatch={dispatch}
      short={false}
      focused={state.focusId !== null}
      topBar={null}
      timeline={null}
      map={null}
      browser={null}
      details={null}
      legend={null}
      viewControls={null}
      notice={null}
      searchFocusRequested={false}
    />
  );
}

const swipeEvent = () => ({
  reason: "swipe",
  cancel: vi.fn(),
  allowPropagation: vi.fn(),
});

describe("GalaxyMobile drawer wiring", () => {
  it("stays closed when Base UI resets the snap point after a swipe close", () => {
    render(<PhoneLayout />);
    expect(screen.getByTestId("drawer")).toHaveAttribute("data-open", "true");

    // Base UI's order on a swipe close: the snap point clears, the drawer
    // closes, and then the root resets the snap point to its default.
    act(() => {
      const props = drawerProps.current!;
      props.onSnapPointChange(null);
      props.onOpenChange(false, swipeEvent());
      props.onSnapPointChange(0.45);
    });

    expect(screen.getByTestId("drawer")).toHaveAttribute("data-open", "false");
  });

  it("moves the drawer to full height when it is swiped up", () => {
    render(<PhoneLayout />);
    act(() => drawerProps.current!.onSnapPointChange(1));
    expect(screen.getByTestId("drawer")).toHaveAttribute("data-snap", "1");
  });

  it("keeps the drawer open on an Escape that Base UI reports, and lets the key through", () => {
    render(<PhoneLayout />);
    const escape = { ...swipeEvent(), reason: "escape-key" };
    act(() => drawerProps.current!.onOpenChange(false, escape));
    expect(screen.getByTestId("drawer")).toHaveAttribute("data-open", "true");
    expect(escape.cancel).toHaveBeenCalledOnce();
    expect(escape.allowPropagation).toHaveBeenCalledOnce();
  });
});
