import { useDeferredValue, useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { BINDING_SWITCH_STATES } from "@mangowm.github.io/config/catalog";
import { ChevronDown, ExternalLink } from "lucide-react";
import {
  canonicalSchema,
  searchEntries,
  type GlobalGroup,
  type RuleSection,
  type SchemaEntry,
  type SearchHit,
} from "@/lib/canonical-schema";
import { ConfigExample } from "./config-example";
import { ColorSwatch, SchemaEntryTable } from "./schema-entry";
import { SchemaMobileNav, SchemaSidebar } from "./schema-sidebar";

const INLINE_CODE = "rounded-[3px] bg-muted px-1 py-0.5 font-mono text-[0.92em] text-foreground";

function InlineCode({ children }: { children: ReactNode }) {
  return <code className={INLINE_CODE}>{children}</code>;
}

function InlineText({ text }: { text: string }) {
  const parts = text.split(/(`[^`]+`)/g);
  return (
    <>
      {parts.map((part, index) =>
        part.startsWith("`") && part.endsWith("`") ? (
          <InlineCode key={index}>{part.slice(1, -1)}</InlineCode>
        ) : (
          <span key={index}>{part}</span>
        ),
      )}
    </>
  );
}

function PageHeader() {
  return (
    <header className="shrink-0 border-b border-border/70 pt-8 pb-5">
      <div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
        <div className="max-w-[42rem]">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h1 className="font-display text-[1.5rem] leading-[1.1] font-medium tracking-[-0.02em] text-foreground">
              Configuration reference
            </h1>
            <span className="font-mono text-label text-muted-foreground">
              v{canonicalSchema.version}
            </span>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-4 pt-0.5">
          <a
            href={canonicalSchema.id}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-ui text-muted-foreground underline decoration-border underline-offset-4 transition-colors hover:text-foreground"
          >
            JSON Schema
            <ExternalLink size={16} strokeWidth={1.5} />
          </a>
        </div>
      </div>
    </header>
  );
}

function SectionHeading({ title }: { title: string }) {
  return <h2 className="text-xl font-medium tracking-[-0.01em] text-foreground">{title}</h2>;
}

function GlobalGroupView({ group }: { group: GlobalGroup }) {
  return (
    <section id={`group-${group.id}`} className="scroll-mt-32">
      <SectionHeading title={group.label} />
      <SchemaEntryTable entries={group.entries} />
    </section>
  );
}

function ColorGroupView({ group }: { group: GlobalGroup }) {
  return (
    <section id={`group-${group.id}`} className="scroll-mt-32">
      <SectionHeading title={group.label} />

      <div className="mt-4 grid gap-x-10 border-t border-border/70 xl:grid-cols-2">
        {group.entries.map((entry) => (
          <div
            key={entry.id}
            id={entry.id}
            tabIndex={-1}
            className="scroll-mt-32 border-b border-border/60 py-3"
          >
            <div className="flex items-center gap-3">
              <code className="min-w-0 flex-1 truncate font-mono text-label font-medium text-foreground">
                {entry.key}
              </code>
              <span className="flex shrink-0 items-center gap-1.5">
                {entry.defaultColor ? (
                  <ColorSwatch value={entry.defaultColor} size="md" />
                ) : (
                  <span className="block size-4 rounded-[2px] border border-border/60" />
                )}
                <code className="font-mono text-meta leading-none text-muted-foreground">
                  {entry.defaultLabel ?? "-"}
                </code>
              </span>
            </div>
            <p className="mt-0.5 truncate text-label text-muted-foreground">
              <span className="text-foreground/55">{entry.label}</span> {entry.description}
            </p>
          </div>
        ))}
      </div>
    </section>
  );
}

function RuleView({ rule }: { rule: RuleSection }) {
  return (
    <section id={`rule-${rule.key}`} className="scroll-mt-32">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="text-xl font-medium tracking-[-0.01em] text-foreground">{rule.label}</h2>
        <code className="font-mono text-meta text-muted-foreground">{rule.key}</code>
      </div>
      <p className="mt-1.5 max-w-[68ch] text-ui leading-6 text-muted-foreground">
        {rule.description}
      </p>

      {rule.constraints.length > 0 && (
        <div className="mt-3 border-t border-border/60 pt-3">
          <h3 className="text-meta font-medium text-foreground">Requires</h3>
          <ul className="mt-1 space-y-1 text-ui leading-6 text-muted-foreground">
            {rule.constraints.map((constraint) => (
              <li key={constraint}>
                <InlineText text={constraint} />
              </li>
            ))}
          </ul>
        </div>
      )}

      {rule.examples?.[0] && (
        <details className="group mt-3 border-t border-border/60 pt-3">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-ui font-medium text-foreground [&::-webkit-details-marker]:hidden">
            <span>Example</span>
            <ChevronDown
              size={16}
              strokeWidth={1.5}
              className="text-muted-foreground transition-transform duration-150 group-open:rotate-180"
              aria-hidden="true"
            />
          </summary>
          <ConfigExample example={rule.examples[0]} />
        </details>
      )}

      <SchemaEntryTable entries={rule.entries} variant="rule" />
    </section>
  );
}

function DefinitionList({
  entries,
  showType = true,
}: {
  entries: SchemaEntry[];
  showType?: boolean;
}) {
  return (
    <dl className="mt-3 border-t border-border/60">
      {entries.map((entry) => (
        <div
          key={entry.id}
          id={entry.id}
          tabIndex={-1}
          className="scroll-mt-32 border-b border-border/60 py-2.5"
        >
          <dt className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <code className="font-mono text-label font-medium text-foreground">{entry.key}</code>
            {showType && (
              <span className="font-mono text-meta text-muted-foreground">{entry.typeLabel}</span>
            )}
          </dt>
          <dd className="mt-0.5 text-label leading-5 text-muted-foreground">{entry.description}</dd>
        </div>
      ))}
    </dl>
  );
}

function BindingsView() {
  const { bindingInfo } = canonicalSchema;

  return (
    <section id="bindings" className="scroll-mt-32">
      <SectionHeading title="Bindings" />

      <p className="mt-3 max-w-[68ch] text-ui leading-6 text-muted-foreground">
        Bindings are grouped by key mode. Each trigger maps to one action, or several actions under
        a conflict node. In <InlineCode>.conf</InlineCode> each binding is a{" "}
        <InlineCode>bind</InlineCode> line; in TOML, bindings live in{" "}
        <InlineCode>[bind.&lt;mode&gt;]</InlineCode> tables.
      </p>
      <ConfigExample example={canonicalSchema.bindingExample} />

      <div className="mt-8 grid gap-8 lg:grid-cols-2">
        <div>
          <h3 className="text-body font-medium text-foreground">Binding kinds</h3>
          <DefinitionList entries={canonicalSchema.bindingEntries} showType={false} />

          <div className="mt-4">
            <h4 className="text-meta font-medium text-muted-foreground">Switch states</h4>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {BINDING_SWITCH_STATES.map((state) => (
                <code
                  key={state}
                  className="rounded-[4px] border border-border/60 bg-background px-1.5 py-0.5 font-mono text-label leading-5 text-foreground/85"
                >
                  {state}
                </code>
              ))}
            </div>
          </div>
        </div>

        <div>
          <h3 className="text-body font-medium text-foreground">Flags</h3>
          <p className="mt-1 max-w-[62ch] text-ui leading-6 text-muted-foreground">
            In <InlineCode>.conf</InlineCode>, append the flag letter to{" "}
            <InlineCode>bind</InlineCode> (for example <InlineCode>bindl</InlineCode> or{" "}
            <InlineCode>bindn</InlineCode>). In TOML, nest under the flag name in the binding mode
            table.
          </p>
          <dl className="mt-3 border-t border-border/60">
            {canonicalSchema.bindingNodeEntries.map((entry) => (
              <div
                key={entry.id}
                id={entry.id}
                tabIndex={-1}
                className="scroll-mt-32 border-b border-border/60 py-2.5"
              >
                <dt className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <code className="font-mono text-label font-medium text-foreground">
                    {entry.key}
                  </code>
                  <code className="rounded-[4px] border border-border/60 bg-background px-1.5 py-0.5 font-mono text-meta leading-none text-muted-foreground">
                    {bindingInfo.flagLetters[entry.key] ?? ""}
                  </code>
                </dt>
                <dd className="mt-0.5 text-label leading-5 text-muted-foreground">
                  {entry.description}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      </div>

      <div className="mt-8">
        <h3 className="text-body font-medium text-foreground">Actions</h3>
        <p className="mt-1 max-w-[68ch] text-ui leading-6 text-muted-foreground">
          {bindingInfo.actionDescription} Set either <InlineCode>dispatcher</InlineCode> or{" "}
          <InlineCode>variable</InlineCode>; <InlineCode>args</InlineCode> is optional and validated
          per dispatcher. {bindingInfo.actionCountDescription} See{" "}
          <Link
            to="/reference"
            search={{ section: "dispatchers" }}
            resetScroll={false}
            className="font-medium text-foreground underline decoration-border underline-offset-4 transition-colors hover:decoration-foreground"
          >
            Dispatchers
          </Link>
          .
        </p>
        <DefinitionList entries={canonicalSchema.actionEntries} showType={false} />
      </div>
    </section>
  );
}

function DispatcherView() {
  return (
    <section id="dispatchers" className="scroll-mt-32">
      <SectionHeading title="Dispatchers" />

      <div className="mt-6 space-y-8">
        {canonicalSchema.dispatcherGroups.map((group) => (
          <div key={group.id}>
            <h3 className="text-body font-medium text-foreground">{group.label}</h3>

            <div className="mt-2 grid gap-x-10 border-t border-border/70 sm:grid-cols-2">
              {group.entries.map((dispatcher) => (
                <details
                  key={dispatcher.name}
                  id={`dispatcher-${dispatcher.name}`}
                  className="group scroll-mt-32 border-b border-border/60"
                >
                  <summary className="flex cursor-pointer list-none items-baseline justify-between gap-3 py-2.5 [&::-webkit-details-marker]:hidden">
                    <code className="min-w-0 truncate font-mono text-ui font-medium text-foreground">
                      {dispatcher.name}
                    </code>
                    <span className="flex shrink-0 items-center gap-2 font-mono text-meta text-muted-foreground">
                      {dispatcher.args.length > 0 ? dispatcher.args.join(", ") : "-"}
                      <ChevronDown
                        size={16}
                        strokeWidth={1.5}
                        className="transition-transform duration-150 group-open:rotate-180"
                        aria-hidden="true"
                      />
                    </span>
                  </summary>

                  <div className="border-t border-border/60 bg-muted/20 py-3 pl-4">
                    <p className="text-ui leading-6 text-foreground/80">{dispatcher.description}</p>

                    {dispatcher.aliases.length > 0 && (
                      <p className="mt-1 text-meta text-muted-foreground">
                        <span className="text-muted-foreground/60">Aliases </span>
                        {dispatcher.aliases.join(", ")}
                      </p>
                    )}

                    {dispatcher.argDetails.length > 0 && (
                      <dl className="mt-3 space-y-2">
                        {dispatcher.argDetails.map((arg) => (
                          <div key={arg.name}>
                            <dt className="flex flex-wrap items-baseline gap-x-2 text-label text-foreground">
                              <span>{arg.label}</span>
                              <code className="font-mono text-meta text-muted-foreground">
                                {arg.kindLabel}
                              </code>
                              {arg.required && (
                                <span className="text-meta text-muted-foreground/60">required</span>
                              )}
                            </dt>
                            <dd className="text-meta leading-5 text-muted-foreground">
                              {arg.description}
                              {arg.placeholder && !arg.description.includes(arg.placeholder)
                                ? ` (${arg.placeholder})`
                                : ""}
                            </dd>
                          </div>
                        ))}
                      </dl>
                    )}

                    {dispatcher.examples.length > 0 && (
                      <div className="mt-2 flex flex-wrap items-baseline gap-2">
                        <span className="text-meta text-muted-foreground/65">Examples</span>
                        {dispatcher.examples.map((example) => (
                          <code
                            key={example}
                            className="rounded-[4px] border border-border/60 bg-background px-1.5 py-0.5 font-mono text-label leading-5 text-foreground/85"
                          >
                            {example}
                          </code>
                        ))}
                      </div>
                    )}
                  </div>
                </details>
              ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function EnvVarView() {
  return (
    <section id="env-var" className="scroll-mt-32">
      <SectionHeading title="Environment & variables" />

      <div className="mt-4 border-t border-border/70">
        {canonicalSchema.envVarEntries.map((entry) => (
          <div
            key={entry.id}
            id={entry.id}
            tabIndex={-1}
            className="grid scroll-mt-32 gap-2 border-b border-border/60 py-4 sm:grid-cols-[8rem_minmax(0,1fr)]"
          >
            <div>
              <code className="font-mono text-ui font-medium text-foreground">{entry.key}</code>
              <span className="mt-0.5 block font-mono text-meta text-muted-foreground">
                {entry.typeLabel}
              </span>
            </div>
            <div>
              <p className="max-w-[62ch] text-ui leading-6 text-muted-foreground">
                {entry.description}
              </p>
              <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 font-mono text-meta text-muted-foreground">
                {entry.constraints.map((constraint) => (
                  <span key={`${constraint.label}-${constraint.value}`}>
                    {constraint.label}: {constraint.value}
                  </span>
                ))}
              </div>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function SearchResultRow({ hit, onSelect }: { hit: SearchHit; onSelect: () => void }) {
  return (
    <Link
      to="/reference"
      search={{ section: hit.entry.sectionId, entry: hit.entry.id }}
      resetScroll={false}
      onClick={onSelect}
      className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-baseline gap-4 border-b border-border/60 py-2.5 text-left transition-colors duration-150 hover:bg-muted/40 focus-visible:-outline-offset-2"
    >
      <span className="min-w-0">
        <span className="flex min-w-0 items-baseline gap-2">
          <code className="truncate font-mono text-ui font-medium text-foreground">
            {hit.entry.key}
          </code>
          <span className="shrink-0 font-mono text-meta text-muted-foreground">
            {hit.entry.typeLabel}
          </span>
        </span>
        <span className="mt-0.5 block truncate text-label text-muted-foreground">
          {hit.entry.label}
        </span>
      </span>
      <span className="font-mono text-meta text-muted-foreground">{hit.entry.groupLabel}</span>
    </Link>
  );
}

function SearchResults({
  query,
  hits,
  onSelect,
}: {
  query: string;
  hits: SearchHit[];
  onSelect: () => void;
}) {
  const visibleHits = hits.slice(0, 100);

  return (
    <section aria-label="Search results">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-xl font-medium tracking-[-0.01em] text-foreground">Results</h2>
        <span className="font-mono text-meta text-muted-foreground tabular-nums">
          {hits.length} {hits.length === 1 ? "match" : "matches"} for “{query.trim()}”
        </span>
      </div>

      {hits.length > 0 ? (
        <div className="mt-4 border-t border-border/70">
          {visibleHits.map((hit) => (
            <SearchResultRow key={hit.entry.id} hit={hit} onSelect={onSelect} />
          ))}
          {hits.length > visibleHits.length && (
            <p className="py-3 text-label text-muted-foreground">
              Showing the first {visibleHits.length} matches. Refine the search to narrow it down.
            </p>
          )}
        </div>
      ) : (
        <div className="py-16">
          <p className="text-body font-medium text-foreground">No matching entries</p>
          <p className="mt-1 text-ui text-muted-foreground">
            Try an option name such as <InlineCode>blur</InlineCode> or{" "}
            <InlineCode>monitor_rule</InlineCode>.
          </p>
        </div>
      )}
    </section>
  );
}

interface SchemaPageProps {
  section?: string;
  entry?: string;
}

export function SchemaPage({ section, entry }: SchemaPageProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const hits = searchEntries(deferredQuery);
  const isSearching = deferredQuery.trim().length > 0;

  const activeEntry = entry
    ? (canonicalSchema.allEntries.find((item) => item.id === entry) ?? null)
    : null;
  const defaultSection = canonicalSchema.sectionIds[0] ?? "bindings";
  const activeSection =
    activeEntry?.sectionId ??
    (section && canonicalSchema.sectionIds.includes(section) ? section : defaultSection);

  useEffect(() => {
    if (activeEntry) {
      const target = document.getElementById(activeEntry.id);
      if (!target) return;

      if (target instanceof HTMLDetailsElement) {
        target.open = true;
        const summary = target.querySelector("summary");
        if (summary instanceof HTMLElement) summary.focus({ preventScroll: true });
      } else {
        target.focus({ preventScroll: true });
      }

      target.scrollIntoView({ block: "start", behavior: "instant" });
      return;
    }

    scrollRef.current?.scrollTo({ top: 0, behavior: "instant" });
  }, [activeEntry, activeSection]);

  const resetView = () => {
    setQuery("");
    scrollRef.current?.scrollTo({ top: 0, behavior: "instant" });
  };

  const activeGroup = canonicalSchema.groups.find((group) => `group-${group.id}` === activeSection);
  const activeRule = canonicalSchema.ruleSections.find(
    (rule) => `rule-${rule.key}` === activeSection,
  );

  const sidebarProps = {
    groups: canonicalSchema.groups,
    ruleSections: canonicalSchema.ruleSections,
    bindingCount: canonicalSchema.bindingEntries.length,
    dispatcherCount: canonicalSchema.dispatcherArgs.length,
    envVarCount: canonicalSchema.envVarEntries.length,
    activeSection,
    onSelect: resetView,
    query,
    onQueryChange: setQuery,
  };

  return (
    <div className="mx-auto flex min-h-0 w-full max-w-[var(--container)] flex-1 flex-col px-5 sm:px-8">
      <PageHeader />

      <div className="mt-8 flex min-h-0 flex-1 flex-col">
        <SchemaMobileNav {...sidebarProps} />

        <div className="grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)] gap-12 lg:grid-cols-[15rem_minmax(0,1fr)]">
          <SchemaSidebar {...sidebarProps} />

          <div
            ref={scrollRef}
            role="region"
            aria-label="Reference content"
            tabIndex={0}
            className="min-h-0 min-w-0 scrollbar-thin scrollbar-thumb-foreground/15 scrollbar-track-transparent overflow-y-auto overscroll-contain pb-24"
          >
            {isSearching ? (
              <SearchResults query={deferredQuery} hits={hits} onSelect={() => setQuery("")} />
            ) : activeSection === "bindings" ? (
              <BindingsView />
            ) : activeSection === "dispatchers" ? (
              <DispatcherView />
            ) : activeSection === "env-var" ? (
              <EnvVarView />
            ) : activeGroup ? (
              activeGroup.id === "colors" ? (
                <ColorGroupView group={activeGroup} />
              ) : (
                <GlobalGroupView group={activeGroup} />
              )
            ) : activeRule ? (
              <RuleView rule={activeRule} />
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
