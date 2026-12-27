import type * as PageTree from "fumadocs-core/page-tree";

export type SearchScope = {
  url: string;
  tag: string;
};

export function getSearchTags(path: string): string[] {
  const [project, version] = path.split("/");
  if (!project) return [];
  return version ? [project, `${project}/${version}`] : [project];
}

export function getSearchScopes(tree: PageTree.Root): SearchScope[] {
  const scopes: SearchScope[] = [];

  for (const node of tree.children) {
    if (node.type !== "folder" || !node.$ref) continue;

    for (const child of node.children) {
      if (child.type !== "folder" || child.root !== true || !child.$ref) continue;

      const tag = child.$ref.folder;
      const project = node.$ref.folder;
      const version = tag.slice(project.length + 1);
      const pageUrl = folderUrl(child);
      const versioned =
        !!version &&
        (pageUrl?.startsWith(`/${project}/${version}/`) || pageUrl === `/${project}/${version}`);

      scopes.push({ url: versioned ? `/${tag}` : `/${project}`, tag });
    }
  }

  return scopes;
}

export function scopeForPathname(pathname: string, scopes: SearchScope[]): string | undefined {
  let match: SearchScope | undefined;

  for (const scope of scopes) {
    const url = scope.url.replace(/\/$/, "");
    const hit =
      pathname === url ||
      pathname.startsWith(`${url}/`) ||
      pathname.endsWith(url) ||
      pathname.includes(`${url}/`);

    if (hit && (!match || url.length > match.url.length)) match = scope;
  }

  return match?.tag;
}

function folderUrl(node: PageTree.Folder): string | undefined {
  if (node.index) return node.index.url;

  for (const child of node.children) {
    if (child.type === "page") return child.url;
    if (child.type === "folder") {
      const url = folderUrl(child);
      if (url) return url;
    }
  }
}
