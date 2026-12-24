"use client";

import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, Ellipsis, Plus, Trash2 } from "lucide-react";
import {
  MAX_MAP_LAYER_NAME_LENGTH,
  type CreateMapLayerRequest,
  type MapContents,
  type MapLayer,
  type UpdateMapLayerRequest,
} from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Checkbox } from "@loreum/ui/checkbox";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog";
import { SecretBadge } from "@/components/secret-controls";
import { countOnLayer } from "@/lib/maps/layers";
import { useUnsavedChangesGuard } from "@/lib/unsaved-changes";
import { AskDialog } from "./ask-dialog";
import { LayerSelect } from "./layer-select";

/** Changes to a map's layers. Each promise rejects with what went wrong. */
export interface LayerEditing {
  /** Whether the server lets a layer be made secret. */
  offersSecret: boolean;
  /** Who a secret layer is hidden from, such as "players". */
  audience: string;
  /** Resolves to the new layer's id. */
  onCreate: (layer: CreateMapLayerRequest) => Promise<string>;
  onUpdate: (layerId: string, change: UpdateMapLayerRequest) => Promise<void>;
  onReorder: (layerIds: string[]) => Promise<void>;
  onDelete: (layerId: string) => Promise<void>;
}

const NEW_LAYER: MapLayer = {
  id: "new",
  name: "New layer",
  shownAtFirst: true,
  secret: false,
};

function message(error: unknown): string {
  return error instanceof Error ? error.message : "Couldn't save the layer.";
}

/**
 * A map's layers, each with a checkbox that hides it for this reader alone.
 * While editing, a layer's settings open below it, and the writer chooses the
 * layer that new pins, roads, journeys, and regions go on.
 */
