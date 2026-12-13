import { describe, expect, it } from "vitest";
import {
  applyUpdate,
  changes,
  pendingDeletions,
  updateConflicts,
  updatedNoteCount,
  type LocalImage,
  type Note,
  type RemoteSnapshot,
  type TreeEntry,
  type UpdateChoice,
  type Workspace,
} from "../src/model";
import { pendingImages } from "../src/images";

const blob = (path: string, sha = `sha-${path}`): TreeEntry => ({
  path,
  mode: "100644",
  type: "blob",
  sha,
});
const folder = (path: string): TreeEntry => ({
  path,
  mode: "040000",
  type: "tree",
  sha: `tree-${path}`,
});
const image = (path: string, synced = false): LocalImage => ({
  path,
  type: "image/png",
  bytes: Uint8Array.from([0x89, 0x50, 0x4e, 0x47]),
  synced,
});
function copy(notes: Note[], extra: Partial<Workspace> = {}): Workspace {
  return {
    id: "1",
    fullName: "writer/notes",
    branch: "main",
    head: "head1",
    tree: "tree1",
    entries: notes.filter((n) => n.base !== null).map((n) => blob(n.path)),
    notes,
    directories: [],
    updatedAt: "2026-01-01T00:00:00Z",
    ...extra,
  };
}
function remote(
  markdown: Record<string, string>,
  extra: Partial<RemoteSnapshot> = {},
): RemoteSnapshot {
  return {
    head: "head2",
    tree: "tree2",
    entries: Object.keys(markdown).map((path) => blob(path, `new-${path}`)),
    directories: [],
    markdown: new Map(Object.entries(markdown)),
    ...extra,
  };
}
const synced = (path: string, content: string, base = content): Note => ({
  path,
  content,
  base,
});
const choose = (path: string, choice: UpdateChoice) =>
  new Map([[path, choice]]);
const none = new Map<string, UpdateChoice>();

describe("updating from GitHub: synced notes", () => {
  it("keeps a note, including its local edit, when GitHub did not change it", () => {
    const local = copy([synced("a.md", "mine", "base"), synced("b.md", "b")]);
    const fetched = remote({ "a.md": "base", "b.md": "b" });
    expect(updateConflicts(local, fetched)).toEqual([]);
    expect(applyUpdate(local, fetched, none).notes).toEqual(local.notes);
  });
  it("takes GitHub's content when only GitHub changed the note", () => {
    const local = copy([synced("a.md", "base")]);
    const result = applyUpdate(local, remote({ "a.md": "theirs" }), none);
    expect(result.notes).toEqual([synced("a.md", "theirs")]);
  });
  it("marks a note clean when both sides made the same change", () => {
    const local = copy([synced("a.md", "same", "base")]);
    const result = applyUpdate(local, remote({ "a.md": "same" }), none);
    expect(result.notes).toEqual([synced("a.md", "same")]);
    expect(changes(result)).toEqual([]);
  });
  it("reports a conflict when both sides changed the note differently", () => {
    const local = copy([synced("a.md", "mine", "base")]);
    const fetched = remote({ "a.md": "theirs" });
    expect(updateConflicts(local, fetched)).toEqual([
      { kind: "edited", path: "a.md", local: "mine", remote: "theirs" },
    ]);
    expect(() => applyUpdate(local, fetched, none)).toThrow(
      "Choose a version for every conflicting file.",
    );
  });
  it("keeps my edit over GitHub's version as a modification", () => {
    const local = copy([synced("a.md", "mine", "base")]);
    const result = applyUpdate(
      local,
      remote({ "a.md": "theirs" }),
      choose("a.md", "mine"),
    );
    expect(result.notes).toEqual([synced("a.md", "mine", "theirs")]);
  });
  it("uses GitHub's version over my edit", () => {
    const local = copy([synced("a.md", "mine", "base")]);
    const result = applyUpdate(
      local,
      remote({ "a.md": "theirs" }),
      choose("a.md", "github"),
    );
    expect(result.notes).toEqual([synced("a.md", "theirs")]);
    expect(changes(result)).toEqual([]);
  });
  it("removes an unedited note that GitHub deleted", () => {
    const local = copy([synced("a.md", "base")]);
    const fetched = remote({});
    expect(updateConflicts(local, fetched)).toEqual([]);
    expect(applyUpdate(local, fetched, none).notes).toEqual([]);
  });
  it("reports a conflict when GitHub deleted a note I edited", () => {
    const local = copy([synced("a.md", "mine", "base")]);
    expect(updateConflicts(local, remote({}))).toEqual([
      { kind: "deletedOnGitHub", path: "a.md", local: "mine" },
    ]);
  });
  it("keeps my edited note as added when GitHub deleted it", () => {
    const local = copy([synced("a.md", "mine", "base")]);
    const result = applyUpdate(local, remote({}), choose("a.md", "mine"));
    expect(result.notes).toEqual([
      { path: "a.md", content: "mine", base: null },
    ]);
  });
  it("removes my edited note when I use GitHub's deletion", () => {
    const local = copy([synced("a.md", "mine", "base")]);
    const result = applyUpdate(local, remote({}), choose("a.md", "github"));
    expect(result.notes).toEqual([]);
  });
});

