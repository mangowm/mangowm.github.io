import type { SearchScope } from "./search-filters";

declare module "fumadocs-ui/components/dialog/search-default" {
  interface DefaultSearchDialogProps {
    scopes?: SearchScope[];
  }
}
