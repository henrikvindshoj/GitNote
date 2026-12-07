import "fake-indexeddb/auto";
import { expect, it } from "vitest";
import { loadWorkspaces, removeWorkspace, saveWorkspace } from "../src/storage";
import type { Workspace } from "../src/model";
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
  await saveWorkspace({ ...workspace, id: "b" });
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
    fullName: olderCopy.fullName,
    githubAddressReused: true,
  };
  await saveWorkspace(newerCopy, [markedCopy]);
  expect(await loadWorkspaces()).toEqual([markedCopy, newerCopy]);
  await removeWorkspace("a");
  expect((await loadWorkspaces()).map((w) => w.id)).toEqual(["b"]);
});
