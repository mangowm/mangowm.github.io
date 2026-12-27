import { createFileRoute } from "@tanstack/react-router";
import { SchemaPage } from "@/components/schema/schema-page";
import { canonicalSchema } from "@/lib/canonical-schema";
import { ogPages } from "@/lib/og-pages";
import { pageMeta } from "@/lib/seo";

interface SchemaSearch {
  section?: string;
  entry?: string;
}

export const Route = createFileRoute("/reference")({
  validateSearch: (search: Record<string, unknown>): SchemaSearch => {
    const entryItem =
      typeof search.entry === "string"
        ? canonicalSchema.allEntries.find((item) => item.id === search.entry)
        : undefined;
    const section =
      entryItem?.sectionId ??
      (typeof search.section === "string" && canonicalSchema.sectionIds.includes(search.section)
        ? search.section
        : undefined);

    return { section, entry: entryItem?.id };
  },
  staticData: { layout: "reference" },
  head: () => ({ meta: pageMeta(ogPages.reference) }),
  component: SchemaRoute,
});

function SchemaRoute() {
  const { section, entry } = Route.useSearch();

  return <SchemaPage section={section} entry={entry} />;
}
