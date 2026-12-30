"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { CreateItemTypeRequest, ItemTypeWithCount } from "@loreum/types";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@loreum/ui/dialog";
import { ToggleGroup, ToggleGroupItem } from "@loreum/ui/toggle-group";
import {
  EntityTypeForm,
  entityTypeValues,
  type EntityTypeValues,
} from "@/components/dialogs/entity-type-form";
import { ReadyMadeTypesForm } from "@/components/dialogs/ready-made-types-form";
import { api } from "@/lib/api";
import { useCustomTypes } from "@/lib/custom-types-context";
import { useDialogCloseGuard } from "@/lib/unsaved-changes";

type Source = "ready-made" | "own";

/** The usual pressed background is too close to the dialog's to be seen. */
const SOURCE_CLASS =
  "text-muted-foreground aria-pressed:border-primary aria-pressed:text-foreground";

interface AddEntityTypeDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectSlug: string;
  /** The world has quests, where a type's records can act as characters. */
  hasQuests: boolean;
  /** Called when the dialog opens the page of a type it created. */
  onNavigate?: () => void;
}

/** Adds entity types to a world: ready-made ones, or one of the author's own. */
export function AddEntityTypeDialog({
  open,
  onOpenChange,
  ...props
}: AddEntityTypeDialogProps) {
  const [readyMadeDirty, setReadyMadeDirty] = useState(false);
  const [ownDirty, setOwnDirty] = useState(false);
  const guardedOpenChange = useDialogCloseGuard(
    open,
    readyMadeDirty || ownDirty,
    onOpenChange,
  );
  return (
    <Dialog open={open} onOpenChange={guardedOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
        {open && (
          <AddEntityType
            {...props}
            onReadyMadeDirtyChange={setReadyMadeDirty}
            onOwnDirtyChange={setOwnDirty}
            close={() => onOpenChange(false)}
            askToClose={() => guardedOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function AddEntityType({
  projectSlug,
  hasQuests,
  onNavigate,
  onReadyMadeDirtyChange,
  onOwnDirtyChange,
  close,
  askToClose,
}: Omit<AddEntityTypeDialogProps, "open" | "onOpenChange"> & {
  onReadyMadeDirtyChange: (dirty: boolean) => void;
  onOwnDirtyChange: (dirty: boolean) => void;
  close: () => void;
  /** Closes, asking first when something typed would be lost. */
  askToClose: () => void;
}) {
  const router = useRouter();
  const { upsert, reload } = useCustomTypes();
  const [source, setSource] = useState<Source>("ready-made");
  // The ready-made form then shows what it added, under its own title.
  const [added, setAdded] = useState(false);

  const create = async (values: EntityTypeValues) => {
    const body: CreateItemTypeRequest = {
      ...values,
      icon: values.icon || undefined,
    };
    const created = await api<ItemTypeWithCount>(
      `/projects/${projectSlug}/entity-types`,
      { method: "POST", body: JSON.stringify(body) },
    );
    upsert(created);
    close();
    onNavigate?.();
    router.push(`/projects/${projectSlug}/entities/${created.slug}`);
  };

  return (
    <div>
      {!added && (
        <>
          <DialogHeader>
            <DialogTitle>Add a type</DialogTitle>
          </DialogHeader>
          <ToggleGroup
            aria-label="Where the type comes from"
            variant="outline"
            className="mt-4"
            value={[source]}
            onValueChange={(value: unknown[]) => {
              const next = value[0];
              if (next === "ready-made" || next === "own") setSource(next);
            }}
          >
            <ToggleGroupItem value="ready-made" className={SOURCE_CLASS}>
              Ready-made
            </ToggleGroupItem>
            <ToggleGroupItem value="own" className={SOURCE_CLASS}>
              Your own
            </ToggleGroupItem>
          </ToggleGroup>
        </>
      )}
      {/* Both stay mounted, so switching keeps what was chosen and typed. */}
      <div hidden={source !== "ready-made"}>
        <ReadyMadeTypesForm
          projectSlug={projectSlug}
          onAdded={() => {
            setAdded(true);
            reload();
          }}
          onUndone={reload}
          onDirtyChange={onReadyMadeDirtyChange}
          close={askToClose}
        />
      </div>
      <div hidden={source !== "own"}>
        <EntityTypeForm
          initial={entityTypeValues()}
          hasQuests={hasQuests}
          save={create}
          failure="Couldn't add the type."
          submitLabel="Add type"
          savingLabel="Adding..."
          onDirtyChange={onOwnDirtyChange}
        />
      </div>
    </div>
  );
}
