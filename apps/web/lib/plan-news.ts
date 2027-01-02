/**
 * Tells every open Loreum tab of this browser, this one included, that the
 * account may be on another plan now. AuthProvider listens and reads the plan
 * again. Tabs in other browsers read it when they get focus.
 */
const CHANNEL = "loreum:plan";

export function announcePlan(): void {
  if (typeof BroadcastChannel === "undefined") return;
  // A channel never hears itself, so a new one also reaches this tab.
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage("changed");
  channel.close();
}

/** Calls `changed` on every announcement, until the returned function runs. */
export function onPlanNews(changed: () => void): () => void {
  if (typeof BroadcastChannel === "undefined") return () => {};
  const channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = changed;
  return () => channel.close();
}
