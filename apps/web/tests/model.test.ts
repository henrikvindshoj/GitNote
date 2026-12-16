import { describe, expect, it } from "vitest";
import {
  addPath,
  AmbiguousRepositoryAddressError,
  applySyncResult,
  changes,
  deleteNote,
  discardNote,
  fileTree,
  isEmptyDirectory,
  moveNote,
  noteMatchesQuery,
  notePreview,
  pendingDeletions,
  removeDirectory,
  repositoryAddress,
  requiresSource,
  restoreNote,
  safePath,
  type TreeEntry,
  type Workspace,
} from "../src/model";
const image = {
  path: "images/a.png",
  type: "image/png" as const,
  bytes: Uint8Array.from([1]),
  synced: false,
};
export const fixture: Workspace = {
  id: "1",
  fullName: "writer/notes",
  branch: "main",
  head: "head1",
  tree: "tree1",
  entries: [
    { path: "README.md", mode: "100644", type: "blob", sha: "blob1" },
    { path: "image.png", mode: "100644", type: "blob", sha: "blob2" },
  ],
  notes: [{ path: "README.md", content: "# Hello\n", base: "# Hello\n" }],
  directories: [],
  updatedAt: "2026-01-01T00:00:00Z",
};
describe("repository addresses and paths", () => {
  it("accepts GitHub HTTPS URLs and owner/name", () => {
    expect(repositoryAddress(" https://github.com/writer/notes.git/ ")).toBe(
      "writer/notes",
    );
    expect(repositoryAddress("writer/notes")).toBe("writer/notes");
    expect(repositoryAddress("writer/notes.git")).toBe("writer/notes.git");
  });
  it("preserves an exact known name and rejects ambiguity in a clone URL", () => {
    expect(repositoryAddress(" writer/notes.git ", "Writer/Notes.git")).toBe(
      "Writer/Notes.git",
    );
    expect(() =>
      repositoryAddress(
        " https://github.com/writer/notes.git/ ",
        "Writer/Notes.git",
      ),
    ).toThrow(AmbiguousRepositoryAddressError);
    expect(
      repositoryAddress(
        "https://github.com/writer/notes.git.git",
        "Writer/Notes.git",
      ),
    ).toBe("writer/notes.git");
    expect(
      repositoryAddress(
        "https://github.com/writer/other.git",
        "Writer/Notes.git",
      ),
    ).toBe("writer/other");
  });
  it.each([
    "https://evil.test/writer/notes",
    "writer/notes/tree/main",
    "../notes",
    "writer/..",
    "writer/notes?token=secret",
    "git@github.com:writer/notes",
  ])("rejects unsafe address %s", (value) =>
    expect(() => repositoryAddress(value)).toThrow(),
  );
  it.each([
    "../note",
    "/note",
    ".git/config",
    "folder//note",
    "folder/..",
    "folder\\note",
    "bad\u0000name",
    "folder/",
    "folder/a.txt",
  ])("rejects unsafe note path %s", (value) =>
    expect(() => safePath(value, true)).toThrow(),
  );
  it("allows Unicode and appends Markdown extension", () =>
    expect(safePath("idéer/日本語", true)).toBe("idéer/日本語.md"));
  it("detects collisions with files and folders, including non-Markdown files", () => {
    expect(() => addPath(fixture, "README.md/note", false)).toThrow("parent");
    expect(() => addPath(fixture, "image.png", true)).toThrow("exists");
    expect(() =>
      addPath({ ...fixture, directories: ["draft.md"] }, "draft.md", false),
    ).toThrow("exists");
  });
  it("creates parent folders but only counts notes as changes", () => {
    const folder = addPath(fixture, "ideas/drafts", true);
    expect(changes(folder)).toHaveLength(0);
    const note = addPath(folder, "ideas/drafts/today", false);
    expect(note.directories).toEqual(["ideas", "ideas/drafts"]);
    expect(changes(note)).toEqual([
      { path: "ideas/drafts/today.md", content: "", base: null },
    ]);
  });
  it("clears dirty state when an edit is reverted", () => {
    expect(
      changes({
        ...fixture,
        notes: [{ ...fixture.notes[0], content: "Changed" }],
      }),
    ).toHaveLength(1);
    expect(changes(fixture)).toHaveLength(0);
  });
});

