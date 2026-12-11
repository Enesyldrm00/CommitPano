import type { ComponentProps } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

// Etiket + input + (varsa) hata mesajı. Hata, aria-describedby ile input'a
// bağlanır: ekran okuyucu alana gelince mesajı da okur.
export function FormField({
  label,
  error,
  ...inputProps
}: ComponentProps<typeof Input> & {
  name: string;
  label: string;
  error?: string;
}) {
  const id = `field-${inputProps.name}`;
  const errorId = `${id}-error`;
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        {...inputProps}
      />
      {error && (
        <p id={errorId} className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
