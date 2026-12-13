import { rewriteMovedLinks } from "./links";

export interface Note {
  path: string;
  content: string;
  base: string | null;
}
export interface TreeEntry {
  path: string;
  type: string;
  mode: string;
  sha: string;
  size?: number;
}
export interface LocalImage {
  path: string;
  type: "image/png" | "image/jpeg" | "image/gif" | "image/webp";
  bytes: Uint8Array;
  synced: boolean;
}
export interface Workspace {
  id: string;
  fullName: string;
  githubAddressReused?: boolean;
  branch: string;
  head: string;
  tree: string;
  entries: TreeEntry[];
  notes: Note[];
  directories: string[];
  images?: LocalImage[];
  deletions?: Deletion[];
  updatedAt: string;
}
export interface Deletion {
  path: string;
  base: string;
}
export interface Repository {
  id: number;
  full_name: string;
  default_branch: string;
  private: boolean;
  description: string | null;
}
export const changes = (workspace: Workspace) =>
  workspace.notes.filter((note) => note.content !== note.base);
export const pendingDeletions = (workspace: Workspace) =>
  workspace.deletions ?? [];
const byPath = (a: { path: string }, b: { path: string }) =>
  a.path.localeCompare(b.path);
export const parentPath = (path: string) =>
  path.split("/").slice(0, -1).join("/");
export const fileName = (path: string) => path.split("/").at(-1)!;

export const noteMatchesQuery = (note: Note, query: string) =>
  fileName(note.path).toLowerCase().includes(query.toLowerCase()) ||
  note.content.toLowerCase().includes(query.toLowerCase());

