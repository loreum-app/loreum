/**
 * Choices for the built-in entity fields, as the stored value and the label
 * people see. The values are what the API stores and must not change; the
 * labels are for display only.
 */
export interface FieldOption {
  value: string;
  label: string;
}

export const CHARACTER_STATUS_OPTIONS: FieldOption[] = [
  { value: "alive", label: "Alive" },
  { value: "deceased", label: "Deceased" },
  { value: "unknown", label: "Unknown" },
  { value: "dormant", label: "Dormant" },
  { value: "distributed", label: "Distributed" },
];

export const CHARACTER_SPECIES_OPTIONS: FieldOption[] = [
  { value: "human", label: "Human" },
  { value: "synth", label: "Synth" },
  { value: "ai", label: "AI" },
  { value: "hybrid", label: "Hybrid" },
];

export const CHARACTER_ROLE_OPTIONS: FieldOption[] = [
  { value: "protagonist", label: "Protagonist" },
  { value: "antagonist", label: "Antagonist" },
  { value: "deuteragonist", label: "Deuteragonist" },
  { value: "supporting", label: "Supporting" },
  { value: "minor", label: "Minor" },
];

export const LOCATION_CONDITION_OPTIONS: FieldOption[] = [
  { value: "ruins", label: "Ruins" },
  { value: "partially_restored", label: "Partially restored" },
  { value: "functional", label: "Functional" },
  { value: "fortified", label: "Fortified" },
  { value: "overgrown", label: "Overgrown" },
  { value: "contested", label: "Contested" },
];

export const ORGANIZATION_STATUS_OPTIONS: FieldOption[] = [
  { value: "active", label: "Active" },
  { value: "dissolved", label: "Dissolved" },
  { value: "underground", label: "Underground" },
  { value: "emerging", label: "Emerging" },
];

/**
 * The label for a stored value, or the value itself when it isn't a listed
 * choice (older data and MCP writes can hold any text). Empty stays empty.
 */
export function optionLabel(
  options: FieldOption[],
  value: string | null | undefined,
): string | null {
  if (!value) return null;
  return options.find((o) => o.value === value)?.label ?? value;
}
