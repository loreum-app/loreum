"use client";

import { useMemo, type ReactNode } from "react";
import { ListTree, X } from "lucide-react";
import type { EntityType } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { SignalDot, SignalFrame } from "@/components/signal-panel";
import { nodeShape } from "@/lib/galaxy/scene-style";
import type { SceneTheme } from "@/lib/themes/scene";
import { drawNode } from "./scene/node-art";

export interface GalaxyLegendProps {
  scene: SceneTheme;
  /** The loaded display font family the scene draws node initials in. */
  displayFont: string;
  /** Phones have no keyboard, so the key hints are left out. */
  mobile: boolean;
  /** Hides the legend; ShowLegendButton then takes its place. */
  onHide: () => void;
}

const TYPES: readonly { type: EntityType; name: string }[] = [
  { type: "CHARACTER", name: "Character" },
  { type: "LOCATION", name: "Location" },
  { type: "ORGANIZATION", name: "Organization" },
  { type: "ITEM", name: "Item" },
];

/** Icons are drawn at this size and shown smaller, so they stay sharp on dense screens. */
const ICON_SIZE = 64;

function Key({ label, children }: { label: string; children: ReactNode }) {
  return (
    <kbd className="rounded-sm border px-1 font-mono text-[10.5px]">
      <span aria-hidden>{children}</span>
      <span className="sr-only">{label}</span>
    </kbd>
  );
}

/**
 * The button that shows the legend again, in the corner the legend takes.
 */
export function ShowLegendButton({ onShow }: { onShow: () => void }) {
  return (
    <Button
      variant="outline"
      size="icon"
      className="size-9 bg-card/90 backdrop-blur pointer-coarse:size-11"
      aria-label="Show legend"
      onClick={onShow}
    >
      <ListTree />
    </Button>
  );
}

/**
 * What the map's shapes, lines, and grey mean, with one icon per built-in
 * type drawn as the scene draws its nodes. Mount it once `displayFont` has
 * loaded, since the icons draw their initials in it.
 */
export function GalaxyLegend({
  scene,
  displayFont,
  mobile,
  onHide,
}: GalaxyLegendProps) {
  // Drawn during render: the legend renders only in the browser, after the
  // map has hydrated and the font has loaded.
  const icons = useMemo((): ReadonlyMap<EntityType, string> => {
    const font = { family: displayFont, weight: scene.labelWeight };
    return new Map(
      TYPES.map(({ type, name }) => [
        type,
        drawNode(
          scene,
          font,
          {
            name,
            shape: nodeShape(scene.nodeArtwork, type),
            color: scene.typeColors[type],
          },
          null,
          null,
          ICON_SIZE,
        ).toDataURL(),
      ]),
    );
  }, [scene, displayFont]);

  return (
    <section aria-label="Legend">
      <SignalFrame className="w-max max-w-80 bg-card/90 px-3 py-2.5 text-xs backdrop-blur">
        <div className="-mt-1 -mr-1.5 mb-1 flex items-center justify-between gap-3">
          <span className="eyebrow flex items-center gap-2 text-muted-foreground">
            <SignalDot />
            Legend
          </span>
          <Button
            variant="ghost"
            size="icon"
            className="size-6 pointer-coarse:size-11"
            aria-label="Hide legend"
            onClick={onHide}
          >
            <X />
          </Button>
        </div>
        <ul className="grid grid-cols-[auto_auto] gap-x-3.5 gap-y-1.5 text-muted-foreground">
          {TYPES.map(({ type, name }) => (
            <li key={type} className="flex items-center gap-2">
              {/* eslint-disable-next-line @next/next/no-img-element -- a data URL drawn on a canvas */}
              <img src={icons.get(type)} alt="" className="size-4.5" />
              {name}
            </li>
          ))}
          <li className="flex items-center gap-2">
            <span
              aria-hidden
              className="w-4.5 border-t-2"
              style={{ borderColor: scene.signal }}
            />
            Focused
          </li>
          <li className="flex items-center gap-2">
            <span
              aria-hidden
              className="w-4.5 border-t-[1.5px]"
              style={{ borderColor: scene.edge.color }}
            />
            Active now
          </li>
          <li className="col-span-full">Grey means died or destroyed</li>
        </ul>
        {!mobile && (
          <p className="mt-1.5 border-t pt-1.5 text-[11.5px] text-muted-foreground/80">
            <Key label="Slash">/</Key> search, <Key label="Escape">Esc</Key>{" "}
            clear, <Key label="Left arrow">←</Key>{" "}
            <Key label="Right arrow">→</Key> year, and{" "}
            <Key label="Space">Space</Key> play
          </p>
        )}
      </SignalFrame>
    </section>
  );
}