export function notePreview(note: Note, query: string): string {
  const needle = query.toLowerCase();
  const match = note.content.toLowerCase().indexOf(needle);
  if (
    !needle ||
    fileName(note.path).toLowerCase().includes(needle) ||
    match < 0
  ) {
    return (
      note.content
        .replace(/[#*_`>]/g, "")
        .trim()
        .slice(0, 60) || "A fresh page, ready for you."
    );
  }
  // The row shows about 25 characters, so long queries get less lead-in to
  // keep the whole match visible.
  const lead = Math.max(0, Math.min(12, 22 - needle.length));
  const start = Math.max(0, match - lead);
  const end = Math.min(note.content.length, match + 60);
  const excerpt = note.content.slice(start, end).replace(/\s+/g, " ");
  return `${start > 0 ? "…" : ""}${excerpt}${end < note.content.length ? "…" : ""}`;
}

export const isMarkdown = (path: string) => /\.(md|markdown)$/i.test(path);
export const visiblePath = (path: string) =>
  path.split("/").every((part) => !part.startsWith("."));

export type RepositoryFullName = string & {
  readonly repositoryFullName: unique symbol;
};

export function validateRepositoryFullName(value: string): RepositoryFullName {
  if (
    !/^[a-zA-Z0-9_-]+\/[a-zA-Z0-9_.-]+$/.test(value) ||
    value.split("/").some((p) => p === "." || p === "..")
  ) {
    throw new Error("Use owner/repository or a GitHub HTTPS repository URL.");
  }
  return value as RepositoryFullName;
}

export class AmbiguousRepositoryAddressError extends Error {
  constructor() {
    super(
      "This URL could refer to two repositories. Enter the intended repository’s current owner/repository address.",
    );
  }
}

export function repositoryAddress(
  input: string,
  ...knownNames: (string | undefined)[]
): RepositoryFullName {
  const address = input.trim().replace(/\/+$/, "");
  const prefix = "https://github.com/";
  const isUrl = address.startsWith(prefix);
  const name = isUrl ? address.slice(prefix.length) : address;
  const exactName = knownNames.find(
    (knownName) => knownName?.toLowerCase() === name.toLowerCase(),
  );
  const parsedName = isUrl ? name.replace(/\.git$/, "") : name;
  if (isUrl && exactName && name !== parsedName)
    throw new AmbiguousRepositoryAddressError();
  return validateRepositoryFullName(exactName ?? parsedName);
}

export function safePath(input: string, markdown = false): string {
  let value = input.trim();
  if (
    !value ||
    value
      .split("/")
      .some(
        (part) =>
          !part ||
          part.startsWith(".") ||
          /[\\<>:"|?*\u0000-\u001f\u007f]/.test(part),
      )
  ) {
    throw new Error(
      "Use a relative path without hidden folders, parent paths, or special characters.",
    );
  }
  if (markdown && !isMarkdown(value)) {
    if (fileName(value).includes("."))
      throw new Error("Notes must end in .md or .markdown.");
    value += ".md";
  }
  if (value.length > 512)
    throw new Error("The path must be 512 characters or fewer.");
  return value;
}

// Walks percent-encoded `/`-separated segments from the note's folder; a path that leaves the repository or that safePath rejects gives null.
export function resolveRelativePath(notePath: string, relative: string) {
  const parts = parentPath(notePath).split("/").filter(Boolean);
  for (const segment of relative.split("/")) {
    let part: string;
    try {
      part = decodeURIComponent(segment);
    } catch {
      return null;
    }
    if (part.includes("/")) return null;
    if (part === ".") continue;
    if (part === "..") {
      if (!parts.length) return null;
      parts.pop();
    } else parts.push(part);
  }
  const path = parts.join("/");
  try {
    return safePath(path) === path ? path : null;
  } catch {
    return null;
  }
}

export function addPath(
  workspace: Workspace,
  input: string,
  directory: boolean,
): Workspace {
  const path = safePath(input, !directory);
  const deleted = directory
    ? undefined
    : pendingDeletions(workspace).find((d) => d.path === path);
  // Recreating a note that waits to be deleted turns into an edit of that file.
  if (deleted)
    return {
      ...workspace,
      deletions: pendingDeletions(workspace).filter((d) => d !== deleted),
      notes: [
        ...workspace.notes,
        { path, content: "", base: deleted.base },
      ].sort(byPath),
    };
  const files = new Set([
    ...workspace.entries.filter((e) => e.type !== "tree").map((e) => e.path),
    ...workspace.notes.map((n) => n.path),
  ]);
  if (files.has(path) || workspace.directories.includes(path))
    throw new Error("That path already exists.");
  const parents = path
    .split("/")
    .slice(0, -1)
    .map((_, i, parts) => parts.slice(0, i + 1).join("/"));
  if (parents.some((p) => files.has(p)))
    throw new Error("A parent path is already a file.");
  return {
    ...workspace,
    directories: [
      ...new Set([
        ...workspace.directories,
        ...parents,
        ...(directory ? [path] : []),
      ]),
    ].sort(),
    notes: directory
      ? workspace.notes
      : [...workspace.notes, { path, content: "", base: null }].sort(byPath),
  };
}

export function deleteNote(workspace: Workspace, path: string): Workspace {
  const note = workspace.notes.find((n) => n.path === path);
  if (!note) throw new Error("That note does not exist.");
  return {
    ...workspace,
    notes: workspace.notes.filter((n) => n !== note),
    ...(note.base !== null && {
      deletions: [...pendingDeletions(workspace), { path, base: note.base }],
    }),
  };
}

// A move of a synced note is staged as a deletion of the old path plus a note at the new path, so sync commits both in one tree.
// A move to another folder rewrites the note's own relative links and images so they keep pointing at the same files.
export function moveNote(
  workspace: Workspace,
  from: string,
  input: string,
): Workspace {
  const note = workspace.notes.find((n) => n.path === from);
  if (!note) throw new Error("That note does not exist.");
  const path = safePath(input, true);
  if (path === from) throw new Error("The note is already at that path.");
  // A file waiting to be deleted is no conflict: the moved note becomes an edit of it.
  const deleted = pendingDeletions(workspace).find((d) => d.path === path);
  const files = new Set([
    ...workspace.entries.filter((e) => e.type !== "tree").map((e) => e.path),
    ...workspace.notes.map((n) => n.path),
    ...(workspace.images ?? []).map((i) => i.path),
  ]);
  const folders = new Set([
    ...workspace.entries.filter((e) => e.type === "tree").map((e) => e.path),
    ...workspace.directories,
  ]);
  if (!deleted && (files.has(path) || folders.has(path)))
    throw new Error("That path already exists.");
  const parents = path
    .split("/")
    .slice(0, -1)
    .map((_, i, parts) => parts.slice(0, i + 1).join("/"));
  if (parents.some((p) => files.has(p)))
    throw new Error("A parent path is already a file.");
  const deletions = [
    ...pendingDeletions(workspace).filter((d) => d !== deleted),
    ...(note.base !== null ? [{ path: from, base: note.base }] : []),
  ];
  return {
    ...workspace,
    directories: [...new Set([...workspace.directories, ...parents])].sort(),
    notes: [
      ...workspace.notes.filter((n) => n !== note),
      {
        path,
        content:
          parentPath(from) === parentPath(path)
            ? note.content
            : rewriteMovedLinks(note.content, from, path),
        base: deleted?.base ?? null,
      },
    ].sort(byPath),
    ...((workspace.deletions || deletions.length > 0) && { deletions }),
  };
}

export function restoreNote(workspace: Workspace, path: string): Workspace {
  const deleted = pendingDeletions(workspace).find((d) => d.path === path);
  if (!deleted) throw new Error("That deletion is not pending.");
  return {
    ...workspace,
    deletions: pendingDeletions(workspace).filter((d) => d !== deleted),
    notes: [
      ...workspace.notes,
      { path, content: deleted.base, base: deleted.base },
    ].sort(byPath),
  };
}

export function discardNote(workspace: Workspace, path: string): Workspace {
  const note = workspace.notes.find((n) => n.path === path);
  if (!note) throw new Error("That note does not exist.");
  if (note.base === null) throw new Error("That note was never synced.");
  return {
    ...workspace,
    notes: workspace.notes.map((n) =>
      n === note ? { ...n, content: note.base! } : n,
    ),
  };
}

export function isEmptyDirectory(workspace: Workspace, path: string): boolean {
  const prefix = `${path}/`;
  return ![
    ...workspace.notes,
    ...workspace.directories.map((d) => ({ path: d })),
    ...(workspace.images ?? []),
    ...pendingDeletions(workspace),
    ...workspace.entries,
  ].some((item) => item.path.startsWith(prefix));
}

export function removeDirectory(workspace: Workspace, path: string): Workspace {
  if (!workspace.directories.includes(path))
    throw new Error("That folder does not exist.");
  if (!isEmptyDirectory(workspace, path))
    throw new Error("Only empty folders can be deleted.");
  return {
    ...workspace,
    directories: workspace.directories.filter((d) => d !== path),
  };
}

// Apply a sync of `sent` to `current`, the copy as it is now, so edits made while it ran stay pending.
export function applySyncResult(
  sent: Workspace,
  synced: Workspace,
  current: Workspace,
): Workspace {
  const sentNotes = new Map(sent.notes.map((n) => [n.path, n.content]));
  const sentDeletions = new Set(pendingDeletions(sent).map((d) => d.path));
  const sentImages = new Set(
    (sent.images ?? []).filter((i) => !i.synced).map((i) => i.path),
  );
  const notes = current.notes.map((note) =>
    sentNotes.has(note.path)
      ? { ...note, base: sentNotes.get(note.path)! }
      : sentDeletions.has(note.path)
        ? { ...note, base: null }
        : note,
  );
  // A note that was sent and has since been deleted now exists remotely with the sent content.
  const removed = sent.notes
    .filter((n) => !current.notes.some((c) => c.path === n.path))
    .map((n) => ({ path: n.path, base: n.content }));
  const deletions = [
    ...pendingDeletions(current).filter(
      (d) => !sentDeletions.has(d.path) && !sentNotes.has(d.path),
    ),
    ...removed,
  ];
  return {
    ...current,
    fullName: synced.fullName,
    head: synced.head,
    tree: synced.tree,
    entries: synced.entries,
    notes,
    ...((current.deletions || deletions.length > 0) && { deletions }),
    ...(current.images && {
      images: current.images.map((image) =>
        sentImages.has(image.path) ? { ...image, synced: true } : image,
      ),
    }),
    updatedAt: synced.updatedAt,
  };
}

// A plain `![alt](dest)` round-trips through Write unchanged; titles, escapes and non-ASCII destinations may not.
const simpleImage =
  /^!\[[^[\]\\*_`<>\r\n]*\]\((?:(?![()<>"'\\])[\x21-\x7e])+\)/;
function hasComplexImage(markdown: string): boolean {
  for (
    let index = markdown.indexOf("![");
    index !== -1;
    index = markdown.indexOf("![", index + 1)
  ) {
    if (
      markdown[index - 1] === "[" ||
      markdown[index - 1] === "\\" ||
      !simpleImage.test(markdown.slice(index))
    )
      return true;
  }
  return false;
}

// Front matter needs a closing delimiter line, so a note that merely starts with a horizontal rule stays in Write.
const frontMatter =
  /^\ufeff?(?:---[ \t]*\r?\n(?:[^\n]*\n)*?(?:---|\.\.\.)|\+\+\+[ \t]*\r?\n(?:[^\n]*\n)*?\+\+\+)[ \t]*\r?(?:\n|$)/;

// Write escapes or encodes these characters in link text, so an autolink holding one would not round-trip unchanged.
const autolinkUrl =
  /[hH][tT][tT][pP][sS]?:\/\/(?:(?![<>\\`*_[\]~&])[\x21-\x7e])+/.source;
export const writeAutolinkUrl = new RegExp(`^${autolinkUrl}$`);
// An http(s) autolink like <https://example.com> is a link, not HTML.
const htmlTag = new RegExp(`<(?!${autolinkUrl}>)\\/?[a-zA-Z!][^>]*>`);

// These constructs are intentionally source-only so a rich-text round trip cannot silently discard them.
export function requiresSource(markdown: string): boolean {
  return (
    frontMatter.test(markdown) ||
    hasComplexImage(markdown) ||
    htmlTag.test(markdown) ||
    /^\s*\[[^\]]+\]:|^\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+\[[ xX]\]|^\s*\|?.*\|.*\r?\n\s*\|?\s*:?-+/m.test(
      markdown,
    )
  );
}
