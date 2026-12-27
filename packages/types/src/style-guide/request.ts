import type { ExpectsValues } from "../api/types";

export interface UpdateStyleGuideRequest extends ExpectsValues {
  pov?: string | null;
  tense?: string | null;
  voice?: string | null;
  tone?: string | null;
  pacing?: string | null;
  dialogueRules?: string | null;
  proseStyle?: string | null;
  vocabulary?: string | null;
  customRules?: string | null;
}
