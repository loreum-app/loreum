import { runLayoutRequest } from "./force-layout";
import type { LayoutRequest } from "./layout";

// Runs the force layout off the main thread; useGalaxyLayout starts it.
self.onmessage = (event: MessageEvent<LayoutRequest>) => {
  self.postMessage(runLayoutRequest(event.data));
};
