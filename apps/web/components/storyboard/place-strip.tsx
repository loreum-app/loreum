"use client";

import { useState } from "react";
import type { ScenePlace } from "@loreum/types";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loreum/ui/select";
import { countedInSentence, percent, worksOf } from "@/lib/plotlines/places";

interface StripPoint {
  id: string;
  title: string;
  label: string | null;
  targetPosition: number | null;
  scenePlace?: ScenePlace | null;
}

const WIDTH = 600;
const LEFT = 56;
const RIGHT = WIDTH - 20;
const USUAL_Y = 27;
const YOURS_Y = 63;
const x = (position: number) => LEFT + position * (RIGHT - LEFT);

/**
 * Compares where each plot point usually falls with where its scene falls.
 * Percentages of different works can't share a line, so with scenes in
 * several works the writer picks which one to compare. Shows nothing for a
 * plotline without usual positions.
 */
export function PlaceStrip({ points }: { points: readonly StripPoint[] }) {
  const [chosenWork, setChosenWork] = useState<string | null>(null);
  const placed = points.flatMap((point) =>
    point.targetPosition === null
      ? []
      : [{ ...point, targetPosition: point.targetPosition }],
  );
  if (!placed.length) return null;

  const works = worksOf(placed);
  const work = works.find(({ id }) => id === chosenWork) ?? works[0];
  const placeOf = (point: StripPoint) =>
    point.scenePlace && point.scenePlace.work.id === work?.id
      ? point.scenePlace
      : null;
  const shown = placed.map(placeOf).find((place) => place !== null);

  return (
    <div className="rounded-xl border bg-card px-4 pt-3.5 pb-3">
      <div className="overflow-x-auto">
        <svg
          viewBox={`0 0 ${WIDTH} 92`}
          role="img"
          aria-label="Where each plot point usually falls, and where yours falls"
          className="block w-full min-w-[480px]"
        >
          <g className="fill-muted-foreground text-xs font-medium">
            <text x="0" y={USUAL_Y + 4}>
              Usual
            </text>
            <text x="0" y={YOURS_Y + 4}>
              Yours
            </text>
            {[0, 0.25, 0.5, 0.75, 1].map((position) => (
              <text
                key={position}
                x={x(position)}
                y="88"
                textAnchor={position === 1 ? "end" : "middle"}
                dx={position === 1 ? 16 : 0}
              >
                {percent(position)}
              </text>
            ))}
          </g>
          {[USUAL_Y, YOURS_Y].map((y) => (
            <line
              key={y}
              x1={LEFT}
              x2={RIGHT}
              y1={y}
              y2={y}
              strokeWidth="2"
              className="stroke-border"
            />
          ))}
          {placed.map((point) => {
            const place = placeOf(point);
            return (
              place && (
                <line
                  key={point.id}
                  x1={x(point.targetPosition)}
                  y1={USUAL_Y}
                  x2={x(place.position)}
                  y2={YOURS_Y}
                  strokeWidth="2"
                  className="stroke-signal/60"
                />
              )
            );
          })}
          {placed.map((point) => {
            const place = placeOf(point);
            return (
              <g key={point.id}>
                {place && (
                  <circle
                    cx={x(place.position)}
                    cy={YOURS_Y}
                    r="6"
                    className="fill-primary"
                  >
                    <title>{`${point.title}: ${percent(place.position)}`}</title>
                  </circle>
                )}
                <circle
                  cx={x(point.targetPosition)}
                  cy={USUAL_Y}
                  r="5"
                  strokeWidth="2"
                  className={`stroke-muted-foreground ${place ? "fill-primary" : "fill-card"}`}
                >
                  <title>{`${point.label ?? point.title}: ${percent(point.targetPosition)}`}</title>
                </circle>
              </g>
            );
          })}
        </svg>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-muted-foreground">
        {works.length > 1 && work && (
          <Select
            value={work.id}
            onValueChange={(id) => setChosenWork(id)}
            items={works.map(({ id, title }) => ({ value: id, label: title }))}
          >
            <SelectTrigger size="sm" aria-label="Work to compare">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {works.map(({ id, title }) => (
                <SelectItem key={id} value={id}>
                  {title}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <p>
          {shown
            ? countedInSentence(shown)
            : "Link a scene to a plot point to see where yours falls."}
        </p>
      </div>
    </div>
  );
}
