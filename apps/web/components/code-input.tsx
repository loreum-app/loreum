import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";

/** The field for a 6-digit code Loreum emailed. Keeps digits only. */
export function CodeInput({
  id,
  value,
  onChange,
}: {
  id: string;
  value: string;
  onChange: (code: string) => void;
}) {
  return (
    <>
      <Label htmlFor={id}>Code</Label>
      <Input
        id={id}
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={6}
        value={value}
        onChange={(event) => onChange(event.target.value.replace(/\D/g, ""))}
      />
    </>
  );
}
