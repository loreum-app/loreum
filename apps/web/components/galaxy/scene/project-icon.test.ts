import { PerspectiveCamera, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { createIconScratch, projectIcon } from "./project-icon";

// A 90° camera 100 units from the origin on a 200 x 200 px canvas: one world
// unit at the origin is one px.
function camera(): PerspectiveCamera {
  const result = new PerspectiveCamera(90, 1, 1, 1000);
  result.position.set(0, 0, 100);
  result.lookAt(0, 0, 0);
  result.updateMatrixWorld();
  return result;
}

describe("projectIcon", () => {
  const size = { width: 200, height: 200 };

  it("writes an icon's centre and radius on screen in px", () => {
    const scratch = createIconScratch();
    expect(
      projectIcon(new Vector3(20, 10, 0), 10, camera(), size, scratch),
    ).toBe(true);
    expect(scratch.icon.x).toBeCloseTo(120, 6);
    expect(scratch.icon.y).toBeCloseTo(90, 6);
    expect(scratch.icon.radius).toBeCloseTo(10, 6);
  });

  it("reports an icon behind the camera as not on screen", () => {
    expect(
      projectIcon(
        new Vector3(0, 0, 200),
        10,
        camera(),
        size,
        createIconScratch(),
      ),
    ).toBe(false);
  });
});