describe("note search", () => {
  const note = {
    path: "ideas/Groceries.md",
    content: "# Shopping\n\nBuy oat milk and qa-unicorn-marker bread.\n",
    base: null,
  };
  it("matches text in the note body", () =>
    expect(noteMatchesQuery(note, "oat milk")).toBe(true));
  it("matches the body in a different case", () =>
    expect(noteMatchesQuery(note, "QA-UNICORN-MARKER")).toBe(true));
  it.each(["Groceries", "grocer", "GROCERIES.MD"])(
    "matches the file name %s",
    (query) => expect(noteMatchesQuery(note, query)).toBe(true),
  );
  it("misses when neither name nor body contains the query", () =>
    expect(noteMatchesQuery(note, "absent")).toBe(false));
  it("matches every note with an empty query", () =>
    expect(noteMatchesQuery({ ...note, content: "" }, "")).toBe(true));
  it("keeps the start-of-note preview for an empty query or a name match", () => {
    expect(notePreview(note, "")).toBe(
      "Shopping\n\nBuy oat milk and qa-unicorn-marker bread.",
    );
    expect(notePreview(note, "grocer")).toBe(notePreview(note, ""));
    expect(notePreview({ ...note, content: "" }, "groceries")).toBe(
      "A fresh page, ready for you.",
    );
  });
  it("shows the text around a body-only match as written", () =>
    expect(notePreview(note, "QA-UNICORN")).toBe(
      "…at milk and qa-unicorn-marker bread. ",
    ));
  it("has no leading ellipsis when the match is near the start", () =>
    expect(notePreview(note, "shopping")).toBe(
      "# Shopping Buy oat milk and qa-unicorn-marker bread. ",
    ));
  it("shortens the lead-in so a long match stays near the start", () => {
    const query = "a-rather-long-search-phrase";
    const content = `${"intro ".repeat(20)}${query} and more`;
    expect(notePreview({ ...note, content }, "rather-long-search")).toBe(
      "…o a-rather-long-search-phrase and more",
    );
    expect(notePreview({ ...note, content }, query)).toBe(`…${query} and more`);
  });
  it("cuts a match deep in a long body on both sides and collapses whitespace", () => {
    const content = `${"intro ".repeat(20)}the\n\n  marker_text${" tail".repeat(20)}`;
    const preview = notePreview({ ...note, content }, "MARKER_TEXT");
    expect(preview).toMatch(/^…/);
    expect(preview).toMatch(/…$/);
    expect(preview).toContain("tro the marker_text tail");
    expect(preview).not.toMatch(/\s{2}|\n/);
  });
});

