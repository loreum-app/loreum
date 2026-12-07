/**
 * Whether this browser can create a WebGL context. Call it only in the browser
 * after mount (an effect), never during server rendering. It tries WebGL 2,
 * then WebGL 1, on a detached canvas and releases the context it gets, since
 * browsers cap how many live contexts a page may hold. A browser that throws
 * while creating the context, such as one whose GPU process has failed,
 * counts as having no WebGL.
 */
export function detectWebGL(): boolean {
  try {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
    if (!context) return false;
    context.getExtension("WEBGL_lose_context")?.loseContext();
    return true;
  } catch {
    return false;
  }
}
