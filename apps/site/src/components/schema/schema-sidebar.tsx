import { useRef } from "react";
import { Link } from "@tanstack/react-router";
import { ChevronDown, Search, X } from "lucide-react";
import { cn } from "cn";
import type { GlobalGroup, RuleSection } from "@/lib/canonical-schema";

interface SchemaSidebarProps {
  groups: GlobalGroup[];
  ruleSections: RuleSection[];
  bindingCount: number;
  dispatcherCount: number;
  envVarCount: number;
  activeSection: string;
  onSelect: () => void;
  query: string;
  onQueryChange: (value: string) => void;
}

const LINK_CLASS =
  "flex h-8 w-full items-center justify-between gap-2 rounded-md px-2 text-left text-ui text-muted-foreground transition-colors duration-150 hover:bg-muted/35 hover:text-foreground";

const DOMAIN_LABEL_CLASS = "flex h-8 items-center px-2 text-ui font-medium text-foreground";

const DOMAIN_SPACING_CLASS = "mt-5 first:mt-0";

const SUB_GROUP_CLASS = "ml-2 border-l border-border/60 pl-1";

function Count({ value }: { value: number }) {
  return <span className="font-mono text-meta text-muted-foreground/50 tabular-nums">{value}</span>;
}

function NavItem({
  id,
  label,
  count,
  active,
  onSelect,
  nested = false,
}: {
  id: string;
  label: string;
  count?: number;
  active: boolean;
  onSelect: () => void;
  nested?: boolean;
}) {
  return (
    <Link
      to="/reference"
      search={{ section: id }}
      resetScroll={false}
      onClick={onSelect}
      aria-current={active ? "page" : undefined}
      className={cn(
        LINK_CLASS,
        nested ? "pl-4" : "font-medium text-foreground",
        active && "bg-muted text-foreground",
      )}
    >
      <span>{label}</span>
      {count !== undefined && <Count value={count} />}
    </Link>
  );
}

function SearchInput({
  id,
  query,
  onQueryChange,
}: {
  id: string;
  query: string;
  onQueryChange: (value: string) => void;
}) {
  return (
    <div className="relative">
      <label htmlFor={id} className="sr-only">
        Search configuration
      </label>
      <Search
        size={14}
        strokeWidth={1.5}
        className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground"
        aria-hidden="true"
      />
      <input
        id={id}
        type="search"
        value={query}
        onChange={(event) => onQueryChange(event.target.value)}
        placeholder="Search configuration"
        className="h-8 w-full rounded-md border border-border/60 bg-background pr-8 pl-8 text-ui text-foreground outline-none placeholder:text-muted-foreground/60 focus-visible:border-foreground/30 focus-visible:ring-2 focus-visible:ring-leaf/40 focus-visible:ring-offset-2 focus-visible:ring-offset-background [&::-webkit-search-cancel-button]:hidden"
      />
      {query.length > 0 && (
        <button
          type="button"
          onClick={() => onQueryChange("")}
          aria-label="Clear search"
          className="absolute top-1/2 right-1 inline-flex size-6 -translate-y-1/2 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <X size={13} strokeWidth={1.5} />
        </button>
      )}
    </div>
  );
}

function SidebarNav({
  groups,
  ruleSections,
  bindingCount,
  dispatcherCount,
  envVarCount,
  activeSection,
  onSelect,
}: SchemaSidebarProps) {
  return (
    <nav aria-label="Reference sections" className="pb-2">
      <div className={DOMAIN_SPACING_CLASS}>
        <div className={DOMAIN_LABEL_CLASS}>Global options</div>
        <div className={SUB_GROUP_CLASS}>
          {groups.map((group) => (
            <NavItem
              key={group.id}
              id={`group-${group.id}`}
              label={group.label}
              count={group.entries.length}
              active={activeSection === `group-${group.id}`}
              onSelect={onSelect}
              nested
            />
          ))}
        </div>
      </div>

      <div className={DOMAIN_SPACING_CLASS}>
        <div className={DOMAIN_LABEL_CLASS}>Rules</div>
        <div className={SUB_GROUP_CLASS}>
          {ruleSections.map((rule) => (
            <NavItem
              key={rule.key}
              id={`rule-${rule.key}`}
              label={rule.label}
              count={rule.entries.length}
              active={activeSection === `rule-${rule.key}`}
              onSelect={onSelect}
              nested
            />
          ))}
        </div>
      </div>

      <div className={cn(DOMAIN_SPACING_CLASS, "space-y-0.5")}>
        <NavItem
          id="bindings"
          label="Bindings"
          count={bindingCount}
          active={activeSection === "bindings"}
          onSelect={onSelect}
        />
        <NavItem
          id="dispatchers"
          label="Dispatchers"
          count={dispatcherCount}
          active={activeSection === "dispatchers"}
          onSelect={onSelect}
        />
        <NavItem
          id="env-var"
          label="Environment & variables"
          count={envVarCount}
          active={activeSection === "env-var"}
          onSelect={onSelect}
        />
      </div>
    </nav>
  );
}

export function SchemaSidebar(props: SchemaSidebarProps) {
  return (
    <aside className="hidden lg:block">
      <div className="sticky top-[calc(var(--nav-height)+2rem)] max-h-[calc(100dvh-var(--nav-height)-4rem)] scrollbar-thin scrollbar-thumb-foreground/15 scrollbar-track-transparent overflow-y-auto">
        <div className="px-2 pb-4">
          <SearchInput
            id="reference-search-desktop"
            query={props.query}
            onQueryChange={props.onQueryChange}
          />
        </div>
        <SidebarNav {...props} />
      </div>
    </aside>
  );
}

export function SchemaMobileNav(props: SchemaSidebarProps) {
  const detailsRef = useRef<HTMLDetailsElement>(null);

  const select = () => {
    if (detailsRef.current) detailsRef.current.open = false;
    props.onSelect();
  };

  return (
    <div className="mb-8 space-y-2 lg:hidden">
      <SearchInput
        id="reference-search-mobile"
        query={props.query}
        onQueryChange={props.onQueryChange}
      />

      <details ref={detailsRef} className="group rounded-lg border border-border/70">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-3 py-2.5 text-ui font-medium text-foreground [&::-webkit-details-marker]:hidden">
          <span>Sections</span>
          <ChevronDown
            size={16}
            strokeWidth={1.5}
            className="text-muted-foreground transition-transform duration-150 group-open:rotate-180"
          />
        </summary>
        <div className="max-h-[60dvh] scrollbar-thin scrollbar-thumb-foreground/15 scrollbar-track-transparent overflow-y-auto border-t border-border/60 px-1 pb-2">
          <SidebarNav {...props} onSelect={select} />
        </div>
      </details>
    </div>
  );
}
