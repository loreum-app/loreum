import { renderToReadableStream } from "react-dom/server.edge";

/**
 * Renders a server component tree, async components included, into a
 * detached element for queries. The test renderer can't await async
 * components such as RichText, which resolves references while rendering.
 */
export async function renderServer(
  node: React.ReactNode,
): Promise<HTMLElement> {
  const stream = await renderToReadableStream(node);
  await stream.allReady;
  const container = document.createElement("div");
  container.innerHTML = await new Response(stream).text();
  return container;
}
