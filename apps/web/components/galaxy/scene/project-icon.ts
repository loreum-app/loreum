import { Vector3, type Camera } from "three";

/*
 * Where a node's icon falls on screen, shared by the fade (node-sprites) and
 * the labels (label-layer) so both judge overlaps the same way.
 */

/** Vectors and the result projectIcon reuses, so a frame loop allocates nothing. */
export interface IconScratch {
  centre: Vector3;
  rim: Vector3;
  right: Vector3;
  /** The last projected icon's centre and radius, in px. */
  icon: { x: number; y: number; radius: number };
}

export function createIconScratch(): IconScratch {
  return {
    centre: new Vector3(),
    rim: new Vector3(),
    right: new Vector3(),
    icon: { x: 0, y: 0, radius: 0 },
  };
}

/**
 * Projects an icon of `radius` world units centred on `position` to a canvas
 * of `size` px, writing its centre and radius in px to scratch.icon. Returns
 * false, leaving scratch.icon unchanged, when the centre is behind the
 * camera or past the far plane. The camera's matrices must be current.
 */
export function projectIcon(
  position: Vector3,
  radius: number,
  camera: Camera,
  size: { width: number; height: number },
  scratch: IconScratch,
): boolean {
  const centre = scratch.centre.copy(position).project(camera);
  if (centre.z < -1 || centre.z > 1) return false;
  scratch.right.setFromMatrixColumn(camera.matrixWorld, 0);
  const rim = scratch.rim
    .copy(scratch.right)
    .multiplyScalar(radius)
    .add(position)
    .project(camera);
  const x = ((centre.x + 1) / 2) * size.width;
  const y = ((1 - centre.y) / 2) * size.height;
  scratch.icon.x = x;
  scratch.icon.y = y;
  scratch.icon.radius = Math.hypot(
    ((rim.x + 1) / 2) * size.width - x,
    ((1 - rim.y) / 2) * size.height - y,
  );
  return true;
}
