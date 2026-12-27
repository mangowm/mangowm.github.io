import { Fragment } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "cn";
import { colorValue, type EntryEnumValue, type SchemaEntry } from "@/lib/canonical-schema";

const SIGNATURE_TOKEN =
  /("(?:[^"\\]|\\.)*"|\b\d+(?:\.\d+)?\b|[A-Za-z_][A-Za-z0-9_]*|[^A-Za-z0-9_"\s]+|\s+)/g;

const SIGNATURE_KEYWORDS = new Set([
  "boolean",
  "integer",
  "number",
  "string",
  "enum",
  "values",
  "never",
]);

export function ColorSwatch({ value, size = "sm" }: { value: string; size?: "sm" | "md" }) {
  const color = colorValue(value);
  if (!color) return null;

  return (
    <span
      className={cn(
        "inline-block rounded-[2px] border border-black/15 align-[-1px] dark:border-white/20",
        size === "md" ? "size-4" : "size-3",
      )}
      style={{ backgroundColor: color.rgba }}
      aria-hidden="true"
    />
  );
}

function signatureTone(token: string): string | undefined {
  if (token.startsWith('"')) return "text-emerald-700 dark:text-emerald-300";
  if (/^\d/.test(token)) return "text-primary-text";
  if (SIGNATURE_KEYWORDS.has(token)) return "text-foreground/90";
  if (/^[A-Za-z_]/.test(token)) return "text-foreground/70";
  if (/^\s+$/.test(token)) return undefined;
  return "text-muted-foreground/55";
}

function TypeSignature({ value }: { value: string }) {
  const tokens = value.match(SIGNATURE_TOKEN) ?? [value];

  return (
    <>
      {tokens.map((token, index) => {
        const tone = signatureTone(token);
        return tone ? (
          <span key={index} className={tone}>
            {token}
          </span>
        ) : (
          <Fragment key={index}>{token}</Fragment>
        );
      })}
    </>
  );
}

function ValueToken({ value }: { value: EntryEnumValue }) {
  const display = value.value === "" ? '""' : value.value;
  const numeric = value.value !== "" && /^-?\d+(?:\.\d+)?$/.test(value.value);
  const distinctLabel =
    value.label !== "" && value.label.toLowerCase() !== value.value.toLowerCase()
      ? value.label
      : undefined;
  const valueTone =
    value.value === ""
      ? "text-muted-foreground/70"
      : numeric
        ? "text-primary-text"
        : "text-foreground/85";

  return (
    <code
      title={distinctLabel ? `${distinctLabel} (${display})` : display}
      className="inline-flex items-baseline gap-1 rounded-[4px] border border-border/60 bg-background px-1.5 py-0.5 font-mono text-label leading-5"
    >
      {distinctLabel && <span className="text-foreground/85">{distinctLabel}</span>}
      <span className={valueTone}>{distinctLabel ? `(${display})` : display}</span>
    </code>
  );
}

function TypeCell({ entry }: { entry: SchemaEntry }) {
  return (
    <span className="truncate font-mono text-label text-foreground/60">{entry.typeLabel}</span>
  );
}

function DefaultCell({ entry }: { entry: SchemaEntry }) {
  if (entry.defaultLabel === undefined) {
    return <span className="text-meta text-muted-foreground/25">-</span>;
  }

  return (
    <span className="flex min-w-0 items-center gap-1.5">
      {entry.defaultColor && <ColorSwatch value={entry.defaultColor} />}
      <code
        title={entry.defaultLabel}
        className="truncate font-mono text-meta text-muted-foreground"
      >
        {entry.defaultLabel}
      </code>
    </span>
  );
}

