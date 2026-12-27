import { useState } from "react";
import type { ConfigFormat } from "@mangowm.github.io/config";
import { cn } from "cn";
import type { ConfigExample as ConfigExampleData } from "@/lib/config-examples";

const FORMAT_OPTIONS: readonly { id: ConfigFormat; label: string }[] = [
  { id: "conf", label: ".conf" },
  { id: "toml", label: ".toml" },
];

export function ConfigExample({
  example,
  className,
}: {
  example: ConfigExampleData;
  className?: string;
}) {
  const [format, setFormat] = useState<ConfigFormat>("conf");

  return (
    <div
      className={cn(
        "mt-3 overflow-hidden rounded-lg border border-border/70 bg-muted/25",
        className,
      )}
    >
      <div
        role="group"
        aria-label="Example format"
        className="flex items-center border-b border-border/60 bg-background/40 px-1.5"
      >
        {FORMAT_OPTIONS.map((option) => (
          <button
            key={option.id}
            type="button"
            aria-pressed={option.id === format}
            onClick={() => setFormat(option.id)}
            className={cn(
              "-mb-px border-b px-2.5 py-2 font-mono text-label leading-4 transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] pointer-coarse:min-h-11",
              option.id === format
                ? "border-foreground text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {option.label}
          </button>
        ))}
      </div>

      <pre className="scrollbar-thin scrollbar-thumb-foreground/15 scrollbar-track-transparent overflow-x-auto p-4 font-mono text-label leading-6 text-foreground/80">
        <code>{example[format]}</code>
      </pre>
    </div>
  );
}
