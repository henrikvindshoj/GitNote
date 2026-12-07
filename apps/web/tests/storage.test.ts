import "fake-indexeddb/auto";
import { beforeEach, expect, it, vi } from "vitest";
import { IDBFactory } from "fake-indexeddb";
import { loadWorkspaces, removeWorkspace, saveWorkspace } from "../src/storage";
import type { Workspace } from "../src/model";

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
});

it("persists note bodies and their baselines, updates a copy, and removes only that copy", async () => {
  const workspace: Workspace = {
    id: "a",
    fullName: "writer/a",
    branch: "main",
    head: "head",
    tree: "tree",
    entries: [],
    notes: [{ path: "a.md", content: "edited", base: "original" }],
    directories: ["empty"],
    updatedAt: "",
  };
  await saveWorkspace(workspace);
  await saveWorkspace({ ...workspace, id: "b", fullName: "writer/b" });
  expect(await loadWorkspaces()).toHaveLength(2);
  await saveWorkspace({
    ...workspace,
    notes: [{ ...workspace.notes[0], content: "edited twice" }],
  });
  expect((await loadWorkspaces())[0].notes[0]).toEqual({
    path: "a.md",
    content: "edited twice",
    base: "original",
  });
  const [olderCopy, secondCopy] = await loadWorkspaces();
  const markedCopy = { ...olderCopy, githubAddressReused: true };
  const unserializableCopy = { ...secondCopy, invalidField: () => {} };
  await expect(
    saveWorkspace(unserializableCopy, [markedCopy]),
  ).rejects.toThrow();
  expect((await loadWorkspaces())[0]).toEqual(olderCopy);
  const newerCopy = {
    ...secondCopy,
    fullName: olderCopy.fullName.toUpperCase(),
    githubAddressReused: true,
  };
  await saveWorkspace(newerCopy, [markedCopy]);
  expect(await loadWorkspaces()).toEqual([markedCopy, newerCopy]);
  await removeWorkspace("a");
  expect((await loadWorkspaces()).map((w) => w.id)).toEqual(["b"]);
});

it("persists legacy collision markers when loading copies", async () => {
  const first: Workspace = {
    id: "1",
    fullName: "writer/notes",
    branch: "main",
    head: "head",
    tree: "tree",
    entries: [],
    notes: [],
    directories: [],
    updatedAt: "",
  };
  const second = { ...first, id: "2", fullName: "Writer/Notes" };
  await saveWorkspace(first);
  await saveWorkspace(second);
  expect(await loadWorkspaces()).toEqual([
    { ...first, githubAddressReused: true },
    { ...second, githubAddressReused: true },
  ]);
  await saveWorkspace({ ...second, fullName: "writer/other" });
  expect((await loadWorkspaces())[0]).toEqual({
    ...first,
    githubAddressReused: true,
  });
});

it("marks the surviving legacy copy atomically with removal", async () => {
  const removed: Workspace = {
    id: "1",
    fullName: "writer/notes",
    branch: "main",
    head: "head",
    tree: "tree",
    entries: [],
    notes: [],
    directories: [],
    updatedAt: "",
  };
  const survivor = {
    ...removed,
    id: "2",
    fullName: "Writer/Notes",
    notes: [{ path: "README.md", content: "edited", base: "original" }],
  };
  await saveWorkspace(removed);
  await saveWorkspace(survivor);
  const write = vi
    .spyOn(IDBObjectStore.prototype, "put")
    .mockImplementationOnce(() => {
      throw new DOMException("Storage full", "QuotaExceededError");
    });
  try {
    await expect(removeWorkspace(removed.id)).rejects.toThrow("Storage full");
  } finally {
    write.mockRestore();
  }
  await removeWorkspace(removed.id);
  expect(await loadWorkspaces()).toEqual([
    { ...survivor, githubAddressReused: true },
  ]);
});
