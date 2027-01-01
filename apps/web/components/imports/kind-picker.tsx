"use client";

import { useMemo } from "react";
import {
  IMPORT_BUILT_IN_KINDS,
  IMPORT_TYPE_NAME_MAX,
  type ImportKind,
} from "@loreum/types";
import { Combobox } from "@loreum/ui/combobox";
import { importKindLabel } from "@/lib/imports";

/** Chooses what records become. Typing a name that isn't listed makes a type. */
export function KindPicker({
  id,
  value,
  types,
  onChange,
  disabled,
  className,
  "aria-label": ariaLabel,
}: {
  id?: string;
  value: ImportKind;
  /** Names of the custom types to offer. */
  types: readonly string[];
  onChange: (kind: ImportKind) => void;
  disabled?: boolean;
  className?: string;
  /** Names the picker where no visible label does. */
  "aria-label"?: string;
}) {
  const options = useMemo(() => {
    const kinds = new Set<ImportKind>([
      ...IMPORT_BUILT_IN_KINDS,
      ...types.map((name): ImportKind => `TYPE:${name}`),
      value,
    ]);
    return [...kinds].map((kind) => ({
      value: kind,
      label: importKindLabel(kind),
    }));
  }, [types, value]);

  return (
    <Combobox
      id={id}
      aria-label={ariaLabel}
      options={options}
      value={value}
      onValueChange={(next) => onChange(next as ImportKind)}
      clearable={false}
      onCreate={(name) => {
        const known = options.find(
          ({ label }) => label.toLowerCase() === name.toLowerCase(),
        );
        onChange((known?.value as ImportKind) ?? `TYPE:${name}`);
      }}
      createLabel="New type"
      createNeedsQuery
      maxLength={IMPORT_TYPE_NAME_MAX}
      searchPlaceholder="Search or name a new type..."
      disabled={disabled}
      className={className}
    />
  );
}
