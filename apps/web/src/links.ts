import { isMarkdown, resolveRelativePath } from "./model";

const scheme = /^[a-z][a-z0-9+.-]*:/i;

export const isRelativeLink = (href: string) =>
  !!href &&
  !scheme.test(href) &&
  !href.startsWith("/") &&
  !href.startsWith("#");

// A relative link names a note through the same checks as images; the fragment is ignored and anything else resolves to nothing.
export function resolveNoteLink(notePath: string, href: string) {
  if (!isRelativeLink(href) || href.includes("?")) return null;
  const path = href.split("#")[0];
  return path ? resolveRelativePath(notePath, path) : null;
}

// The dialog takes a plain path as the user sees it and saves it percent-encoded; a typed `#` is part of the file name.
export function noteLinkHref(notePath: string, input: string) {
  const value = input.trim();
  if (
    !value ||
    scheme.test(value) ||
    value.startsWith("/") ||
    value.includes("\\")
  )
    return null;
  const href = value
    .split("/")
    .map((segment) =>
      segment === "." || segment === ".."
        ? segment
        : encodeURIComponent(segment)
            .replace(/\(/g, "%28")
            .replace(/\)/g, "%29"),
    )
    .join("/");
  const path = resolveNoteLink(notePath, href);
  return path && isMarkdown(path) ? href : null;
}