function TypeDefinition({ entry }: { entry: SchemaEntry }) {
  const typeSignature =
    entry.kind === "enum" && entry.enumValues?.length ? "enum" : entry.typeSignature;
  const showDefault =
    entry.defaultLabel !== undefined &&
    (entry.defaultLabel.length > 18 || entry.defaultLabel.startsWith("["));
  const examples = entry.examples ?? [];

  return (
    <div className="mt-4 border-t border-border/60 pt-3">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="text-meta text-muted-foreground">Type</span>

        {entry.kind === "color" && entry.defaultColor && <ColorSwatch value={entry.defaultColor} />}

        <code className="font-mono text-ui leading-5 break-words whitespace-pre-wrap">
          <TypeSignature value={typeSignature} />
        </code>

        {entry.constraints.map((constraint) => (
          <span
            key={`${constraint.label}-${constraint.value}`}
            className="inline-flex items-baseline gap-1 font-mono text-meta"
          >
            <span className="text-muted-foreground/65">{constraint.label}</span>
            <span className="text-foreground/80">{constraint.value}</span>
          </span>
        ))}
      </div>

      {entry.enumValues && entry.enumValues.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {entry.enumValues.map((value) => (
            <ValueToken key={value.value} value={value} />
          ))}
        </div>
      )}

      {examples.length > 0 && (
        <div className="mt-2 flex flex-wrap items-baseline gap-2">
          <span className="text-meta text-muted-foreground/65">Examples</span>
          {examples.map((example, index) => (
            <code
              key={`${example}-${index}`}
              className="rounded-[4px] border border-border/60 bg-background px-1.5 py-0.5 font-mono text-label leading-5 break-words text-foreground/85"
            >
              {example}
            </code>
          ))}
        </div>
      )}

      {showDefault && (
        <div className="mt-2 flex flex-wrap items-baseline gap-2 font-mono text-meta">
          <span className="text-muted-foreground/65">Default</span>
          <code className="rounded-[4px] border border-border/60 bg-background px-1.5 py-0.5 leading-5 break-words text-foreground">
            {entry.defaultLabel}
          </code>
        </div>
      )}
    </div>
  );
}

interface EntryRowProps {
  entry: SchemaEntry;
  variant: "global" | "rule";
}

function EntryRow({ entry, variant }: EntryRowProps) {
  const grid =
    variant === "global"
      ? "grid-cols-[minmax(0,1fr)_1.25rem] sm:grid-cols-[minmax(0,1fr)_8rem_7rem_1.25rem]"
      : "grid-cols-[minmax(0,1fr)_1.25rem] sm:grid-cols-[minmax(0,1fr)_8rem_1.25rem]";

  return (
    <details id={entry.id} className="group scroll-mt-32 border-b border-border/60">
      <summary
        className={cn(
          "grid cursor-pointer list-none items-center gap-3 py-2.5 transition-colors duration-150 group-open:bg-muted/20 hover:bg-muted/40 focus-visible:-outline-offset-2 [&::-webkit-details-marker]:hidden",
          grid,
        )}
      >
        <span className="block min-w-0">
          <span className="flex min-w-0 items-baseline gap-2">
            <code className="truncate font-mono text-ui font-medium text-foreground">
              {entry.key}
              {entry.optional && <span className="text-muted-foreground/45">?</span>}
            </code>
            <span className="hidden truncate text-label text-muted-foreground sm:inline">
              {entry.label}
            </span>
          </span>

          <span className="mt-1 flex items-center gap-3 sm:hidden">
            <TypeCell entry={entry} />
            {variant === "global" && <DefaultCell entry={entry} />}
          </span>
        </span>

        <span className="hidden sm:block">
          <TypeCell entry={entry} />
        </span>

        {variant === "global" && (
          <span className="hidden sm:block">
            <DefaultCell entry={entry} />
          </span>
        )}

        <ChevronDown
          size={16}
          strokeWidth={1.5}
          className="text-muted-foreground/55 transition-transform duration-150 group-open:rotate-180"
          aria-hidden="true"
        />
      </summary>

      <div className="border-t border-border/60 bg-muted/20 py-5 pl-4">
        <p className="mb-1 text-ui font-medium text-foreground sm:hidden">{entry.label}</p>
        <p className="max-w-[68ch] text-body leading-6 text-foreground/80">{entry.description}</p>
        <TypeDefinition entry={entry} />
      </div>
    </details>
  );
}

export function SchemaEntryTable({
  entries,
  variant = "global",
}: {
  entries: SchemaEntry[];
  variant?: "global" | "rule";
}) {
  const grid =
    variant === "global"
      ? "grid-cols-[minmax(0,1fr)_1.25rem] sm:grid-cols-[minmax(0,1fr)_8rem_7rem_1.25rem]"
      : "grid-cols-[minmax(0,1fr)_1.25rem] sm:grid-cols-[minmax(0,1fr)_8rem_1.25rem]";

  return (
    <div className="mt-4 border-t border-border/70">
      <div
        className={cn(
          "grid gap-3 border-b border-border/60 py-2 text-meta font-medium text-muted-foreground",
          grid,
        )}
      >
        <span>{variant === "global" ? "Option" : "Field"}</span>
        <span className="hidden sm:block">Type</span>
        {variant === "global" && <span className="hidden sm:block">Default</span>}
        <span aria-hidden="true" />
      </div>

      {entries.map((entry) => (
        <EntryRow key={entry.id} entry={entry} variant={variant} />
      ))}
    </div>
  );
}
