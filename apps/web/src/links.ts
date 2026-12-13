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

const encodeName = (text: string) =>
  encodeURIComponent(text).replace(/\(/g, "%28").replace(/\)/g, "%29");

const encodeSegments = (value: string, encode: (segment: string) => string) =>
  value
    .split("/")
    .map((segment) =>
      segment === "." || segment === ".." ? segment : encode(segment),
    )
    .join("/");

// The dialog saves a typed path percent-encoded; a typed `#` is part of the file name. A value with `%` links a note of exactly that
// literal name if one exists, is read literally if an escape is malformed, and is otherwise kept as already encoded and checked decoded.
export function noteLinkHref(
  notePath: string,
  input: string,
  hasNote: (path: string) => boolean,
) {
  const value = input.trim();
  if (
    !value ||
    scheme.test(value) ||
    value.startsWith("/") ||
    value.includes("\\")
  )
    return null;
  const markdownPath = (href: string) => {
    const path = resolveNoteLink(notePath, href);
    return path && isMarkdown(path) ? path : null;
  };
  const literal = encodeSegments(value, encodeName);
  const literalPath = markdownPath(literal);
  if (!value.includes("%") || /%(?![0-9a-f]{2})/i.test(value))
    return literalPath ? literal : null;
  if (literalPath && hasNote(literalPath)) return literal;
  const encoded = encodeSegments(value, (segment) =>
    segment
      .split(/(%[0-9a-f]{2})/i)
      .map((part, i) => (i % 2 ? part : encodeName(part)))
      .join(""),
  );
  return markdownPath(encoded) ? encoded : null;
}