export function LayersPanel({
  contents,
  hiddenIds,
  onShow,
  editing,
  target,
  onTarget,
}: {
  /** Everything on the map, hidden layers included. */
  contents: MapContents;
  hiddenIds: ReadonlySet<string>;
  onShow: (layerId: string, shown: boolean) => void;
  editing?: LayerEditing;
  target: string | null;
  onTarget: (layerId: string | null) => void;
}) {
  const { layers } = contents;
  const [openId, setOpenId] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const leave = useUnsavedChangesGuard(dirty, () => setOpenId(null));
  const [orderError, setOrderError] = useState<string | null>(null);
  // Readers have nothing to choose on a map without layers.
  if (layers.length === 0 && !editing) return null;

  const form = (layer: MapLayer, layerEditing: LayerEditing) => (
    <LayerForm
      key={layer.id}
      layer={layer}
      count={countOnLayer(contents, layer.id)}
      editing={layerEditing}
      onDirtyChange={setDirty}
      onCreated={onTarget}
      onClose={() => setOpenId(null)}
    />
  );
  const move = async (index: number, by: -1 | 1) => {
    const ids = layers.map(({ id }) => id);
    const [moved] = ids.splice(index, 1);
    ids.splice(index + by, 0, moved!);
    setOrderError(null);
    try {
      await editing?.onReorder(ids);
    } catch (error) {
      setOrderError(message(error));
    }
  };

  return (
    <section aria-label="Layers" className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">Layers</h2>
        {editing && (
          <Button
            variant="ghost"
            size="sm"
            disabled={openId === NEW_LAYER.id}
            onClick={() => leave(() => setOpenId(NEW_LAYER.id))}
          >
            <Plus />
            Add layer
          </Button>
        )}
      </div>
      <ul className="divide-y rounded-lg border">
        <li className="flex min-h-10 items-center gap-2 px-3">
          <Checkbox checked disabled aria-label="Base map" />
          <span className="flex-1 font-medium">Base map</span>
          <span className="text-xs text-muted-foreground tabular-nums">
            {countOnLayer(contents, null)}
          </span>
        </li>
        {layers.map((layer, index) => (
          <li key={layer.id}>
            <div className="flex min-h-10 items-center gap-2 px-3">
              <Checkbox
                id={`map-layer-${layer.id}`}
                checked={!hiddenIds.has(layer.id)}
                onCheckedChange={(checked) =>
                  onShow(layer.id, checked === true)
                }
              />
              <Label
                htmlFor={`map-layer-${layer.id}`}
                className="min-w-0 flex-1 py-1 break-words"
              >
                {layer.name}
              </Label>
              {layer.secret && <SecretBadge />}
              <span className="text-xs text-muted-foreground tabular-nums">
                {countOnLayer(contents, layer.id)}
              </span>
              {editing && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Settings for ${layer.name}`}
                  aria-expanded={openId === layer.id}
                  onClick={() =>
                    leave(() =>
                      setOpenId(openId === layer.id ? null : layer.id),
                    )
                  }
                >
                  <Ellipsis />
                </Button>
              )}
            </div>
            {editing && openId === layer.id && (
              <div className="space-y-3 px-3 pt-1 pb-3">
                {form(layer, editing)}
                <div className="flex gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={index === 0}
                    focusableWhenDisabled
                    onClick={() => void move(index, -1)}
                  >
                    <ArrowUp />
                    Move up
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={index === layers.length - 1}
                    focusableWhenDisabled
                    onClick={() => void move(index, 1)}
                  >
                    <ArrowDown />
                    Move down
                  </Button>
                </div>
                {orderError && (
                  <p role="alert" className="text-xs text-destructive">
                    {orderError}
                  </p>
                )}
              </div>
            )}
          </li>
        ))}
        {editing && openId === NEW_LAYER.id && (
          <li className="p-3">{form(NEW_LAYER, editing)}</li>
        )}
      </ul>
      {!editing ? (
        <p className="text-xs text-muted-foreground">
          Hiding a layer here changes only your own view.
        </p>
      ) : (
        layers.length > 0 && (
          <LayerSelect
            id="map-target-layer"
            label="New pins, roads, journeys, and regions go on"
            layers={layers}
            value={target}
            onChange={onTarget}
          />
        )
      )}
    </section>
  );
}

/** A layer's settings. Nothing changes until Save layer. */
function LayerForm({
  layer,
  count,
  editing,
  onDirtyChange,
  onCreated,
  onClose,
}: {
  layer: MapLayer;
  count: number;
  editing: LayerEditing;
  onDirtyChange: (dirty: boolean) => void;
  onCreated: (layerId: string) => void;
  onClose: () => void;
}) {
  const isNew = layer.id === NEW_LAYER.id;
  const [name, setName] = useState(layer.name);
  const [shownAtFirst, setShownAtFirst] = useState(layer.shownAtFirst);
  const [secret, setSecret] = useState(layer.secret === true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState<"show" | "delete" | null>(null);

  const dirty =
    name !== layer.name ||
    shownAtFirst !== layer.shownAtFirst ||
    secret !== (layer.secret === true);
  useEffect(() => {
    onDirtyChange(dirty);
    return () => onDirtyChange(false);
  }, [dirty, onDirtyChange]);

  const save = async () => {
    setSaving(true);
    setError(null);
    // Secret is sent only when it changes: a server that has secret layers
    // turned off refuses the setting.
    const change = {
      name: name.trim(),
      shownAtFirst,
      ...(secret !== (layer.secret === true) && { secret }),
    };
    try {
      if (isNew) onCreated(await editing.onCreate(change));
      else await editing.onUpdate(layer.id, change);
      onClose();
    } catch (failure) {
      setError(message(failure));
      setSaving(false);
    }
  };

  const field = `map-layer-form-${layer.id}`;
  return (
    <form
      aria-label={isNew ? "New layer" : `Settings for ${layer.name}`}
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (layer.secret && !secret) setAsking("show");
        else void save();
      }}
    >
      <div className="space-y-1">
        <Label htmlFor={`${field}-name`} className="text-xs">
          Name
        </Label>
        <Input
          id={`${field}-name`}
          value={name}
          maxLength={MAX_MAP_LAYER_NAME_LENGTH}
          autoFocus={isNew}
          onFocus={(event) => isNew && event.target.select()}
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      <div className="flex items-start gap-2">
        <Checkbox
          id={`${field}-shown`}
          className="mt-0.5"
          checked={shownAtFirst}
          onCheckedChange={(checked) => setShownAtFirst(checked === true)}
        />
        <div>
          <Label htmlFor={`${field}-shown`}>Shown at first</Label>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Visible when someone first opens the map.
          </p>
        </div>
      </div>
      {(editing.offersSecret || layer.secret) && (
        <div className="flex items-start gap-2">
          <Checkbox
            id={`${field}-secret`}
            className="mt-0.5"
            checked={secret}
            onCheckedChange={(checked) => setSecret(checked === true)}
          />
          <div>
            <Label htmlFor={`${field}-secret`}>Secret</Label>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Your {editing.audience} never see this layer or anything on it.
            </p>
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={saving || !name.trim()}>
          {saving ? "Saving..." : "Save layer"}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={saving}
          onClick={onClose}
        >
          Cancel
        </Button>
        {!isNew && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="ml-auto text-destructive hover:text-destructive"
            disabled={saving}
            onClick={() => setAsking("delete")}
          >
            <Trash2 />
            Delete
          </Button>
        )}
      </div>
      <AskDialog
        open={asking === "show"}
        onClose={() => setAsking(null)}
        title={`Show "${layer.name}" to your ${editing.audience}?`}
        description="They will see this layer and everything on it."
        answers={[
          {
            label: `Show to ${editing.audience}`,
            onChoose: () => void save(),
          },
        ]}
      />
      <ConfirmDeleteDialog
        open={asking === "delete"}
        onOpenChange={(open) => setAsking(open ? "delete" : null)}
        title={`Delete "${layer.name}"?`}
        description={deleteWarning(count, layer, editing.audience)}
        confirmLabel="Delete layer"
        onConfirm={async () => {
          await editing.onDelete(layer.id);
          onClose();
        }}
      />
    </form>
  );
}

function deleteWarning(
  count: number,
  layer: MapLayer,
  audience: string,
): string {
  if (count === 0) return "Nothing is on this layer.";
  const [items, them] =
    count === 1 ? ["1 item moves", "it"] : [`${count} items move`, "them"];
  return `${items} to the base map.${layer.secret ? ` Your ${audience} will be able to see ${them}.` : ""}`;
}
