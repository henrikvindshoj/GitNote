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
// The state of the branch on GitHub, with Markdown contents by path.
export interface RemoteSnapshot {
  head: string;
  tree: string;
  entries: TreeEntry[];
  directories: string[];
  markdown: Map<string, string>;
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

export type FileTreeRow =
  | { kind: "folder"; path: string; depth: number; expanded: boolean }
  | { kind: "note"; note: Note; depth: number }
  | { kind: "pdf"; entry: TreeEntry; depth: number };

// The file panel rows in display order, PDFs after the notes of each folder. A query ignores `expanded` and shows the matches with their ancestors expanded.
export function fileTree(
  workspace: Workspace,
  expanded: ReadonlySet<string>,
  query: string,
  pdfs: TreeEntry[] = [],
): FileTreeRow[] {
  let notes = workspace.notes;
  let folders = new Set(
    [
      ...workspace.notes,
      ...pdfs,
      ...workspace.directories.map((path) => ({ path })),
    ]
      .flatMap((item) => ancestors(item.path))
      .concat(workspace.directories),
  );
  let open = (path: string) => expanded.has(path);
  if (query) {
    const named = (path: string) =>
      fileName(path).toLowerCase().includes(query.toLowerCase());
    notes = notes.filter((n) => noteMatchesQuery(n, query));
    pdfs = pdfs.filter((e) => named(e.path));
    const matches = [...folders].filter(named);
    const parents = new Set(
      [
        ...notes.map((n) => n.path),
        ...pdfs.map((e) => e.path),
        ...matches,
      ].flatMap(ancestors),
    );
    folders = new Set([...matches, ...parents]);
    open = (path) => parents.has(path);
  }
  const children = new Map<
    string,
    { folders: string[]; notes: Note[]; pdfs: TreeEntry[] }
  >();
  const childrenOf = (path: string) => {
    if (!children.has(path))
      children.set(path, { folders: [], notes: [], pdfs: [] });
    return children.get(path)!;
  };
  for (const path of folders) childrenOf(parentPath(path)).folders.push(path);
  for (const note of notes) childrenOf(parentPath(note.path)).notes.push(note);
  for (const entry of pdfs) childrenOf(parentPath(entry.path)).pdfs.push(entry);
  const rows: FileTreeRow[] = [];
  const visit = (path: string, depth: number) => {
    const entries = children.get(path);
    if (!entries) return;
    for (const folder of entries.folders.sort((a, b) => a.localeCompare(b))) {
      const isOpen = open(folder);
      rows.push({ kind: "folder", path: folder, depth, expanded: isOpen });
      if (isOpen) visit(folder, depth + 1);
    }
    for (const note of [...entries.notes].sort(byPath))
      rows.push({ kind: "note", note, depth });
    for (const entry of [...entries.pdfs].sort(byPath))
      rows.push({ kind: "pdf", entry, depth });
  };
  visit("", 0);
  return rows;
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

export type UpdateConflict =
  // Both sides edited the note, or both added it with different content.
  | { kind: "edited"; path: string; local: string; remote: string }
  | { kind: "deletedOnGitHub"; path: string; local: string }
  | { kind: "deletedLocally"; path: string; remote: string }
  | { kind: "image"; path: string; image: LocalImage };
export type UpdateChoice = "mine" | "github";

const ancestors = (path: string) =>
  path
    .split("/")
    .slice(0, -1)
    .map((_, i, parts) => parts.slice(0, i + 1).join("/"));

// A three-way comparison of the last synced, local and GitHub content of each path; unresolved conflicts are left out.
function mergeUpdate(
  workspace: Workspace,
  remote: RemoteSnapshot,
  choices: ReadonlyMap<string, UpdateChoice>,
) {
  const conflicts: UpdateConflict[] = [];
  const notes: Note[] = [];
  const deletions: Deletion[] = [];
  const images: LocalImage[] = [];
  const resolve = (
    conflict: UpdateConflict,
    mine: () => void,
    github: () => void,
  ) => {
    conflicts.push(conflict);
    const choice = choices.get(conflict.path);
    if (choice === "mine") mine();
    else if (choice === "github") github();
  };
  for (const note of workspace.notes) {
    const theirs = remote.markdown.get(note.path);
    const local = note.content;
    if (note.base === null) {
      if (theirs === undefined) notes.push(note);
      else if (theirs === local) notes.push({ ...note, base: theirs });
      else
        resolve(
          { kind: "edited", path: note.path, local, remote: theirs },
          () => notes.push({ ...note, base: theirs }),
          () => notes.push({ ...note, content: theirs, base: theirs }),
        );
    } else if (theirs === note.base) notes.push(note);
    else if (theirs === undefined) {
      if (local !== note.base)
        resolve(
          { kind: "deletedOnGitHub", path: note.path, local },
          () => notes.push({ ...note, base: null }),
          () => {},
        );
    } else if (local === note.base || local === theirs)
      notes.push({ ...note, content: theirs, base: theirs });
    else
      resolve(
        { kind: "edited", path: note.path, local, remote: theirs },
        () => notes.push({ ...note, base: theirs }),
        () => notes.push({ ...note, content: theirs, base: theirs }),
      );
  }
  for (const deletion of pendingDeletions(workspace)) {
    const theirs = remote.markdown.get(deletion.path);
    if (theirs === deletion.base) deletions.push(deletion);
    else if (theirs !== undefined)
      resolve(
        { kind: "deletedLocally", path: deletion.path, remote: theirs },
        () => deletions.push({ ...deletion, base: theirs }),
        () =>
          notes.push({ path: deletion.path, content: theirs, base: theirs }),
      );
  }
  const local = new Set(
    [...workspace.notes, ...pendingDeletions(workspace)].map((n) => n.path),
  );
  for (const [path, content] of remote.markdown)
    if (!local.has(path)) notes.push({ path, content, base: content });
  const remoteFiles = new Map(
    remote.entries.filter((e) => e.type !== "tree").map((e) => [e.path, e]),
  );
  const oldFiles = new Map(workspace.entries.map((e) => [e.path, e]));
  for (const image of workspace.images ?? []) {
    const theirs = remoteFiles.get(image.path);
    if (image.synced) {
      // Synced images are a cache of GitHub content, so keep only those whose blob is unchanged.
      const old = oldFiles.get(image.path);
      if (
        theirs?.type === "blob" &&
        old?.type === "blob" &&
        theirs.sha === old.sha
      )
        images.push(image);
    } else if (!theirs) images.push(image);
    else
      resolve(
        { kind: "image", path: image.path, image },
        () => images.push(image),
        () => {},
      );
  }
  // Whole-note choices cannot build a valid tree when a kept local file collides with a file or folder on GitHub.
  const remoteFolders = new Set(
    remote.entries.filter((e) => e.type === "tree").map((e) => e.path),
  );
  for (const item of [...notes, ...images.filter((i) => !i.synced)]) {
    const parents = ancestors(item.path);
    if (
      remoteFolders.has(item.path) ||
      parents.some((p) => remoteFiles.has(p)) ||
      ("content" in item &&
        remoteFiles.has(item.path) &&
        !remote.markdown.has(item.path))
    )
      throw new Error(
        `${item.path} collides with a file or folder on GitHub. Move or delete it on this device, then update again.`,
      );
  }
  return { conflicts, notes, deletions, images };
}

export const updateConflicts = (workspace: Workspace, remote: RemoteSnapshot) =>
  mergeUpdate(workspace, remote, new Map()).conflicts;

// The workspace at GitHub's new head with local changes kept; it needs one choice per conflict.
export function applyUpdate(
  workspace: Workspace,
  remote: RemoteSnapshot,
  choices: ReadonlyMap<string, UpdateChoice>,
): Workspace {
  const { conflicts, notes, deletions, images } = mergeUpdate(
    workspace,
    remote,
    choices,
  );
  if (conflicts.some((c) => !choices.has(c.path)))
    throw new Error("Choose a version for every conflicting file.");
  const oldFolders = new Set(
    workspace.entries.filter((e) => e.type === "tree").map((e) => e.path),
  );
  const directories = new Set([
    ...remote.directories,
    ...workspace.directories.filter((d) => !oldFolders.has(d)),
    ...[...notes, ...deletions, ...images.filter((i) => !i.synced)].flatMap(
      (item) => ancestors(item.path),
    ),
  ]);
  return {
    ...workspace,
    head: remote.head,
    tree: remote.tree,
    entries: remote.entries,
    notes: notes.sort(byPath),
    directories: [...directories].sort(),
    ...((workspace.deletions || deletions.length > 0) && { deletions }),
    ...(workspace.images && { images }),
    updatedAt: new Date().toISOString(),
  };
}

// Markdown paths whose local content or existence differs after an update.
export function updatedNoteCount(before: Workspace, after: Workspace) {
  const contents = (w: Workspace) =>
    new Map(w.notes.map((n) => [n.path, n.content]));
  const old = contents(before);
  const next = contents(after);
  return [...new Set([...old.keys(), ...next.keys()])].filter(
    (path) => old.get(path) !== next.get(path),
  ).length;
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
