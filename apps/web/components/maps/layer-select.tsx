"use client";

import type { MapLayer } from "@loreum/types";
import { Label } from "@loreum/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loreum/ui/select";

const BASE = "base";

/** Chooses the layer something on the map is on; null is the base map. */
export function LayerSelect({
  id,
  label,
  layers,
  value,
  onChange,
}: {
  id: string;
  label: string;
  layers: readonly MapLayer[];
  value: string | null;
  onChange: (layerId: string | null) => void;
}) {
  const names: Record<string, string> = {
    [BASE]: "Base map",
    ...Object.fromEntries(
      layers.map((layer) => [
        layer.id,
        layer.secret ? `${layer.name} (secret)` : layer.name,
      ]),
    ),
  };
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className="text-xs">
        {label}
      </Label>
      <Select
        items={names}
        value={value !== null && value in names ? value : BASE}
        onValueChange={(next) => next && onChange(next === BASE ? null : next)}
      >
        <SelectTrigger id={id} aria-label={label} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {[BASE, ...layers.map((layer) => layer.id)].map((key) => (
            <SelectItem key={key} value={key}>
              {names[key]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
