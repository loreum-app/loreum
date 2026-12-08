let detected: boolean | undefined;

/**
 * Whether this browser can create a WebGL context. Call it only in the browser
 * after mount (an effect), never during server rendering. The first call tries
 * WebGL 2, then WebGL 1, on a detached canvas and releases the context it
 * gets, since browsers cap how many live contexts a page may hold; later calls
 * return the remembered answer without creating another context. A browser
 * that throws while creating the context, such as one whose GPU process has
 * failed, counts as having no WebGL.
 */
export function detectWebGL(): boolean {
  detected ??= probeWebGL();
  return detected;
}

/** Forgets the remembered answer so the next detectWebGL call probes again. For tests. */
export function resetWebGLDetection(): void {
  detected = undefined;
}

function probeWebGL(): boolean {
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
