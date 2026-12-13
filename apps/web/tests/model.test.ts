import { describe, expect, it } from "vitest";
import {
  addPath,
  AmbiguousRepositoryAddressError,
  applySyncResult,
  changes,
  deleteNote,
  isEmptyDirectory,
  pendingDeletions,
  removeDirectory,
  repositoryAddress,
  requiresSource,
  restoreNote,
  safePath,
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
  it("allows common rich Markdown", () =>
    expect(
      requiresSource(
        "# Hi\n\n**Bold** and [link](https://example.com)\n\n- Item",
      ),
    ).toBe(false));
});
