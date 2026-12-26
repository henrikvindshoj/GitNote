import { test, expect } from "@playwright/test";

test("upgrades offline edits and browser settings once", async ({ page }) => {
  await page.goto("/manifest.webmanifest");
  await page.evaluate(async () => {
    const old = "git-note-".replace("-", "");
    localStorage.setItem(old + "appearance", "dark");
    localStorage.setItem(old + "repository-token:1", "fixture");
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open(old + "web", 1);
      request.onupgradeneeded = () =>
        request.result.createObjectStore("workspaces", { keyPath: "id" }).add({
          id: "1",
          fullName: "writer/notes",
          branch: "main",
          head: "fixture",
          tree: "fixture",
          entries: [],
          directories: [],
          notes: [
            { path: "draft.md", base: "original", content: "unsynced edit" },
          ],
          updatedAt: new Date().toISOString(),
        });
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        request.result.close();
        resolve();
      };
    });
  });
  await page.goto("/");
  await expect(page.getByRole("button", { name: /draft.md/ })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-appearance", "dark");
  expect(
    await page.evaluate(() =>
      localStorage.getItem("git-note-repository-token:1"),
    ),
  ).toBe("fixture");
  await page.reload();
  await page.getByRole("button", { name: /draft.md/ }).click();
  await expect(page.locator(".tiptap")).toContainText("unsynced edit");
  expect(
    await page.evaluate(async () =>
      (await indexedDB.databases()).map((db) => db.name),
    ),
  ).toEqual(["git-note-web"]);
});
