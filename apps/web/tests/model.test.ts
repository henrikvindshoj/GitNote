import { describe, expect, it } from "vitest";
import {
  addPath,
  AmbiguousRepositoryAddressError,
  changes,
  deleteNote,
  pendingDeletions,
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
