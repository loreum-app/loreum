import { cleanup, render, screen } from "@testing-library/react";
import { galaxyFixture } from "@/lib/galaxy/test-fixtures";
import { GalaxyView } from "./galaxy-view";

/**
 * How long the warm-up waits for the scene. The first map in a test worker
 * loads the map's interface, the scene, and the force layout on demand (each
 * import() goes through Vitest's module runner) and runs their code for the
 * first time. With the whole suite running, that took up to two seconds,
 * past Testing Library's one-second wait; later maps took under 0.6 s.
 */
const FIRST_MAP_TIMEOUT_MS = 8_000;

/**
 * Renders the map once and waits for its scene, so each test's own wait
 * covers only that test's render. Call it from beforeAll in a test file that
 * replaces the scene with a stub whose test id is "galaxy-scene", replaces
 * node-art's canvas drawing, and reports WebGL as available.
 *
 * It stands in for the browser APIs the map reads that jsdom lacks while it
 * renders, then restores them, the address, and local storage, where the
 * map caches its layout.
 */
export async function warmUpGalaxyMap(): Promise<void> {
  const address = window.location.href;
  const matchMedia = Object.getOwnPropertyDescriptor(window, "matchMedia");
  const fonts = Object.getOwnPropertyDescriptor(document, "fonts");
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }) as unknown as MediaQueryList;
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: { load: () => Promise.resolve([]) },
  });
  try {
    render(
      <GalaxyView
        payload={galaxyFixture()}
        audience="wiki"
        entityHref={(entity) => `/entities/${entity.slug}`}
        list={null}
      />,
    );
    await screen.findByTestId("galaxy-scene", undefined, {
      timeout: FIRST_MAP_TIMEOUT_MS,
    });
  } finally {
    cleanup();
    restoreProperty(window, "matchMedia", matchMedia);
    restoreProperty(document, "fonts", fonts);
    window.localStorage.clear();
    window.history.replaceState(null, "", address);
  }
}

function restoreProperty(
  target: object,
  name: string,
  descriptor: PropertyDescriptor | undefined,
) {
  if (descriptor) Object.defineProperty(target, name, descriptor);
  else Reflect.deleteProperty(target, name);
}
