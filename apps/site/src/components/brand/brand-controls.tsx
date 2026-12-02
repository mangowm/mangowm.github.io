import type { ReactNode } from "react";
import { cn } from "cn";
import { RadioGroupItem } from "@mangowm/ui/components/radio-group";

export function Option({
  id,
  value,
  title,
  className,
  children,
}: {
  id: string;
  value: string;
  title?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <label htmlFor={id} title={title} className={cn("brand-option", className)}>
      <RadioGroupItem id={id} value={value} className="brand-option-input absolute size-px" />
      {children}
    </label>
  );
}

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
      <legend className="flex w-full items-baseline justify-between gap-2 p-0">
        <span className="text-[0.8125rem] font-semibold text-foreground">{label}</span>
        {hint ? <span className="text-xs text-muted-foreground">{hint}</span> : null}
      </legend>
      {children}
    </fieldset>
  );
}

export function setOption<T extends string>(options: readonly T[], set: (value: T) => void) {
  return (value: string) => {
    const next = options.find((option) => option === value);
    if (next !== undefined) set(next);
  };
}
