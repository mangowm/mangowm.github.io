"use client";

import { usePathname } from "fumadocs-core/framework";
import { useStaticSearch, type StaticOptions } from "fumadocs-core/search/client/orama-static";
import {
  SearchDialog,
  SearchDialogClose,
  SearchDialogContent,
  SearchDialogHeader,
  SearchDialogIcon,
  SearchDialogInput,
  SearchDialogList,
  SearchDialogOverlay,
  type SharedProps,
} from "fumadocs-ui/components/dialog/search";
import { scopeForPathname, type SearchScope } from "../search-filters";

type Props = SharedProps & StaticOptions & { scopes?: SearchScope[] };

export default function ScopedSearchDialog({ from, locale, scopes = [], ...props }: Props) {
  const pathname = usePathname();
  const tag = scopeForPathname(pathname, scopes);
  const search = useStaticSearch({ from, locale, tag });
  const query = typeof search.search === "string" ? search.search : "";

  return (
    <SearchDialog {...search} {...props} search={query}>
      <SearchDialogOverlay />
      <SearchDialogContent>
        <SearchDialogHeader>
          <SearchDialogIcon />
          <SearchDialogInput />
          <SearchDialogClose />
        </SearchDialogHeader>
        <SearchDialogList />
      </SearchDialogContent>
    </SearchDialog>
  );
}
