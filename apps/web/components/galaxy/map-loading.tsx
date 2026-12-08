/** The box the map fills: the page gives it its height. */
export const MAP_CONTAINER = "relative h-full overflow-hidden";

/** The map's loading state, shown until the scene and its layout are ready. */
export function MapLoading() {
  return (
    <div
      role="status"
      className="absolute inset-0 grid place-items-center text-sm text-muted-foreground"
    >
      Loading the relationship map
    </div>
  );
}