describe("file tree", () => {
  const note = (path: string, content = "") => ({ path, content, base: null });
  const workspace: Workspace = {
    ...fixture,
    notes: [
      note("README.md", "# Hello"),
      note("ideas/advanced.md", "A tiny marker word"),
      note("ideas/deep/plan.md", "Plans"),
      note("journal/2026/today.md", "Today"),
      note("zebra.md", "Stripes"),
    ],
    directories: ["empty", "ideas", "ideas/deep", "journal", "journal/2026"],
  };
  const rows = (expanded: string[], query = "", pdfs: TreeEntry[] = []) =>
    fileTree(workspace, new Set(expanded), query, pdfs).map((row) =>
      row.kind === "folder"
        ? `${row.depth} ${row.path}/ ${row.expanded ? "open" : "closed"}`
        : `${row.depth} ${row.kind === "pdf" ? row.entry.path : row.note.path}`,
    );
  it("shows only the root level, folders first, when nothing is expanded", () =>
    expect(rows([])).toEqual([
      "0 empty/ closed",
      "0 ideas/ closed",
      "0 journal/ closed",
      "0 README.md",
      "0 zebra.md",
    ]));
  it("lists expanded children beneath their folder with increasing depth", () =>
    expect(rows(["ideas", "ideas/deep"])).toEqual([
      "0 empty/ closed",
      "0 ideas/ open",
      "1 ideas/deep/ open",
      "2 ideas/deep/plan.md",
      "1 ideas/advanced.md",
      "0 journal/ closed",
      "0 README.md",
      "0 zebra.md",
    ]));
  it("hides an expanded folder whose parent is collapsed", () =>
    expect(rows(["journal/2026"])).toEqual(rows([])));
  it("treats every ancestor of a note as a folder", () =>
    expect(
      fileTree(
        { ...workspace, notes: [note("a/b/c.md")], directories: [] },
        new Set(["a", "a/b"]),
        "",
      ),
    ).toEqual([
      { kind: "folder", path: "a", depth: 0, expanded: true },
      { kind: "folder", path: "a/b", depth: 1, expanded: true },
      { kind: "note", note: note("a/b/c.md"), depth: 2 },
    ]));
  it("shows notes matching by text with their ancestors expanded", () =>
    expect(rows([], "MARKER")).toEqual([
      "0 ideas/ open",
      "1 ideas/advanced.md",
    ]));
  it("shows folders matching by name with their ancestors, and only matches beneath them", () =>
    expect(rows([], "20")).toEqual([
      "0 journal/ open",
      "1 journal/2026/ closed",
    ]));
  it("matches note names and folder names together", () =>
    expect(rows([], "DEEP")).toEqual([
      "0 ideas/ open",
      "1 ideas/deep/ closed",
    ]));
  it("ignores the expanded set while searching", () =>
    expect(rows(["ideas", "journal", "journal/2026"], "plan")).toEqual([
      "0 ideas/ open",
      "1 ideas/deep/ open",
      "2 ideas/deep/plan.md",
    ]));
  it("returns nothing when nothing matches", () =>
    expect(rows(["ideas"], "absent")).toEqual([]));
  const pdf = (path: string): TreeEntry => ({
    path,
    mode: "100644",
    type: "blob",
    sha: `sha-${path}`,
  });
  const pdfs = [pdf("Zine.pdf"), pdf("ideas/Guide.pdf"), pdf("scans/a.pdf")];
  it("lists PDFs after the notes of their folder, and their folders", () =>
    expect(rows(["ideas"], "", pdfs)).toEqual([
      "0 empty/ closed",
      "0 ideas/ open",
      "1 ideas/deep/ closed",
      "1 ideas/advanced.md",
      "1 ideas/Guide.pdf",
      "0 journal/ closed",
      "0 scans/ closed",
      "0 README.md",
      "0 zebra.md",
      "0 Zine.pdf",
    ]));
  it("matches PDFs by name with their ancestors expanded", () =>
    expect(rows([], "GUIDE", pdfs)).toEqual([
      "0 ideas/ open",
      "1 ideas/Guide.pdf",
    ]));
});
describe("note deletion", () => {
  const synced: Workspace = {
    ...fixture,
    notes: [
      { path: "README.md", content: "# Hello\n", base: "# Hello\n" },
      { path: "ideas/a.md", content: "Edited", base: "A" },
      { path: "ideas/new.md", content: "Draft", base: null },
    ],
    directories: ["ideas"],
    images: [image],
  };
  it("records a synced note as a pending deletion", () => {
    const next = deleteNote(synced, "README.md");
    expect(next.notes.map((n) => n.path)).toEqual([
      "ideas/a.md",
      "ideas/new.md",
    ]);
    expect(pendingDeletions(next)).toEqual([
      { path: "README.md", base: "# Hello\n" },
    ]);
    expect(next.directories).toBe(synced.directories);
    expect(next.images).toBe(synced.images);
    expect(next.entries).toBe(synced.entries);
    expect(synced.notes).toHaveLength(3);
  });
  it("records the GitHub content of an edited note and discards the edits", () => {
    const next = deleteNote(synced, "ideas/a.md");
    expect(pendingDeletions(next)).toEqual([{ path: "ideas/a.md", base: "A" }]);
    expect(changes(next).map((n) => n.path)).toEqual(["ideas/new.md"]);
  });
  it("removes a never-synced note without a pending deletion", () => {
    const next = deleteNote(synced, "ideas/new.md");
    expect(next.notes.map((n) => n.path)).toEqual(["README.md", "ideas/a.md"]);
    expect("deletions" in next).toBe(false);
    expect(pendingDeletions(next)).toEqual([]);
    expect(next.directories).toEqual(["ideas"]);
  });
  it("rejects unknown paths", () => {
    expect(() => deleteNote(synced, "missing.md")).toThrow();
    expect(() => restoreNote(synced, "README.md")).toThrow();
  });
  it("restores a pending deletion with its GitHub content in path order", () => {
    const deleted = deleteNote(deleteNote(synced, "ideas/a.md"), "README.md");
    const next = restoreNote(deleted, "ideas/a.md");
    expect(pendingDeletions(next)).toEqual([
      { path: "README.md", base: "# Hello\n" },
    ]);
    expect(next.notes).toEqual([
      { path: "ideas/a.md", content: "A", base: "A" },
      { path: "ideas/new.md", content: "Draft", base: null },
    ]);
    expect(changes(restoreNote(next, "README.md"))).toHaveLength(1);
  });
  it("turns a new note at a pending-deletion path into an edit", () => {
    const deleted = deleteNote(synced, "README.md");
    expect(() => addPath(deleted, "README.md", true)).toThrow("exists");
    const next = addPath(deleted, "README", false);
    expect(pendingDeletions(next)).toEqual([]);
    expect(next.notes.find((n) => n.path === "README.md")).toEqual({
      path: "README.md",
      content: "",
      base: "# Hello\n",
    });
    expect(changes(next).map((n) => n.path)).toContain("README.md");
    expect(() => addPath(next, "README.md", false)).toThrow("exists");
  });
  it("counts deletions separately from changed notes", () => {
    const next = deleteNote(fixture, "README.md");
    expect(changes(next)).toHaveLength(0);
    expect(pendingDeletions(next)).toHaveLength(1);
  });
  it("reads a legacy workspace without deletions", () => {
    expect("deletions" in fixture).toBe(false);
    expect(pendingDeletions(fixture)).toEqual([]);
    expect(addPath(fixture, "new", false).deletions).toBeUndefined();
  });
});
describe("discarding an edit", () => {
  const synced: Workspace = {
    ...fixture,
    notes: [
      { path: "README.md", content: "# Hello\n", base: "# Hello\n" },
      { path: "ideas/a.md", content: "Edited", base: "A" },
      { path: "ideas/b.md", content: "Changed", base: "B" },
      { path: "ideas/new.md", content: "Draft", base: null },
    ],
    directories: ["ideas"],
    images: [image],
    deletions: [{ path: "old.md", base: "Old" }],
  };
  it("sets a modified synced note back to its synced content", () => {
    const next = discardNote(synced, "ideas/a.md");
    expect(next.notes).toEqual([
      { path: "README.md", content: "# Hello\n", base: "# Hello\n" },
      { path: "ideas/a.md", content: "A", base: "A" },
      { path: "ideas/b.md", content: "Changed", base: "B" },
      { path: "ideas/new.md", content: "Draft", base: null },
    ]);
    expect(changes(next).map((n) => n.path)).toEqual([
      "ideas/b.md",
      "ideas/new.md",
    ]);
  });
  it("leaves images, deletions and the input unchanged", () => {
    const next = discardNote(synced, "ideas/a.md");
    expect(next.images).toBe(synced.images);
    expect(next.deletions).toBe(synced.deletions);
    expect(next.directories).toBe(synced.directories);
    expect(next.entries).toBe(synced.entries);
    expect(synced.notes[1]).toEqual({
      path: "ideas/a.md",
      content: "Edited",
      base: "A",
    });
  });
  it("rejects unknown paths and never-synced notes", () => {
    expect(() => discardNote(synced, "missing.md")).toThrow("does not exist");
    expect(() => discardNote(synced, "ideas/new.md")).toThrow("never synced");
  });
});
describe("empty folder deletion", () => {
  const empty: Workspace = {
    ...fixture,
    directories: ["a", "a/b", "docs", "docs-old"],
    notes: [
      ...fixture.notes,
      { path: "docs-old/a.md", content: "Old", base: null },
    ],
    images: [image],
    deletions: [{ path: "gone/a.md", base: "A" }],
  };
  const tree = (path: string) => ({
    path,
    mode: "100644",
    type: "blob",
    sha: "blob3",
  });
  it("finds a folder with nothing under it empty", () => {
    expect(isEmptyDirectory(empty, "docs")).toBe(true);
    expect(isEmptyDirectory(empty, "a/b")).toBe(true);
  });
  it("finds a folder with a note, subfolder, image or pending deletion non-empty", () => {
    expect(isEmptyDirectory(empty, "docs-old")).toBe(false);
    expect(isEmptyDirectory(empty, "a")).toBe(false);
    expect(isEmptyDirectory(empty, "images")).toBe(false);
    expect(
      isEmptyDirectory(
        { ...empty, images: [{ ...image, path: "docs/b.png", synced: true }] },
        "docs",
      ),
    ).toBe(false);
    expect(isEmptyDirectory(empty, "gone")).toBe(false);
  });
  it("counts non-Markdown and hidden repository files", () => {
    expect(
      isEmptyDirectory(
        { ...empty, entries: [...empty.entries, tree("docs/data.csv")] },
        "docs",
      ),
    ).toBe(false);
    expect(
      isEmptyDirectory(
        { ...empty, entries: [...empty.entries, tree("docs/.gitkeep")] },
        "docs",
      ),
    ).toBe(false);
  });
  it("ignores siblings that only share the name prefix", () => {
    expect(isEmptyDirectory(empty, "docs")).toBe(true);
    expect(
      isEmptyDirectory(
        { ...empty, entries: [...empty.entries, tree("docs-old/b.csv")] },
        "docs",
      ),
    ).toBe(true);
  });
  it("removes only the empty folder and keeps its parent", () => {
    const next = removeDirectory(empty, "a/b");
    expect(next.directories).toEqual(["a", "docs", "docs-old"]);
    expect(next.notes).toBe(empty.notes);
    expect(next.entries).toBe(empty.entries);
    expect(next.images).toBe(empty.images);
    expect(next.deletions).toBe(empty.deletions);
    expect(empty.directories).toHaveLength(4);
  });
  it("rejects unknown and non-empty folders", () => {
    expect(() => removeDirectory(empty, "missing")).toThrow(
      "That folder does not exist.",
    );
    expect(() => removeDirectory(empty, "a")).toThrow(
      "Only empty folders can be deleted.",
    );
    expect(() => removeDirectory(empty, "docs-old")).toThrow(
      "Only empty folders can be deleted.",
    );
  });
  it("lets a deleted folder be created again", () => {
    const created = addPath(fixture, "scratch", true);
    const removed = removeDirectory(created, "scratch");
    expect(removed.directories).toEqual([]);
    expect(addPath(removed, "scratch", true).directories).toEqual(["scratch"]);
  });
});
describe("moving a note", () => {
  const synced: Workspace = {
    ...fixture,
    entries: [
      ...fixture.entries,
      { path: "ideas", mode: "040000", type: "tree", sha: "tree2" },
      { path: "ideas/a.md", mode: "100644", type: "blob", sha: "blob3" },
    ],
    notes: [
      { path: "README.md", content: "# Hello\n", base: "# Hello\n" },
      { path: "ideas/a.md", content: "Edited", base: "A" },
      { path: "ideas/new.md", content: "Draft", base: null },
    ],
    directories: ["draft.md", "ideas"],
    images: [image],
  };
  it("stages a synced note as a deletion plus a new note", () => {
    const next = moveNote(synced, "README.md", "archive/readme");
    expect(next.notes).toEqual([
      { path: "archive/readme.md", content: "# Hello\n", base: null },
      { path: "ideas/a.md", content: "Edited", base: "A" },
      { path: "ideas/new.md", content: "Draft", base: null },
    ]);
    expect(pendingDeletions(next)).toEqual([
      { path: "README.md", base: "# Hello\n" },
    ]);
    expect(next.directories).toEqual(["archive", "draft.md", "ideas"]);
    expect(next.entries).toBe(synced.entries);
    expect(synced.notes).toHaveLength(3);
  });
  it("only changes the path of a never-synced note", () => {
    const next = moveNote(
      { ...synced, directories: ["ideas"] },
      "ideas/new.md",
      " draft ",
    );
    expect(next.notes.map((n) => n.path)).toEqual([
      "draft.md",
      "ideas/a.md",
      "README.md",
    ]);
    expect(next.notes.find((n) => n.path === "draft.md")).toEqual({
      path: "draft.md",
      content: "Draft",
      base: null,
    });
    expect(pendingDeletions(next)).toEqual([]);
    const legacy = moveNote(addPath(fixture, "new", false), "new.md", "b/c");
    expect("deletions" in legacy).toBe(false);
    expect(legacy.notes.map((n) => n.path)).toEqual(["b/c.md", "README.md"]);
    expect(legacy.directories).toEqual(["b"]);
  });
  it("keeps unsynced edits", () => {
    const next = moveNote(synced, "ideas/a.md", "ideas/b.markdown");
    expect(next.notes.find((n) => n.path === "ideas/b.markdown")).toEqual({
      path: "ideas/b.markdown",
      content: "Edited",
      base: null,
    });
    expect(pendingDeletions(next)).toEqual([{ path: "ideas/a.md", base: "A" }]);
    expect(next.directories).toEqual(synced.directories);
  });
  it.each([
    ["missing.md", "x", "That note does not exist."],
    ["README.md", "README", "The note is already at that path."],
    ["README.md", "README.md", "The note is already at that path."],
    ["README.md", "ideas/a.md", "That path already exists."],
    ["README.md", "ideas/new", "That path already exists."],
    ["README.md", "draft.md", "That path already exists."],
    ["README.md", "README.md/x", "A parent path is already a file."],
    ["README.md", "image.png/x", "A parent path is already a file."],
    ["README.md", "images/a.png/x", "A parent path is already a file."],
    ["README.md", "ideas/new.md/x", "A parent path is already a file."],
  ])("refuses moving %s to %s", (from, input, message) => {
    const before = structuredClone(synced);
    expect(() => moveNote(synced, from, input)).toThrow(message);
    expect(synced).toEqual(before);
  });
  it("refuses a folder or another file at the destination", () => {
    const before = structuredClone(synced);
    const tree = {
      ...synced,
      entries: [
        ...synced.entries,
        { path: "docs.md", mode: "040000", type: "tree", sha: "tree3" },
        { path: "notes.md", mode: "100644", type: "blob", sha: "blob5" },
      ],
    };
    expect(() => moveNote(tree, "README.md", "docs.md")).toThrow(
      "That path already exists.",
    );
    expect(() => moveNote(tree, "README.md", "notes.md")).toThrow(
      "That path already exists.",
    );
    const pasted = {
      ...synced,
      images: [{ ...image, path: "pasted.md" }],
    };
    expect(() => moveNote(pasted, "README.md", "pasted.md")).toThrow(
      "That path already exists.",
    );
    expect(synced).toEqual(before);
  });
  it.each([
    ["../x", "Use a relative path"],
    [".hidden/x", "Use a relative path"],
    ["a//b", "Use a relative path"],
    ["notes.txt", "Notes must end in .md or .markdown."],
    [`${"a".repeat(512)}.md`, "512 characters or fewer"],
  ])("refuses the invalid path %s", (input, message) => {
    const before = structuredClone(synced);
    expect(() => moveNote(synced, "README.md", input)).toThrow(message);
    expect(synced).toEqual(before);
  });
  const linked: Workspace = {
    ...synced,
    notes: synced.notes.map((note) =>
      note.path === "ideas/a.md"
        ? {
            ...note,
            content:
              "[b](b.md) [top](../README.md) ![p|80](images/p.png) [me](a.md#x) `[c](c.md)`\n",
          }
        : note,
    ),
  };
  it("rewrites the note's own links when its folder changes", () => {
    const next = moveNote(linked, "ideas/a.md", "archive/2024/moved");
    const moved = {
      path: "archive/2024/moved.md",
      content:
        "[b](../../ideas/b.md) [top](../../README.md) ![p|80](../../ideas/images/p.png) [me](moved.md#x) `[c](c.md)`\n",
      base: null,
    };
    expect(next.notes.find((n) => n.path === moved.path)).toEqual(moved);
    expect(changes(next)).toContainEqual(moved);
    expect(pendingDeletions(next)).toEqual([{ path: "ideas/a.md", base: "A" }]);
  });
  it("keeps the content of a note renamed in the same folder", () => {
    const content = linked.notes.find((n) => n.path === "ideas/a.md")!.content;
    const next = moveNote(linked, "ideas/a.md", "ideas/renamed");
    expect(next.notes.find((n) => n.path === "ideas/renamed.md")).toEqual({
      path: "ideas/renamed.md",
      content,
      base: null,
    });
  });
  it.each(["ideas/new.md", "README.md", "../x"])(
    "leaves a note with links unchanged when moving it to %s is refused",
    (input) => {
      const before = structuredClone(linked);
      expect(() => moveNote(linked, "ideas/a.md", input)).toThrow();
      expect(linked).toEqual(before);
    },
  );
  it("turns a move onto a pending deletion into an edit", () => {
    const deleted = deleteNote(synced, "ideas/a.md");
    const next = moveNote(deleted, "README.md", "ideas/a.md");
    expect(pendingDeletions(next)).toEqual([
      { path: "README.md", base: "# Hello\n" },
    ]);
    expect(next.notes.find((n) => n.path === "ideas/a.md")).toEqual({
      path: "ideas/a.md",
      content: "# Hello\n",
      base: "A",
    });
  });
  it("cancels a move by moving back to the original path", () => {
    const moved = moveNote(fixture, "README.md", "a.md");
    const back = moveNote(moved, "a.md", "README.md");
    expect(changes(back)).toEqual([]);
    expect(pendingDeletions(back)).toEqual([]);
    expect(back.notes).toEqual(fixture.notes);
    const edited = {
      ...moved,
      notes: [{ path: "a.md", content: "Edited", base: null }],
    };
    const editedBack = moveNote(edited, "a.md", "README");
    expect(changes(editedBack)).toEqual([
      { path: "README.md", content: "Edited", base: "# Hello\n" },
    ]);
    expect(pendingDeletions(editedBack)).toEqual([]);
  });
});
describe("applying a sync result", () => {
  const sent: Workspace = {
    ...fixture,
    notes: [
      { path: "README.md", content: "# Hello\n", base: "# Hello\n" },
      { path: "ideas/a.md", content: "Edited", base: "A" },
      { path: "ideas/new.md", content: "Draft", base: null },
    ],
    deletions: [{ path: "old.md", base: "Old" }],
    directories: ["ideas"],
    images: [image],
  };
  // What GitHubClient.sync returns for `sent`.
  const synced: Workspace = {
    ...sent,
    head: "newcommit",
    tree: "newtree",
    entries: fixture.entries,
    notes: sent.notes.map((note) => ({ ...note, base: note.content })),
    deletions: [],
    images: [{ ...image, synced: true }],
    updatedAt: "2026-01-02T00:00:00Z",
  };
  const note = (workspace: Workspace, path: string) =>
    workspace.notes.find((n) => n.path === path);
  it("matches the sync result when nothing changed during the sync", () => {
    expect(applySyncResult(sent, synced, sent)).toEqual(synced);
    const legacy = { ...fixture, notes: [{ ...fixture.notes[0], base: "A" }] };
    const result = applySyncResult(
      legacy,
      { ...legacy, notes: fixture.notes },
      legacy,
    );
    expect(result).toEqual({ ...legacy, notes: fixture.notes });
  });
  it("keeps an edit to a sent note pending against the sent content", () => {
    const current = {
      ...sent,
      notes: sent.notes.map((n) =>
        n.path === "ideas/a.md" ? { ...n, content: "Edited again" } : n,
      ),
    };
    const result = applySyncResult(sent, synced, current);
    expect(note(result, "ideas/a.md")).toEqual({
      path: "ideas/a.md",
      content: "Edited again",
      base: "Edited",
    });
    expect(changes(result).map((n) => n.path)).toEqual(["ideas/a.md"]);
    expect(result.head).toBe("newcommit");
    expect(result.tree).toBe("newtree");
  });
  it("keeps a note added during the sync as new", () => {
    const current = addPath(
      { ...sent, directories: ["ideas", "later"] },
      "later/b",
      false,
    );
    const result = applySyncResult(sent, synced, current);
    expect(note(result, "later/b.md")).toEqual({
      path: "later/b.md",
      content: "",
      base: null,
    });
    expect(changes(result).map((n) => n.path)).toEqual(["later/b.md"]);
    expect(result.directories).toEqual(["ideas", "later"]);
    expect(pendingDeletions(result)).toEqual([]);
  });
  it("records a deletion for a sent note deleted during the sync", () => {
    const wasNew = applySyncResult(
      sent,
      synced,
      deleteNote(sent, "ideas/new.md"),
    );
    expect(note(wasNew, "ideas/new.md")).toBeUndefined();
    expect(pendingDeletions(wasNew)).toEqual([
      { path: "ideas/new.md", base: "Draft" },
    ]);
    const existed = applySyncResult(
      sent,
      synced,
      deleteNote(sent, "ideas/a.md"),
    );
    expect(note(existed, "ideas/a.md")).toBeUndefined();
    expect(pendingDeletions(existed)).toEqual([
      { path: "ideas/a.md", base: "Edited" },
    ]);
    expect(changes(existed)).toEqual([]);
  });
  it("treats a pending deletion recreated during the sync as a new note", () => {
    const recreated = addPath(sent, "old", false);
    expect(pendingDeletions(recreated)).toEqual([]);
    const result = applySyncResult(sent, synced, recreated);
    expect(note(result, "old.md")).toEqual({
      path: "old.md",
      content: "",
      base: null,
    });
    expect(pendingDeletions(result)).toEqual([]);
    const restored = applySyncResult(sent, synced, restoreNote(sent, "old.md"));
    expect(note(restored, "old.md")).toEqual({
      path: "old.md",
      content: "Old",
      base: null,
    });
    expect(changes(restored).map((n) => n.path)).toEqual(["old.md"]);
  });
  it("leaves deletions made during the sync pending", () => {
    const result = applySyncResult(sent, synced, deleteNote(sent, "README.md"));
    expect(pendingDeletions(result)).toEqual([
      { path: "README.md", base: "# Hello\n" },
    ]);
  });
  it("keeps an image pasted during the sync unsynced", () => {
    const pasted = { ...image, path: "images/b.png" };
    const result = applySyncResult(sent, synced, {
      ...sent,
      images: [...sent.images!, pasted],
    });
    expect(result.images).toEqual([{ ...image, synced: true }, pasted]);
  });
});
describe("source mode", () => {
  it.each([
    "---\ntitle: Hello\n---\n",
    "<script>alert(1)</script>",
    "- [ ] Task",
    "1. [ ] Ordered task",
    "> - [x] Nested task",
    "| A | B |\n| - | - |\n| 1 | 2 |",
    "[ref]: https://example.com",
    "| A | B |\n| --- | --- |\n| 1 | 2 |",
  ])("uses source for unsupported constructs: %s", (value) =>
    expect(requiresSource(value)).toBe(true),
  );
  it.each([
    "---\ntitle: Hello\n...\n",
    '+++\ntitle = "Hello"\n+++\n',
    "\ufeff---\ntitle: Hello\n---\n",
    "---\r\ntitle: Hello\r\n---\r\n",
    "---\ntitle: Hello\n---",
    "---\n\nText\n\n---\n",
  ])("uses source for closed front matter: %j", (value) =>
    expect(requiresSource(value)).toBe(true),
  );
  it.each([
    "---",
    "---\n",
    "---\n\n",
    "---\n\nOrdinary text\n",
    "---\r\n\r\nOrdinary text\r\n",
    "\ufeff---\n\nText\n",
    "+++\n\nText\n",
  ])("allows a leading divider without a closing delimiter: %j", (value) =>
    expect(requiresSource(value)).toBe(false),
  );
  it.each([
    '![a](b.png "title")',
    "![a][ref]",
    "[![a](b.png)](https://x)",
    "![a\\]b](c.png)",
    "![a](<b c.png>)",
    "![a](ø.png)",
    "![a*b](c.png)",
    "\\![a](b.png)",
    "![a](b.png",
    "Fine ![a](b.png) but ![c][d]",
  ])("uses source for complex images: %s", (value) =>
    expect(requiresSource(value)).toBe(true),
  );
  it.each([
    "![](images/Pasted%20image%2020231119174824.png)",
    "Text ![alt](a.png) more",
    "# Hi\n\n![a](x/y.gif)",
    "![image](photo.png)",
    "![tracking](https://attacker.invalid/pixel)",
    "![|800](images/Pasted%20image%2020241024171843.png)",
    "![A diagram|300](images/a.png)",
  ])("allows simple images in Write: %s", (value) =>
    expect(requiresSource(value)).toBe(false),
  );
  it.each([
    "See <https://example.com> for details.",
    "<http://example.com>",
    "<HTTPS://EXAMPLE.COM>",
    "<https://example.com/path/to-page.html?q=1#frag>",
    "Two <https://a.example> and <https://b.example/x>",
    "[example](https://example.com) and <https://example.com>",
  ])("allows http autolinks in Write: %s", (value) =>
    expect(requiresSource(value)).toBe(false),
  );
  it.each([
    "<https://example.com> <b>x</b>",
    "<!-- note --> <https://example.com>",
    '<a href="https://x">x</a>',
    "<javascript:alert(1)>",
    "<ftp://host>",
    "<mailto:name@example.com>",
    "<name@example.com>",
    "<https://>",
    "<https://exa mple.com>",
    "<https://example.com/a_b>",
    "<https://example.com/?a=1&b=2>",
    "<https://example.com/~me>",
    "<https://example.com/ø>",
  ])("uses source for other angle brackets: %s", (value) =>
    expect(requiresSource(value)).toBe(true),
  );
  it("allows common rich Markdown", () =>
    expect(
      requiresSource(
        "# Hi\n\n**Bold** and [link](https://example.com)\n\n- Item",
      ),
    ).toBe(false));
});