describe("updating from GitHub: pending deletions", () => {
  const local = copy([], {
    entries: [blob("gone.md")],
    deletions: [{ path: "gone.md", base: "base" }],
  });
  it("keeps the deletion when GitHub did not change the note", () => {
    const result = applyUpdate(local, remote({ "gone.md": "base" }), none);
    expect(pendingDeletions(result)).toEqual([
      { path: "gone.md", base: "base" },
    ]);
    expect(result.notes).toEqual([]);
  });
  it("drops the deletion when GitHub deleted the note too", () => {
    const result = applyUpdate(local, remote({}), none);
    expect(pendingDeletions(result)).toEqual([]);
    expect(result.notes).toEqual([]);
  });
  it("reports a conflict when GitHub edited a note I deleted", () => {
    expect(updateConflicts(local, remote({ "gone.md": "theirs" }))).toEqual([
      { kind: "deletedLocally", path: "gone.md", remote: "theirs" },
    ]);
  });
  it("keeps my deletion against GitHub's edited version", () => {
    const result = applyUpdate(
      local,
      remote({ "gone.md": "theirs" }),
      choose("gone.md", "mine"),
    );
    expect(pendingDeletions(result)).toEqual([
      { path: "gone.md", base: "theirs" },
    ]);
    expect(result.notes).toEqual([]);
  });
  it("restores GitHub's edited version over my deletion", () => {
    const result = applyUpdate(
      local,
      remote({ "gone.md": "theirs" }),
      choose("gone.md", "github"),
    );
    expect(pendingDeletions(result)).toEqual([]);
    expect(result.notes).toEqual([synced("gone.md", "theirs")]);
  });
});

describe("updating from GitHub: new notes", () => {
  const added = { path: "new.md", content: "mine", base: null };
  it("keeps a new note that GitHub does not have", () => {
    const result = applyUpdate(copy([added]), remote({}), none);
    expect(result.notes).toEqual([added]);
  });
  it("marks a new note synced when GitHub added the same content", () => {
    const result = applyUpdate(
      copy([added]),
      remote({ "new.md": "mine" }),
      none,
    );
    expect(result.notes).toEqual([synced("new.md", "mine")]);
  });
  it("reports a conflict when GitHub added different content", () => {
    expect(
      updateConflicts(copy([added]), remote({ "new.md": "theirs" })),
    ).toEqual([
      { kind: "edited", path: "new.md", local: "mine", remote: "theirs" },
    ]);
  });
  it("keeps my new note or uses GitHub's for an added-on-both-sides conflict", () => {
    const fetched = remote({ "new.md": "theirs" });
    expect(
      applyUpdate(copy([added]), fetched, choose("new.md", "mine")).notes,
    ).toEqual([synced("new.md", "mine", "theirs")]);
    expect(
      applyUpdate(copy([added]), fetched, choose("new.md", "github")).notes,
    ).toEqual([synced("new.md", "theirs")]);
  });
  it("adds a note that only GitHub has as a synced note", () => {
    const result = applyUpdate(
      copy([synced("a.md", "a")]),
      remote({ "a.md": "a", "ideas/b.md": "b" }, { directories: ["ideas"] }),
      none,
    );
    expect(result.notes).toEqual([
      synced("a.md", "a"),
      synced("ideas/b.md", "b"),
    ]);
  });
});

describe("updating from GitHub: images", () => {
  it("keeps a pending image when GitHub has no file at its path", () => {
    const local = copy([], { images: [image("images/a.png")] });
    const result = applyUpdate(local, remote({}), none);
    expect(pendingImages(result)).toEqual([image("images/a.png")]);
  });
  it("reports a conflict when GitHub added a file at a pending image's path", () => {
    const local = copy([], { images: [image("images/a.png")] });
    const fetched = remote({}, { entries: [blob("images/a.png")] });
    expect(updateConflicts(local, fetched)).toEqual([
      { kind: "image", path: "images/a.png", image: image("images/a.png") },
    ]);
    expect(
      pendingImages(
        applyUpdate(local, fetched, choose("images/a.png", "mine")),
      ),
    ).toEqual([image("images/a.png")]);
    expect(
      applyUpdate(local, fetched, choose("images/a.png", "github")).images,
    ).toEqual([]);
  });
  it("keeps a synced image only when its blob is unchanged on GitHub", () => {
    const local = copy([], {
      entries: [blob("same.png", "s1"), blob("changed.png", "c1")],
      images: [
        image("same.png", true),
        image("changed.png", true),
        image("removed.png", true),
        image("pasted.png", true),
      ],
    });
    const fetched = remote(
      {},
      {
        entries: [
          blob("same.png", "s1"),
          blob("changed.png", "c2"),
          blob("pasted.png", "p1"),
        ],
      },
    );
    expect(applyUpdate(local, fetched, none).images).toEqual([
      image("same.png", true),
    ]);
  });
});

