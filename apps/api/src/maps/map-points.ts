import { BadRequestException } from "@nestjs/common";
import type { MapPoint } from "@loreum/types";

/** A point as stored in a JSON column. */
export type StoredPoint = { x: number; y: number };

/**
 * Points as stored: only x and y, checked to be on the image. `what` names
 * one of them in the refusal, such as "A waypoint".
 */
export function pointsOnImage(
  points: readonly MapPoint[],
  what: string,
): StoredPoint[] {
  return points.map((point) => {
    for (const value of [point?.x, point?.y]) {
      if (
        typeof value !== "number" ||
        !Number.isFinite(value) ||
        value < 0 ||
        value > 1
      ) {
        throw new BadRequestException(
          `${what}'s x and y are fractions of the image, from 0 to 1.`,
        );
      }
    }
    return { x: point.x, y: point.y };
  });
}

/** The points in a JSON column. `what` names the row when they are malformed. */
export function storedPoints(what: string, value: unknown): MapPoint[] {
  if (
    !Array.isArray(value) ||
    !value.every(
      (point: unknown) =>
        typeof point === "object" &&
        point !== null &&
        typeof (point as MapPoint).x === "number" &&
        typeof (point as MapPoint).y === "number",
    )
  ) {
    throw new Error(`${what} has malformed points`);
  }
  return value.map((point: MapPoint) => ({ x: point.x, y: point.y }));
}