describe("updating from GitHub: the updated copy", () => {
  it("takes the head, tree and entries from GitHub and keeps the rest", () => {
    const local = copy([synced("a.md", "a")], {
      fullName: "writer/renamed",
      branch: "notes/main",
      githubAddressReused: true,
    });
    const fetched = remote(
      { "a.md": "a" },
      { entries: [blob("a.md"), blob("photo.png")] },
    );
    const result = applyUpdate(local, fetched, none);
    expect(result).toMatchObject({
      id: "1",
      fullName: "writer/renamed",
      branch: "notes/main",
      githubAddressReused: true,
      head: "head2",
      tree: "tree2",
      entries: fetched.entries,
    });
    expect(result.updatedAt).not.toBe(local.updatedAt);
  });
  it("combines GitHub's folders, local-only folders and folders of kept files", () => {
    const local = copy(
      [
        synced("old/a.md", "a"),
        { path: "drafts/new.md", content: "new", base: null },
      ],
      {
        entries: [folder("old"), blob("old/a.md"), folder("removed")],
        directories: ["drafts", "empty", "old", "removed"],
        images: [image("pics/images/p.png")],
      },
    );
    const fetched = remote(
      { "old/a.md": "a", "fresh/b.md": "b" },
      { directories: ["fresh", "old"] },
    );
    expect(applyUpdate(local, fetched, none).directories).toEqual([
      "drafts",
      "empty",
      "fresh",
      "old",
      "pics",
      "pics/images",
    ]);
  });
  it("keeps the folder of a kept pending deletion", () => {
    const local = copy([], {
      entries: [folder("x"), blob("x/gone.md")],
      directories: ["x"],
      deletions: [{ path: "x/gone.md", base: "base" }],
    });
    const result = applyUpdate(local, remote({ "x/gone.md": "base" }), none);
    expect(result.directories).toEqual(["x"]);
  });
  it.each([
    [
      "under a file GitHub added",
      { path: "ideas/new.md", content: "new", base: null },
      { entries: [blob("ideas")] },
    ],
    [
      "at a folder GitHub added",
      { path: "ideas.md", content: "new", base: null },
      { entries: [folder("ideas.md"), blob("ideas.md/a.txt")] },
    ],
  ])("refuses an update that puts a kept note %s", (_, note, extra) => {
    const local = copy([note]);
    expect(() => updateConflicts(local, remote({}, extra))).toThrow(
      `${note.path} collides with a file or folder on GitHub`,
    );
    expect(() => applyUpdate(local, remote({}, extra), none)).toThrow(
      note.path,
    );
  });
  it("refuses keeping my edit when GitHub replaced the note with a folder", () => {
    const local = copy([synced("x.md", "mine", "base")]);
    const fetched = remote({}, { entries: [folder("x.md")] });
    expect(updateConflicts(local, fetched)).toHaveLength(1);
    expect(() => applyUpdate(local, fetched, choose("x.md", "mine"))).toThrow(
      "x.md collides",
    );
    expect(applyUpdate(local, fetched, choose("x.md", "github")).notes).toEqual(
      [],
    );
  });
  it("refuses an update that puts a pending image under a file GitHub added", () => {
    const local = copy([], { images: [image("images/a.png")] });
    expect(() =>
      applyUpdate(local, remote({}, { entries: [blob("images")] }), none),
    ).toThrow("images/a.png collides");
  });
  it("never mutates the input copy", () => {
    const local = copy(
      [
        synced("a.md", "mine", "base"),
        synced("b.md", "base"),
        { path: "c.md", content: "c", base: null },
      ],
      {
        deletions: [{ path: "d.md", base: "d" }],
        images: [image("images/p.png"), image("cached.png", true)],
        directories: ["images"],
      },
    );
    const snapshot = structuredClone(local);
    const fetched = remote({
      "a.md": "theirs",
      "b.md": "theirs",
      "d.md": "d2",
    });
    updateConflicts(local, fetched);
    applyUpdate(
      local,
      fetched,
      new Map([
        ["a.md", "mine"],
        ["d.md", "github"],
      ]),
    );
    expect(local).toEqual(snapshot);
  });
  it("counts notes whose content or existence changed", () => {
    const local = copy([
      synced("a.md", "mine", "base"),
      synced("b.md", "base"),
      synced("c.md", "c"),
    ]);
    const result = applyUpdate(
      local,
      remote({ "a.md": "base", "b.md": "theirs", "new.md": "n" }),
      none,
    );
    expect(updatedNoteCount(local, result)).toBe(3);
  });
});
