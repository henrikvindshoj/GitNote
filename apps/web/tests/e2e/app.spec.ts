import { readFile } from "node:fs/promises";
import { test, expect, type Locator, type Page } from "@playwright/test";

async function mockGitHub(
  page: Page,
  privateRepository = false,
  repository = "writer/notes",
  branch = "main",
) {
  const writes: { method: string; path: string; body: unknown }[] = [];
  let blobs = 0;
  await page.route("https://api.github.com/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    if (
      privateRepository &&
      (path.startsWith("/repos/") || path.startsWith("/repositories/")) &&
      request.headers().authorization !== "Bearer test-token-not-real"
    )
      return route.fulfill({ status: 404, json: { message: "Not Found" } });
    if (method !== "GET")
      writes.push({ method, path, body: request.postDataJSON() });
    let body: unknown;
    if (path === "/user") body = { id: 7, login: "writer" };
    else if (path === "/user/repos")
      body = [
        {
          id: 1,
          full_name: repository,
          default_branch: branch,
          private: true,
        },
        {
          id: 2,
          full_name: "writer/other",
          default_branch: "main",
          private: false,
        },
        {
          id: 3,
          full_name: "writer/public",
          default_branch: "main",
          private: false,
        },
      ];
    else if (path === `/repos/${repository}` || path === "/repositories/1")
      body = {
        id: 1,
        full_name: repository,
        default_branch: branch,
        private: privateRepository,
      };
    else if (path === "/repos/writer/other" || path === "/repositories/2")
      body = { id: 2, full_name: "writer/other", default_branch: "main" };
    else if (path.endsWith(`/git/ref/heads/${branch}`))
      body = { object: { sha: "head1" } };
    else if (path.endsWith("/git/commits/head1"))
      body = { tree: { sha: "tree1" } };
    else if (path.endsWith("/git/trees/tree1"))
      body = {
        truncated: false,
        tree: [
          { path: "README.md", type: "blob", mode: "100644", sha: "blob1" },
          { path: "ideas", type: "tree", mode: "040000", sha: "folder1" },
          {
            path: "ideas/advanced.md",
            type: "blob",
            mode: "100644",
            sha: "blob2",
          },
          { path: "image.png", type: "blob", mode: "100644", sha: "image1" },
        ],
      };
    else if (path.endsWith("/git/blobs/blob1"))
      body = {
        encoding: "base64",
        content: Buffer.from(
          "# A place for ideas\n\nStart writing here.\n",
        ).toString("base64"),
      };
    else if (path.endsWith("/git/blobs/blob2"))
      body = {
        encoding: "base64",
        content: Buffer.from(
          "---\ntitle: Metadata\n---\n\n# Advanced note\n",
        ).toString("base64"),
      };
    else if (path.endsWith("/git/blobs") && method === "POST")
      body = { sha: `imageblob${++blobs}` };
    else if (path.endsWith("/git/trees") && method === "POST")
      body = { sha: "newtree" };
    else if (path.endsWith("/git/commits") && method === "POST")
      body = { sha: "newcommit123" };
    else if (method === "PATCH") body = { object: { sha: "newcommit123" } };
    else
      return route.fulfill({
        status: 404,
        json: { message: `Unexpected path ${path}` },
      });
    await route.fulfill({ json: body });
  });
  return writes;
}
async function addRepository(page: Page, repository = "writer/notes") {
  await page.goto("/");
  await downloadRepository(page, repository);
}

async function downloadRepository(page: Page, repository = "writer/notes") {
  await page.getByRole("button", { name: "Add your first repository" }).click();
  await page.getByLabel("Repository address").fill(repository);
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Add repository", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: repository.split("/")[1], exact: true }),
  ).toBeVisible();
}

test("the desktop header controls fit beside a long repository name at 761 pixels", async ({
  page,
}) => {
  const repository = `writer/${"notes".repeat(12)}`;
  await page.setViewportSize({ width: 761, height: 900 });
  await mockGitHub(page, false, repository);
  await page.goto("/");
  await downloadRepository(page, repository);

  const hideSidebar = page.getByRole("button", { name: "Hide sidebar" });
  const showSidebar = page.getByRole("button", { name: "Show sidebar" });
  const sync = page.getByRole("button", { name: /^Sync changes/ });

  await expect(hideSidebar).toBeInViewport({ ratio: 1 });
  await expect(sync).toBeInViewport({ ratio: 1 });
  await hideSidebar.click();
  await expect(showSidebar).toBeInViewport({ ratio: 1 });
  await expect(sync).toBeInViewport({ ratio: 1 });
  await showSidebar.click();
  await expect(hideSidebar).toBeInViewport({ ratio: 1 });
  await expect(sync).toBeInViewport({ ratio: 1 });
});

test("the desktop sidebar is keyboard accessible and yields space to the open note", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await mockGitHub(page);
  await page.goto("/");
  const toggle = page.getByRole("button", { name: /^(Hide|Show) sidebar$/ });
  const sidebar = page.getByRole("complementary");
  const account = sidebar.getByRole("button", { name: /GitHub account/ });
  const addFirstRepository = page.getByRole("button", {
    name: "Add your first repository",
  });

  await expect(toggle).toHaveAccessibleName("Hide sidebar");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(account).toBeEnabled();
  await account.focus();
  await page.keyboard.press("Tab");
  await expect(toggle).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(toggle).toBeFocused();
  await expect(toggle).toHaveAccessibleName("Show sidebar");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(sidebar).toHaveCount(0);
  await page.keyboard.press("Tab");
  await expect(addFirstRepository).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(toggle).toBeFocused();
  await page.keyboard.press("Space");
  await expect(toggle).toBeFocused();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(account).toBeVisible();
  await expect(
    sidebar.getByRole("button", { name: "Add repository", exact: true }).last(),
  ).toBeVisible();

  await downloadRepository(page);
  await page.getByRole("button", { name: /README.md/ }).click();
  const documentScroll = page.locator(".document-scroll");
  const editor = page.getByRole("textbox", { name: "Note content" });
  const originalWidth = await documentScroll.evaluate((el) => el.clientWidth);
  expect(originalWidth).toBeGreaterThan(820);
  await expect(editor).toHaveJSProperty("offsetWidth", originalWidth);
  await expect(editor).toHaveCSS("padding-left", "60px");
  await toggle.click();
  const expandedWidth = await documentScroll.evaluate((el) => el.clientWidth);
  expect(expandedWidth).toBeGreaterThan(originalWidth);
  await expect(editor).toHaveJSProperty("offsetWidth", expandedWidth);
  await toggle.click();
  await expect(editor).toHaveJSProperty("offsetWidth", originalWidth);
  await expect(
    sidebar.getByRole("button", { name: /notes writer/ }),
  ).toHaveClass(/active/);
  await expect(page.getByText("No uncommitted changes")).toBeVisible();
  await page.getByRole("button", { name: "Source", exact: true }).click();
  const source = page.getByLabel("Markdown source");
  await expect(source).toBeEditable();
  await expect(source).toHaveJSProperty("offsetWidth", originalWidth);
  await expect(source).toHaveValue(
    "# A place for ideas\n\nStart writing here.\n",
  );

  await toggle.click();
  await page.setViewportSize({ width: 760, height: 844 });
  await expect(toggle).toHaveCount(0);
  await expect(
    sidebar.getByRole("navigation", { name: "Repositories" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Back to notes" }).click();
  await expect(page.getByLabel("Search this folder")).toBeVisible();

  await page.setViewportSize({ width: 1280, height: 844 });
  await expect(toggle).toHaveAccessibleName("Show sidebar");
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "notes", exact: true }),
  ).toBeVisible();
  await expect(toggle).toHaveAccessibleName("Show sidebar");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(sidebar).toHaveCount(0);
  await toggle.click();
  await page.reload();
  await expect(toggle).toHaveAccessibleName("Hide sidebar");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(sidebar).toBeVisible();
});

test("Write wraps long text and fenced code in narrow panes", async ({
  page,
}) => {
  await mockGitHub(page);
  await addRepository(page);
  await page.getByRole("button", { name: /README.md/ }).click();
  await page.getByRole("button", { name: "Source", exact: true }).click();
  const source = page.getByLabel("Markdown source");
  const text = "longtext".repeat(80);
  const code = "longcode".repeat(80);
  const markdown = `${text}\n\n\`\`\`\n${code}\n\`\`\`\n`;
  await source.fill(markdown);
  await page.getByRole("button", { name: "Write", exact: true }).click();
  const editor = page.getByRole("textbox", { name: "Note content" });

  for (const [width, padding] of [
    [761, "30px"],
    [320, "24px"],
  ] as const) {
    await page.setViewportSize({ width, height: 900 });
    await expect(editor).toBeEditable();
    await expect(editor).toHaveCSS("padding-left", padding);
    await expect(editor.locator("p").first()).toHaveText(text);
    await expect(editor.locator("pre")).toHaveText(code);
    for (const area of [
      editor,
      page.locator(".document-scroll"),
      page.locator("html"),
    ]) {
      expect(await area.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(
        0,
      );
    }
    await expect(
      page.getByText("Uncommitted changes", { exact: true }),
    ).toBeVisible();
  }

  await page.getByRole("button", { name: "Source", exact: true }).click();
  await expect(source).toHaveValue(markdown);
});

test("restores the empty view sidebar after restarting the browser with the same profile", async ({
  browser,
  baseURL,
}, testInfo) => {
  for (const expanded of [true, false, true]) {
    const profile = await browser
      .browserType()
      .launchPersistentContext(testInfo.outputPath("sidebar-profile"), {
        baseURL,
      });
    try {
      const [page] = profile.pages();
      await page.goto("/");
      const toggle = page.getByRole("button", {
        name: expanded ? "Hide sidebar" : "Show sidebar",
      });
      await expect(toggle).toHaveAttribute("aria-expanded", String(expanded));
      await expect(page.locator("aside.sidebar")).toHaveCount(1);
      if (expanded) {
        await expect(page.locator("aside.sidebar")).toBeVisible();
      } else {
        await expect(page.locator("aside.sidebar")).toBeHidden();
      }
      await toggle.click();
    } finally {
      await profile.close();
    }
  }
});

test("the sidebar still toggles when local storage is unavailable", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      get() {
        throw new DOMException("Storage unavailable", "SecurityError");
      },
    });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Hide sidebar" }).click();
  await expect(page.locator("aside.sidebar")).toBeHidden();
  await page.getByRole("button", { name: "Show sidebar" }).click();
  await expect(page.locator("aside.sidebar")).toBeVisible();
});

test("downloads, edits rich text, reviews changes, and keeps exact source across reloads", async ({
  page,
}, testInfo) => {
  await mockGitHub(page);
  await addRepository(page);
  await page.getByRole("button", { name: /README.md/ }).click();
  const editor = page.getByRole("textbox", { name: "Note content" });
  await expect(editor).toContainText("A place for ideas");
  await page.screenshot({
    path: testInfo.outputPath("desktop.png"),
    fullPage: true,
  });
  await expect(page.getByText("No uncommitted changes")).toBeVisible();
  await editor.click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type(" An idea for tomorrow.");
  await page.getByRole("button", { name: "Hide sidebar" }).click();
  await page.getByRole("button", { name: "Show sidebar" }).click();
  await expect(editor).toContainText("An idea for tomorrow.");
  await expect(page.getByText("Saved on this device")).toBeVisible();
  await page.getByRole("button", { name: /^Changes/ }).click();
  await expect(page.getByText("1 changed file waiting")).toBeVisible();
  await page.locator("summary").click();
  await expect(page.locator(".diff")).toContainText("An idea for tomorrow.");
  await page.reload();
  await page.getByRole("button", { name: /README.md/ }).click();
  await expect(
    page.getByRole("textbox", { name: "Note content" }),
  ).toContainText("An idea for tomorrow.");
  await page.getByRole("button", { name: "Source", exact: true }).click();
  const source = "# Exact Markdown\r\n\r\n**Keep this**\n";
  await page.getByLabel("Markdown source").fill(source);
  await page.getByRole("button", { name: "Hide sidebar" }).click();
  await page.getByRole("button", { name: "Show sidebar" }).click();
  await expect(page.getByLabel("Markdown source")).toHaveValue(
    source.replace(/\r\n/g, "\n"),
  );
  await expect(page.getByText("Saved on this device")).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: /README.md/ }).click();
  await page.getByRole("button", { name: "Source", exact: true }).click();
  await expect(page.getByLabel("Markdown source")).toHaveValue(
    source.replace(/\r\n/g, "\n"),
  );
  await page.getByRole("button", { name: /^Changes/ }).click();
  await expect(page.getByText("1 changed file waiting")).toBeVisible();
});

test("creates nested notes and folders, searches, and preserves advanced Markdown", async ({
  page,
}) => {
  await mockGitHub(page);
  await addRepository(page);
  await page.getByRole("button", { name: "New folder", exact: true }).click();
  await page.getByLabel("Folder path").fill("journal/2026");
  await page.getByRole("button", { name: "Create folder" }).click();
  await page.getByRole("button", { name: /journal/ }).click();
  await page.getByRole("button", { name: /2026/ }).click();
  await page
    .getByRole("button", { name: "New note", exact: true })
    .first()
    .click();
  await page.getByLabel("Note path").fill("September");
  await page.getByRole("button", { name: "Create note", exact: true }).click();
  await expect(page.locator(".editor-heading")).toContainText(
    "journal/2026/September.md",
  );
  await page.getByLabel("Search this folder").fill("absent");
  await expect(page.getByText("No matching notes")).toBeVisible();
  await page.getByLabel("Search this folder").fill("");
  await page.getByRole("button", { name: "Parent folder" }).click();
  await page.getByRole("button", { name: "Parent folder" }).click();
  await page
    .getByRole("button", { name: /ideas/ })
    .filter({ has: page.locator("svg") })
    .first()
    .click();
  await page.getByRole("button", { name: /advanced.md/ }).click();
  await page.getByLabel("Appearance").selectOption("dark");
  await expect(page.getByLabel("Markdown source")).toHaveValue(
    "---\ntitle: Metadata\n---\n\n# Advanced note\n",
  );
  await expect(
    page.getByRole("button", { name: "Write", exact: true }),
  ).toBeDisabled();
});

test("deletes, restores and syncs note deletions", async ({ page }) => {
  const writes = await mockGitHub(page);
  await addRepository(page);
  const readme = page.getByRole("button", { name: /README.md/ });
  const deleteButton = page.getByRole("button", {
    name: "Delete note",
    exact: true,
  });
  const dialog = page.getByRole("dialog", { name: "Delete note?" });
  const changesTab = page.getByRole("button", { name: /^Changes/ });
  const notesTab = page.getByRole("button", { name: /^Notes \d/ });
  const syncCount = page.locator(".sync-button .button-count");
  const badge = page.locator(".workspace .badge");
  await expect(notesTab).toHaveText("Notes 2");
  await expect(page.getByText("1 notes in this folder")).toBeVisible();

  await readme.click();
  await page.getByRole("button", { name: "Source", exact: true }).click();
  await page.getByLabel("Markdown source").fill("# Edited\n");
  await expect(page.getByText("Saved on this device")).toBeVisible();
  await expect(changesTab).toHaveText("Changes 1");
  await deleteButton.click();
  await expect(dialog).toContainText("README.md");
  await expect(dialog.locator("strong")).toHaveText("README.md");
  await expect(dialog).toContainText(
    "removes it from the repository on GitHub on the next sync",
  );
  await expect(dialog).toContainText("restore it from Changes");
  await expect(dialog).toContainText("uncommitted edits will be discarded");
  await dialog.getByRole("button", { name: "Keep note" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".editor-heading")).toContainText("README.md");
  await expect(page.getByLabel("Markdown source")).toHaveValue("# Edited\n");

  await deleteButton.click();
  await dialog.getByRole("button", { name: "Delete note" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".editor-heading")).toHaveCount(0);
  await expect(readme).toHaveCount(0);
  await expect(page.getByText("0 notes in this folder")).toBeVisible();
  await expect(notesTab).toHaveText("Notes 1");
  await expect(changesTab).toHaveText("Changes 1");
  await expect(syncCount).toHaveText("1");
  await expect(badge).toHaveText("1");
  await page.getByLabel("Search this folder").fill("READ");
  await expect(page.getByText("No matching notes")).toBeVisible();
  await page.getByLabel("Search this folder").fill("");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export local notes" }).click();
  const exported = JSON.parse(
    await readFile(await (await download).path(), "utf8"),
  );
  expect(exported.notes.map((n: { path: string }) => n.path)).toEqual([
    "ideas/advanced.md",
  ]);

  await page.reload();
  await expect(changesTab).toHaveText("Changes 1");
  await expect(readme).toHaveCount(0);
  await changesTab.click();
  await expect(page.getByText("1 changed file waiting")).toBeVisible();
  const change = page.locator("details", { hasText: "README.md" });
  await expect(change.locator(".change-kind.deleted")).toHaveText("D");
  await expect(change.locator("summary")).toContainText("Deleted");
  await change.locator("summary").click();
  await expect(change.locator(".diff > div").first()).toContainText(
    "A place for ideas",
  );
  await expect(change.locator(".diff > div").last()).toContainText("(Deleted)");
  await expect(change.locator(".diff > div").last()).toHaveCSS(
    "background-color",
    "rgba(0, 0, 0, 0)",
  );
  await change.getByRole("button", { name: "Restore README.md" }).click();
  await expect(page.getByText("Everything is up to date.")).toBeVisible();
  await expect(badge).toHaveCount(0);
  await page.getByRole("button", { name: /^Notes \d/ }).click();
  await readme.click();
  await expect(
    page.getByRole("textbox", { name: "Note content" }),
  ).toContainText("A place for ideas");

  await deleteButton.click();
  await expect(dialog).not.toContainText("discarded");
  await dialog.getByRole("button", { name: "Delete note" }).click();
  await page
    .getByRole("button", { name: "New note", exact: true })
    .first()
    .click();
  await page.getByLabel("Note path").fill("README");
  await page.getByRole("button", { name: "Create note", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.locator(".editor-heading")).toContainText("README.md");
  await changesTab.click();
  await expect(page.locator("details")).toHaveCount(1);
  await expect(page.locator(".change-kind")).toHaveText("M");
  await page.getByRole("button", { name: /^Notes \d/ }).click();
  await deleteButton.click();
  await dialog.getByRole("button", { name: "Delete note" }).click();

  await page.getByRole("button", { name: /GitHub account/ }).click();
  await page.getByLabel("Personal access token").fill("test-token-not-real");
  await page
    .getByRole("button", { name: "Connect account", exact: true })
    .click();
  await expect(page.getByText("Connected as writer.")).toBeVisible();
  await page.getByRole("button", { name: /^Sync changes/ }).click();
  await page.getByRole("button", { name: "Commit and sync" }).click();
  await expect(
    page.getByText("Synced 1 note to GitHub. Commit newcommi"),
  ).toBeVisible();
  expect(writes).toHaveLength(3);
  expect(writes[0].body).toEqual({
    base_tree: "tree1",
    tree: [{ path: "README.md", mode: "100644", type: "blob", sha: null }],
  });
  expect(writes[2].body).toEqual({ sha: "newcommit123", force: false });
  await changesTab.click();
  await expect(page.getByText("Everything is up to date.")).toBeVisible();

  await page.getByRole("button", { name: /^Notes \d/ }).click();
  await page
    .getByRole("button", { name: "New note", exact: true })
    .first()
    .click();
  await page.getByLabel("Note path").fill("README");
  await page.getByRole("button", { name: "Create note", exact: true }).click();
  await deleteButton.click();
  await expect(dialog).toContainText("never synced");
  await expect(dialog).toContainText("cannot be restored");
  await dialog.getByRole("button", { name: "Delete note" }).click();
  await expect(readme).toHaveCount(0);
  await expect(changesTab).toHaveText("Changes 0");

  await page
    .getByRole("button", { name: /ideas/ })
    .filter({ has: page.locator("svg") })
    .first()
    .click();
  await page.getByRole("button", { name: /advanced.md/ }).click();
  await deleteButton.click();
  await dialog.getByRole("button", { name: "Delete note" }).click();
  await expect(page.getByText("0 notes in this folder")).toBeVisible();
  await page.getByRole("button", { name: "Parent folder" }).click();
  await expect(
    page.getByRole("button", { name: /ideas/ }).filter({
      has: page.locator("svg"),
    }),
  ).toHaveCount(1);
  await expect(changesTab).toHaveText("Changes 1");
});

test("keeps a pending deletion when sync is refused", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockGitHub(page);
  await addRepository(page);
  await page.getByRole("button", { name: /GitHub account/ }).click();
  await page.getByLabel("Personal access token").fill("test-token-not-real");
  await page
    .getByRole("button", { name: "Connect account", exact: true })
    .click();
  await page.getByRole("button", { name: /README.md/ }).click();
  await page.getByRole("button", { name: "Delete note", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Delete note?" })
    .getByRole("button", { name: "Delete note" })
    .click();
  await expect(page.getByLabel("Search this folder")).toBeVisible();
  await page
    .getByRole("button", { name: /ideas/ })
    .filter({ has: page.locator("svg") })
    .first()
    .click();
  await page.getByRole("button", { name: /advanced.md/ }).click();
  await page.getByLabel("Markdown source").fill("# Keep my edits");
  await expect(page.getByText("Saved on this device")).toBeVisible();
  await page.route("**/git/ref/heads/main", (route) =>
    route.fulfill({ json: { object: { sha: "someone-elses-commit" } } }),
  );
  await page.getByRole("button", { name: /^Sync changes/ }).click();
  await page.getByRole("button", { name: "Commit and sync" }).click();
  await expect(page.getByRole("alert")).toContainText(
    "remote branch has changed",
  );
  await page.getByRole("button", { name: "Close dialog" }).click();
  await page.reload();
  await page.getByRole("button", { name: /^Changes/ }).click();
  await expect(page.getByText("2 changed files waiting")).toBeVisible();
  await expect(page.locator(".change-kind.deleted")).toHaveText("D");
  await expect(
    page.locator("details", { hasText: "ideas/advanced.md" }),
  ).toContainText("Modified");
});

const png = [
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49,
  0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06,
  0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x44,
  0x41, 0x54, 0x78, 0x9c, 0x63, 0xf8, 0xcf, 0xc0, 0xf0, 0x1f, 0x00, 0x05, 0x00,
  0x01, 0xff, 0x89, 0x99, 0x3d, 0x1d, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e,
  0x44, 0xae, 0x42, 0x60, 0x82,
];

async function pasteFile(
  target: Locator,
  bytes: number[],
  name = "image.png",
  type = "image/png",
  text?: string,
) {
  // Resolves to whether the app took over the paste.
  return target.evaluate(
    (element, { bytes, name, type, text }) => {
      const clipboardData = new DataTransfer();
      if (text !== undefined) clipboardData.setData("text/plain", text);
      clipboardData.items.add(
        new File([new Uint8Array(bytes)], name, { type }),
      );
      return !element.dispatchEvent(
        new ClipboardEvent("paste", {
          clipboardData,
          bubbles: true,
          cancelable: true,
        }),
      );
    },
    { bytes, name, type, text },
  );
}

test("pastes images in Source and Write, keeps them offline, and syncs them as blobs", async ({
  page,
}) => {
  const writes = await mockGitHub(page);
  await page.clock.setFixedTime(new Date(2023, 10, 19, 17, 48, 24));
  const reference = "![](images/Pasted%20image%2020231119174824.png)";
  await addRepository(page);
  await page.getByRole("button", { name: /README.md/ }).click();
  await page.getByRole("button", { name: "Source", exact: true }).click();
  const source = page.getByLabel("Markdown source");
  const original = "# A place for ideas\n\nStart writing here.\n";
  const caret = original.indexOf("Start");
  await source.evaluate((element: HTMLTextAreaElement, caret) => {
    element.focus();
    element.setSelectionRange(caret, caret);
  }, caret);
  await pasteFile(source, png);
  const withImage =
    original.slice(0, caret) + reference + original.slice(caret);
  await expect(source).toHaveValue(withImage);
  await expect(source).toHaveJSProperty(
    "selectionStart",
    caret + reference.length,
  );
  await expect(
    page.locator(".folder-row").filter({ hasText: /^images/ }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Write", exact: true }).click();
  // ProseMirror adds a src-less separator img next to inline images.
  const image = page.locator(".tiptap img:not(.ProseMirror-separator)");
  await expect(image).toHaveCount(1);
  await expect(image).toHaveAttribute("src", /^blob:/);
  await expect(image).toHaveJSProperty("naturalWidth", 1);

  await page
    .getByRole("button", { name: /ideas/ })
    .filter({ has: page.locator("svg") })
    .first()
    .click();
  await page
    .getByRole("button", { name: "New note", exact: true })
    .first()
    .click();
  await page.getByLabel("Note path").fill("today");
  await page.getByRole("button", { name: "Create note", exact: true }).click();
  const editor = page.getByRole("textbox", { name: "Note content" });
  await editor.click();
  await pasteFile(editor, png);
  await expect(image).toHaveCount(1);
  await expect(image).toHaveAttribute("src", /^blob:/);
  await page.getByRole("button", { name: "Source", exact: true }).click();
  await expect(source).toHaveValue(reference);
  await page.getByRole("button", { name: "Write", exact: true }).click();
  await expect(image).toHaveAttribute("src", /^blob:/);
  await expect(page.getByText("Saved on this device")).toBeVisible();

  await page.reload();
  await page.getByRole("button", { name: /README.md/ }).click();
  await expect(image).toHaveAttribute("src", /^blob:/);
  await page.getByRole("button", { name: "Source", exact: true }).click();
  await expect(source).toHaveValue(withImage);
  await page
    .getByRole("button", { name: /ideas/ })
    .filter({ has: page.locator("svg") })
    .first()
    .click();
  await page.getByRole("button", { name: /today.md/ }).click();
  await expect(image).toHaveAttribute("src", /^blob:/);
  await expect(image).toHaveJSProperty("naturalWidth", 1);

  await page.getByRole("button", { name: /^Changes/ }).click();
  await expect(page.getByRole("button", { name: /^Changes/ })).toContainText(
    "4",
  );
  await expect(page.getByText("4 changed files waiting")).toBeVisible();
  for (const [path, kind] of [
    ["README.md", "Modified"],
    ["ideas/today.md", "Added"],
    ["images/Pasted image 20231119174824.png", "Added"],
    ["ideas/images/Pasted image 20231119174824.png", "Added"],
  ])
    await expect(
      page
        .locator("summary")
        .filter({ has: page.getByText(path, { exact: true }) }),
    ).toContainText(kind);
  const imageChange = page.locator("details").filter({
    has: page.getByText("ideas/images/Pasted image 20231119174824.png", {
      exact: true,
    }),
  });
  await imageChange.locator("summary").click();
  await expect(imageChange).toContainText("PNG image · 1 KB");
  await expect(page.locator(".changes-note")).toContainText(
    "Sync commits all changed notes and images.",
  );

  await page.getByRole("button", { name: /GitHub account/ }).click();
  await page.getByLabel("Personal access token").fill("test-token-not-real");
  await page
    .getByRole("button", { name: "Connect account", exact: true })
    .click();
  await expect(page.getByText("Connected as writer.")).toBeVisible();
  await page.getByRole("button", { name: /^Sync changes/ }).click();
  await expect(page.getByRole("dialog")).toContainText(
    "Create one commit with all 4 changed files",
  );
  await page.getByRole("button", { name: "Commit and sync" }).click();
  await expect(
    page.getByText("Synced 2 notes and 2 images to GitHub."),
  ).toBeVisible();
  expect(writes.map(({ method, path }) => [method, path])).toEqual([
    ["POST", "/repositories/1/git/blobs"],
    ["POST", "/repositories/1/git/blobs"],
    ["POST", "/repositories/1/git/trees"],
    ["POST", "/repositories/1/git/commits"],
    ["PATCH", "/repositories/1/git/refs/heads/main"],
  ]);
  for (const blob of writes.slice(0, 2))
    expect(blob.body).toEqual({
      content: Buffer.from(png).toString("base64"),
      encoding: "base64",
    });
  const tree = (writes[2].body as { tree: Record<string, string>[] }).tree;
  expect(tree.filter((entry) => "sha" in entry)).toEqual([
    {
      path: "images/Pasted image 20231119174824.png",
      mode: "100644",
      type: "blob",
      sha: "imageblob1",
    },
    {
      path: "ideas/images/Pasted image 20231119174824.png",
      mode: "100644",
      type: "blob",
      sha: "imageblob2",
    },
  ]);
  expect(tree.map((entry) => entry.path)).toContain("README.md");
  expect(tree.map((entry) => entry.path)).toContain("ideas/today.md");
  await expect(page.getByRole("button", { name: /^Changes/ })).toContainText(
    "0",
  );
  await expect(page.getByText("Everything is up to date.")).toBeVisible();
  await page.getByRole("button", { name: /^Notes/ }).click();
  await page.getByRole("button", { name: /today.md/ }).click();
  await expect(image).toHaveAttribute("src", /^blob:/);
});

test("refuses to paste files that are not supported images", async ({
  page,
}) => {
  await mockGitHub(page);
  await addRepository(page);
  await page.getByRole("button", { name: /README.md/ }).click();
  await page.getByRole("button", { name: "Source", exact: true }).click();
  const source = page.getByLabel("Markdown source");
  const original = await source.inputValue();
  await source.focus();
  await pasteFile(
    source,
    Array.from('<svg xmlns="http://www.w3.org/2000/svg"/>', (c) =>
      c.charCodeAt(0),
    ),
    "image.png",
    "image/png",
  );
  await expect(page.getByRole("alert")).toContainText(
    "Only PNG, JPEG, GIF and WebP images can be pasted.",
  );
  await expect(source).toHaveValue(original);
  await expect(
    page.locator(".folder-row").filter({ hasText: /^images/ }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: /^Changes/ }).click();
  await expect(page.getByText("Everything is up to date.")).toBeVisible();
});

test("pastes copied text normally when the clipboard also carries an image", async ({
  page,
}) => {
  await mockGitHub(page);
  await addRepository(page);
  await page.getByRole("button", { name: /README.md/ }).click();
  const editor = page.getByRole("textbox", { name: "Note content" });
  await editor.click();
  await page.keyboard.press("ControlOrMeta+End");
  await pasteFile(editor, png, "image.png", "image/png", " Cells A1 B1");
  await expect(editor).toContainText("Start writing here. Cells A1 B1");
  await expect(
    page.locator(".tiptap img:not(.ProseMirror-separator)"),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Source", exact: true }).click();
  const source = page.getByLabel("Markdown source");
  const before = await source.inputValue();
  await source.focus();
  // A synthetic paste has no default action, so only check that Source leaves it to the browser.
  expect(
    await pasteFile(source, png, "image.png", "image/png", "Copied cells"),
  ).toBe(false);
  await page.getByRole("button", { name: "Write", exact: true }).focus();
  await expect(source).toHaveValue(before);
  expect(before).not.toContain("![");
  await expect(
    page.locator(".folder-row").filter({ hasText: /^images/ }),
  ).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.getByRole("button", { name: /^Changes/ }).click();
  await expect(page.getByText("1 changed file waiting")).toBeVisible();
  await expect(page.locator(".changes-note")).toContainText(
    "Sync commits all changed notes. It does not",
  );
});

test("shows a placeholder for an image that is not stored and keeps its reference", async ({
  page,
}) => {
  const content = "Intro\n\n![Diagram](images/missing.png)\n";
  await page.goto("/");
  await page.evaluate(async (content) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("gitnote-web", 1);
      request.onupgradeneeded = () =>
        request.result.createObjectStore("workspaces", { keyPath: "id" });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("workspaces", "readwrite");
      tx.objectStore("workspaces").put({
        id: "image-fixture",
        fullName: "writer/images",
        branch: "main",
        head: "fixture",
        tree: "fixture",
        entries: [],
        notes: [{ path: "diagram.md", content, base: content }],
        directories: [],
        updatedAt: new Date().toISOString(),
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, content);
  await page.reload();
  await page.getByRole("button", { name: /diagram.md/ }).click();
  await expect(
    page.getByRole("button", { name: "Write", exact: true }),
  ).toBeEnabled();
  await expect(
    page.getByRole("button", { name: "Write", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".source-notice")).toHaveCount(0);
  const placeholder = page.locator(".tiptap .image-placeholder");
  await expect(placeholder).toHaveText("Diagram");
  await expect(page.getByRole("img", { name: "Diagram" })).toBeVisible();
  await expect(
    page.locator(".editor-pane img:not(.ProseMirror-separator)"),
  ).toHaveCount(0);
  await page.getByRole("textbox", { name: "Note content" }).click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Done");
  await expect(page.getByText("Uncommitted changes")).toBeVisible();
  await page.getByRole("button", { name: "Source", exact: true }).click();
  const source = await page.getByLabel("Markdown source").inputValue();
  expect(source.split("\n")).toContain("![Diagram](images/missing.png)");
  expect(source).toContain("Done");
});

test("shows images at an Obsidian-style width and keeps the width in the Markdown", async ({
  page,
}) => {
  const references = [
    "![|200](images/photo.png)",
    "![Small|50](images/photo.png)",
    "![Huge|5000](images/photo.png)",
    "![Missing|300](images/missing.png)",
  ];
  const content = `Intro\n\n${references.join("\n\n")}\n`;
  await page.goto("/");
  await page.evaluate(
    async ({ content, png }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("gitnote-web", 1);
        request.onupgradeneeded = () =>
          request.result.createObjectStore("workspaces", { keyPath: "id" });
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction("workspaces", "readwrite");
        tx.objectStore("workspaces").put({
          id: "image-width-fixture",
          fullName: "writer/images",
          branch: "main",
          head: "fixture",
          tree: "fixture",
          entries: [],
          notes: [{ path: "photos.md", content, base: content }],
          directories: ["images"],
          images: [
            {
              path: "images/photo.png",
              type: "image/png",
              bytes: new Uint8Array(png),
              synced: true,
            },
          ],
          updatedAt: new Date().toISOString(),
        });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    },
    { content, png },
  );
  await page.reload();
  await page.getByRole("button", { name: /photos.md/ }).click();
  await expect(
    page.getByRole("button", { name: "Write", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".source-notice")).toHaveCount(0);
  // ProseMirror adds a src-less separator img next to inline images.
  const images = page.locator(".tiptap img:not(.ProseMirror-separator)");
  await expect(images).toHaveCount(3);
  await expect(images.nth(0)).toHaveAttribute("alt", "");
  await expect(images.nth(0)).toHaveJSProperty("naturalWidth", 1);
  const width = async (locator: Locator) =>
    (await locator.boundingBox())?.width;
  await expect.poll(() => width(images.nth(0))).toBe(200);
  const small = page.getByRole("img", { name: "Small", exact: true });
  await expect(small).toHaveAttribute("alt", "Small");
  await expect.poll(() => width(small)).toBe(50);
  const huge = page.getByRole("img", { name: "Huge", exact: true });
  await expect(huge).toHaveAttribute("width", "5000");
  const column = await page.locator(".tiptap").evaluate((element) => {
    const style = getComputedStyle(element);
    return (
      element.clientWidth -
      parseFloat(style.paddingLeft) -
      parseFloat(style.paddingRight)
    );
  });
  expect(column).toBeLessThan(5000);
  expect(await width(huge)).toBeLessThanOrEqual(column);
  const placeholder = page.locator(".tiptap .image-placeholder");
  await expect(placeholder).toHaveText("Missing");
  await expect(page.getByRole("img", { name: "Missing" })).toBeVisible();
  await expect(page.getByText("No uncommitted changes")).toBeVisible();

  await page.locator(".tiptap p", { hasText: "Intro" }).click();
  await page.keyboard.press("End");
  await page.keyboard.type(" and more");
  await expect(
    page.getByText("Uncommitted changes", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Source", exact: true }).click();
  const source = await page.getByLabel("Markdown source").inputValue();
  expect(source).toContain(`Intro and more\n\n${references.join("\n\n")}`);
  await page.getByRole("button", { name: "Write", exact: true }).click();
  await expect.poll(() => width(images.nth(0))).toBe(200);
  await page.getByRole("button", { name: "Source", exact: true }).click();
  await expect(page.getByLabel("Markdown source")).toHaveValue(source);
});

test("connects, discovers repositories, syncs one commit, and never persists the token", async ({
  page,
}) => {
  const writes = await mockGitHub(page);
  await addRepository(page);
  await page.getByRole("button", { name: /GitHub account/ }).click();
  await page.getByLabel("Personal access token").fill("test-token-not-real");
  await page
    .getByRole("button", { name: "Connect account", exact: true })
    .click();
  await expect(page.getByText("Connected as writer.")).toBeVisible();
  await page
    .getByRole("button", { name: "Add repository", exact: true })
    .first()
    .click();
  await page.getByRole("button", { name: "Load repositories" }).click();
  await expect(
    page.getByRole("button", { name: /writer\/notes Private/ }),
  ).toBeDisabled();
  const filter = page.getByLabel("Filter GitHub repositories");
  await filter.fill("no-such-repository");
  await expect(
    page.getByText("No repositories match your filter."),
  ).toBeVisible();
  await filter.clear();
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.getByLabel("Filter GitHub repositories").focus();
    for (const name of ["writer/other Public", "writer/public Public"]) {
      await page.keyboard.press("Tab");
      const result = page.getByRole("button", { name });
      await expect(result).toBeFocused();
      await expect(result).toHaveCSS("outline-style", "solid");
      await expect(result).toHaveCSS("outline-offset", "-2px");
      await expectContrast(result, "outline-color", 3);
    }
  }
  await page.getByRole("button", { name: "Close dialog" }).click();
  await page.getByRole("button", { name: /README.md/ }).click();
  await page.getByRole("button", { name: "Source", exact: true }).click();
  await page.getByLabel("Markdown source").fill("# Synced note\n");
  await expect(page.getByText("Saved on this device")).toBeVisible();
  await page.getByRole("button", { name: /^Sync changes/ }).click();
  await page.getByRole("button", { name: "Commit and sync" }).click();
  await expect(page.getByText("Synced 1 note to GitHub.")).toBeVisible();
  expect(writes).toHaveLength(3);
  expect(writes[0].body).toEqual({
    base_tree: "tree1",
    tree: [
      {
        path: "README.md",
        mode: "100644",
        type: "blob",
        content: "# Synced note\n",
      },
    ],
  });
  expect(writes[2].body).toEqual({ sha: "newcommit123", force: false });
  expect(
    await page.evaluate(() =>
      JSON.stringify({ ...localStorage, ...sessionStorage }),
    ),
  ).not.toContain("test-token");
  await page.reload();
  await expect(
    page.getByRole("button", { name: /GitHub account/ }),
  ).toBeVisible();
  await page.getByRole("button", { name: /README.md/ }).click();
  await expect(page.getByText("No uncommitted changes")).toBeVisible();
});

test("distinguishes empty GitHub discovery from an unloaded list", async ({
  page,
}) => {
  await mockGitHub(page);
  await page.route("https://api.github.com/user/repos?*", (route) =>
    route.fulfill({ json: [] }),
  );
  await page.goto("/");
  await page
    .getByRole("button", { name: "GitHub account", exact: true })
    .click();
  await page.getByLabel("Personal access token").fill("test-account-token");
  await page
    .getByRole("button", { name: "Connect account", exact: true })
    .click();
  await page.getByRole("button", { name: "Add your first repository" }).click();
  const empty = page.getByText(
    "No repositories are available to this account token.",
  );
  await expect(empty).toHaveCount(0);
  await page.getByRole("button", { name: "Load repositories" }).click();
  await expect(empty).toBeVisible();
  await page.getByLabel("Filter GitHub repositories").fill("any-name");
  await expect(empty).toBeVisible();
});

test("isolates repository tokens and applies changes on the next operation", async ({
  page,
  context,
}, testInfo) => {
  const accountToken = "test-token-not-real";
  const repositoryToken = "test-repository-token";
  const replacementToken = "test-replacement-token";
  const otherToken = "test-other-repository-token";
  const credentials: (string | undefined)[] = [];
  let rejectBlob = true;
  let rejectSync = true;
  let releaseDownload!: () => void;
  const pendingDownload = new Promise<void>((resolve) => {
    releaseDownload = resolve;
  });
  let releaseSync!: () => void;
  const pendingSync = new Promise<void>((resolve) => {
    releaseSync = resolve;
  });
  await mockGitHub(page);
  await page.route("https://api.github.com/**", async (route) => {
    const request = route.request();
    credentials.push(request.headers().authorization);
    if (rejectBlob && request.url().endsWith("/git/blobs/blob2")) {
      await pendingDownload;
      return route.fulfill({ status: 404, json: { message: repositoryToken } });
    }
    if (rejectSync && request.method() === "PATCH") {
      await pendingSync;
      return route.fulfill({ status: 404, json: { message: repositoryToken } });
    }
    await route.fallback();
  });
  function expectCredentials(token: string, count: number) {
    expect(credentials.splice(0)).toEqual(Array(count).fill(`Bearer ${token}`));
  }
  const dialog = page.getByRole("dialog");
  const tokenInput = page.getByLabel("Repository personal access token");
  const settings = page.getByRole("button", {
    name: "Repository settings",
    exact: true,
  });
  const add = page.getByRole("button", { name: "Add repository", exact: true });
  const submitAdd = dialog.getByRole("button", {
    name: "Add repository",
    exact: true,
  });
  const sync = page.getByRole("button", { name: "Sync changes", exact: true });
  const commit = page.getByRole("button", { name: "Commit and sync" });

  await page.goto("/");
  await page
    .getByRole("button", { name: "GitHub account", exact: true })
    .click();
  await page
    .getByLabel("Personal access token", { exact: true })
    .fill(accountToken);
  await page
    .getByRole("button", { name: "Connect account", exact: true })
    .click();
  await expect(page.getByText("Connected as writer.")).toBeVisible();
  await add.first().click();
  await page.getByRole("button", { name: "Load repositories" }).click();
  const discovered = page.getByRole("button", { name: "writer/notes Private" });
  const address = page.getByLabel("Repository address");
  const tokenStatus = dialog.locator("#add-token-status");
  await expect(tokenInput).toHaveAttribute("type", "password");
  await address.fill("https://github.com/Writer/Notes.git");
  await tokenInput.fill(repositoryToken);
  await discovered.click();
  await expect(discovered).toHaveAttribute("aria-pressed", "true");
  await expect(address).toHaveValue("writer/notes");
  await expect(address).toBeFocused();
  await expect(tokenInput).toHaveValue(repositoryToken);
  await expect(tokenInput).toBeEditable();
  expectCredentials(accountToken, 2);

  for (const invalidAddress of ["", "writer/"]) {
    await address.fill(invalidAddress);
    await expect(submitAdd).toBeDisabled();
    const discard = dialog.getByRole("button", { name: "Discard token" });
    await discard.focus();
    await page.keyboard.press("Enter");
    await expect(address).toBeFocused();
    await expect(tokenInput).toHaveValue("");
    await address.fill("writer/notes");
    await tokenInput.fill(repositoryToken);
  }

  await address.fill("writer/");
  await expect(submitAdd).toBeDisabled();
  await expect(tokenStatus).toContainText("Restore the repository address");
  await expect(tokenInput).toHaveValue(repositoryToken);
  await address.fill("https://github.com/Writer/Notes.git");
  await expect(tokenInput).toHaveValue(repositoryToken);
  await address.fill("writer/notes");
  await submitAdd.click();
  await expect(
    dialog.getByRole("status").filter({ hasText: "Downloading repository…" }),
  ).toBeVisible();
  releaseDownload();
  const error = dialog.getByRole("alert");
  await expect(error).toContainText("GitHub 404");
  await expect(error).not.toContainText(repositoryToken);
  await expect(settings).toHaveCount(0);
  expectCredentials(repositoryToken, 6);

  await address.fill("writer/other");
  await expect(submitAdd).toBeDisabled();
  await address.press("Enter");
  expect(credentials).toEqual([]);
  await address.fill("writer/notes");
  await expect(tokenInput).toHaveValue(repositoryToken);
  await expect(submitAdd).toBeEnabled();

  await page.getByRole("button", { name: "writer/other Public" }).click();
  await expect(tokenInput).toHaveValue(repositoryToken);
  await expect(tokenInput).not.toBeEditable();
  await expect(tokenStatus).toContainText("Restore writer/notes");
  await expect(tokenStatus).toContainText("with your account token");
  await address.fill("https://github.com/Writer/Notes.git");
  await expect(tokenInput).toHaveValue(repositoryToken);
  await expect(tokenInput).toBeEditable();
  await expect(submitAdd).toBeEnabled();
  await address.fill("writer/other");
  await expect(submitAdd).toBeDisabled();
  await address.press("Enter");
  expect(credentials).toEqual([]);
  await dialog.getByRole("button", { name: "Discard token" }).click();
  await expect(tokenInput).toHaveValue("");
  await expect(submitAdd).toBeEnabled();
  await tokenInput.fill(otherToken);
  await page.getByRole("button", { name: "writer/notes Private" }).click();
  await expect(submitAdd).toBeDisabled();
  await dialog.getByRole("button", { name: "Discard token" }).click();
  await tokenInput.fill(repositoryToken);
  rejectBlob = false;
  await submitAdd.click();
  await expect(settings).toBeVisible();
  expectCredentials(repositoryToken, 6);

  await add.first().click();
  await expect(tokenInput).toHaveValue("");
  await page.getByLabel("Repository address").fill("writer/other");
  await submitAdd.click();
  await expect(
    page.getByRole("heading", { name: "other", exact: true }),
  ).toBeVisible();
  expectCredentials(accountToken, 6);
  await settings.click();
  await tokenInput.fill(otherToken);
  await dialog.getByRole("button", { name: "Set token", exact: true }).click();
  await expect(settings).toBeFocused();

  await page.getByRole("button", { name: "notes writer", exact: true }).click();
  await page.getByRole("button", { name: /README.md/ }).click();
  await page.getByRole("button", { name: "Source", exact: true }).click();
  await page.getByLabel("Markdown source").fill("# Pending repository edit");
  await page.setViewportSize({ width: 390, height: 360 });
  await sync.click();
  await commit.click();
  const syncDialogBody = dialog.locator(".dialog-body");
  expect(
    await syncDialogBody.evaluate((element) => element.scrollTop),
  ).toBeGreaterThan(0);
  await expect(
    dialog.getByRole("status").filter({ hasText: "Committing and syncing…" }),
  ).toBeVisible();
  releaseSync();
  await expect(error).toContainText("GitHub 404");
  await expect(error).not.toContainText(repositoryToken);
  const settingsFromError = dialog.getByRole("button", {
    name: "Repository settings",
  });
  await expect(error).toBeInViewport({ ratio: 1 });
  await expect(settingsFromError).toBeInViewport({ ratio: 1 });
  const [messageBounds, actionBounds] = await Promise.all([
    error.boundingBox(),
    settingsFromError.boundingBox(),
  ]);
  expect(actionBounds!.y).toBeGreaterThanOrEqual(
    messageBounds!.y + messageBounds!.height,
  );
  await page.screenshot({
    path: testInfo.outputPath("sync-auth-error-compact.png"),
  });
  expectCredentials(repositoryToken, 5);
  await page.setViewportSize({ width: 1280, height: 720 });
  await settingsFromError.click();
  await expect(dialog).toHaveAccessibleName("Repository settings");
  await expect(tokenInput).toHaveValue("");
  await page.getByRole("button", { name: "Clear token" }).click();
  await expect(sync).toBeFocused();
  await expect(page.getByLabel("Markdown source")).toHaveValue(
    "# Pending repository edit",
  );
  await expect(
    page.getByRole("button", { name: "Changes 1", exact: true }),
  ).toBeVisible();

  await sync.click();
  await commit.click();
  await expect(error).toContainText("GitHub 404");
  expectCredentials(accountToken, 5);
  await dialog.getByRole("button", { name: "Close dialog" }).click();

  await context.setOffline(true);
  await expect(sync).toBeDisabled();
  await settings.click();
  await tokenInput.fill("   ");
  await page.getByRole("button", { name: "Set token", exact: true }).click();
  await expect(tokenInput).toBeFocused();
  await expect(tokenInput).toHaveAttribute("aria-invalid", "true");
  await expect(tokenInput).toHaveAccessibleDescription(
    "Enter a repository token.",
  );
  await tokenInput.fill(repositoryToken);
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await page.getByRole("button", { name: "Set token", exact: true }).click();
  await settings.click();
  await tokenInput.fill("   ");
  await page.getByRole("button", { name: "Replace token" }).click();
  await expect(dialog.getByRole("alert")).toHaveText(
    "Enter a repository token.",
  );
  await tokenInput.fill(replacementToken);
  await page.getByRole("button", { name: "Replace token" }).click();
  await expect(settings).toBeFocused();
  expect(credentials).toEqual([]);
  await page.getByRole("button", { name: "GitHub account: writer" }).click();
  await page.getByRole("button", { name: "Disconnect GitHub" }).click();
  await context.setOffline(false);
  rejectSync = false;
  await sync.click();
  await commit.click();
  await expect(page.getByText("Synced 1 note to GitHub.")).toBeVisible();
  expectCredentials(replacementToken, 5);

  await page.getByRole("button", { name: "Remove local copy" }).click();
  await dialog.getByRole("button", { name: "Remove local copy" }).click();
  await expect(
    page.getByRole("heading", { name: "other", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: /README.md/ }).click();
  await page.getByRole("button", { name: "Source", exact: true }).click();
  await page
    .getByLabel("Markdown source")
    .fill("# Edit in the other repository");
  await sync.click();
  await commit.click();
  await expect(page.getByText("Synced 1 note to GitHub.")).toBeVisible();
  expectCredentials(otherToken, 5);

  await add.first().click();
  await page.getByLabel("Repository address").fill("writer/notes");
  await submitAdd.click();
  await expect(
    page.getByRole("heading", { name: "notes", exact: true }),
  ).toBeVisible();
  expect(credentials).toEqual(Array(6).fill(undefined));
  await settings.click();
  await expect(
    page.getByRole("button", { name: "Set token", exact: true }),
  ).toBeVisible();
});

test("downloads the exact plain .git repository name with a signed-out override", async ({
  page,
}) => {
  const repository = "writer/notes.git";
  const token = "test-token-not-real";
  const requests: { path: string; authorization?: string }[] = [];
  await mockGitHub(page, true, repository);
  await page.route("https://api.github.com/**", async (route) => {
    const request = route.request();
    requests.push({
      path: new URL(request.url()).pathname,
      authorization: request.headers().authorization,
    });
    await route.fallback();
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Add your first repository" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Repository address").fill(repository);
  await dialog.getByLabel("Repository personal access token").fill(token);
  await dialog
    .getByRole("button", { name: "Add repository", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "notes.git", exact: true }),
  ).toBeVisible();
  expect(requests[0]?.path).toBe(`/repos/${repository}`);
  expect(
    requests
      .slice(1)
      .every(({ path }) => path.startsWith("/repositories/1/git/")),
  ).toBe(true);
  expect(requests.map(({ authorization }) => authorization)).toEqual(
    Array(6).fill(`Bearer ${token}`),
  );
});

test("adds a repository at a reused address and preserves the older copy's pending edit", async ({
  page,
}, testInfo) => {
  await mockGitHub(page);
  await addRepository(page);
  const pendingEdit = "# Edit in the older repository\n";
  await page.getByRole("button", { name: /README.md/ }).click();
  await page.getByRole("button", { name: "Source", exact: true }).click();
  await page.getByLabel("Markdown source").fill(pendingEdit);
  await expect(page.getByText("Saved on this device")).toBeVisible();
  await expect(
    page.getByRole("link", { name: "View on GitHub" }),
  ).toHaveAttribute("href", "https://github.com/writer/notes");

  const reused = {
    id: 2,
    full_name: "writer/notes",
    default_branch: "main",
    private: true,
  };
  let releaseDiscovery!: () => void;
  const discovery = new Promise<void>((resolve) => {
    releaseDiscovery = resolve;
  });
  await page.route("https://api.github.com/user/repos?*", async (route) => {
    await discovery;
    await route.fulfill({ json: [reused] });
  });
  await page.route("https://api.github.com/repositories/2", (route) =>
    route.fulfill({ json: reused }),
  );
  const requests: { path: string; authorization?: string }[] = [];
  await page.route(
    /https:\/\/api\.github\.com\/(repos|repositories)\//,
    async (route) => {
      const request = route.request();
      requests.push({
        path: new URL(request.url()).pathname,
        authorization: request.headers().authorization,
      });
      await route.fallback();
    },
  );

  await page
    .getByRole("button", { name: "GitHub account", exact: true })
    .click();
  await page
    .getByLabel("Personal access token", { exact: true })
    .fill("test-account-token");
  await page
    .getByRole("button", { name: "Connect account", exact: true })
    .click();
  await expect(page.getByText("Connected as writer.")).toBeVisible();
  await page.getByLabel("Add repository", { exact: true }).click();
  const dialog = page.getByRole("dialog");
  await page.setViewportSize({ width: 390, height: 360 });
  const load = dialog.getByRole("button", { name: "Load repositories" });
  await load.click();
  await expect(load).toBeDisabled();
  const body = dialog.locator(".dialog-body");
  expect(await body.evaluate((element) => element.scrollTop)).toBeGreaterThan(
    0,
  );
  const status = dialog
    .getByRole("status")
    .filter({ hasText: "Loading repositories…" });
  await expect(status).toBeInViewport({ ratio: 1 });
  const [statusBounds, bodyBounds] = await Promise.all([
    status.boundingBox(),
    body.boundingBox(),
  ]);
  expect(bodyBounds!.y).toBeGreaterThanOrEqual(
    statusBounds!.y + statusBounds!.height,
  );
  await page.screenshot({
    path: testInfo.outputPath("repository-discovery-loading.png"),
  });
  releaseDiscovery();
  await dialog.getByRole("button", { name: "writer/notes Private" }).click();
  await dialog
    .getByRole("button", { name: "Add repository", exact: true })
    .click();
  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Changes 0", exact: true }),
  ).toBeVisible();
  const sidebar = page.getByRole("navigation", { name: "Repositories" });
  const olderCopy = sidebar.getByRole("button", { name: /notes.*ID 1/ });
  const newerCopy = sidebar.getByRole("button", { name: /notes.*ID 2/ });
  await expect(olderCopy.getByText("ID 1", { exact: true })).toBeVisible();
  await expect(newerCopy.getByText("ID 2", { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 720 });
  await olderCopy.click();
  await expect(
    page.getByRole("button", { name: "Changes 1", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: /README.md/ }).click();
  await page.getByRole("button", { name: "Source", exact: true }).click();
  await expect(page.getByLabel("Markdown source")).toHaveValue(pendingEdit);

  const link = page.getByRole("link", { name: "View on GitHub" });
  for (const [id, copy, token] of [
    [1, olderCopy, "test-older-copy-token"],
    [2, newerCopy, "test-newer-copy-token"],
  ] as const) {
    await copy.click();
    await expect(link).toHaveCount(0);
    await page.getByRole("button", { name: "Repository settings" }).click();
    await expect(dialog.getByText(`writer/notes (ID ${id})`)).toBeVisible();
    await dialog.getByLabel("Repository personal access token").fill(token);
    await dialog.getByRole("button", { name: "Set token" }).click();
    if (id === 2) {
      await page.getByRole("button", { name: /README.md/ }).click();
      await page.getByRole("button", { name: "Source", exact: true }).click();
      await page
        .getByLabel("Markdown source")
        .fill("# Edit in the newer repository");
    }
    requests.length = 0;
    await page
      .getByRole("button", { name: "Sync changes", exact: true })
      .click();
    await expect(dialog.getByText(`writer/notes (ID ${id})`)).toBeVisible();
    await dialog.getByRole("button", { name: "Commit and sync" }).click();
    await expect(dialog).toHaveCount(0);
    expect(requests.map(({ path }) => path)).toEqual([
      `/repositories/${id}`,
      `/repositories/${id}/git/ref/heads/main`,
      `/repositories/${id}/git/trees`,
      `/repositories/${id}/git/commits`,
      `/repositories/${id}/git/refs/heads/main`,
    ]);
    expect(requests.map(({ authorization }) => authorization)).toEqual(
      Array(5).fill(`Bearer ${token}`),
    );
  }

  await page.getByRole("button", { name: "Remove local copy" }).click();
  await expect(dialog.getByText("writer/notes (ID 2)")).toBeVisible();
  await dialog.getByRole("button", { name: "Remove local copy" }).click();
  await expect(newerCopy).toHaveCount(0);
  await page.reload();
  await expect(olderCopy).toBeVisible();
  await expect(link).toHaveCount(0);
});

for (const outcome of ["duplicate", "content failure"] as const) {
  test(`persists verified address reuse after Add ends in ${outcome}`, async ({
    page,
  }) => {
    await mockGitHub(page);
    await addRepository(page);
    if (outcome === "duplicate") {
      await page.getByLabel("Add repository", { exact: true }).click();
      await page.getByLabel("Repository address").fill("writer/other");
      await page
        .getByRole("dialog")
        .getByRole("button", { name: "Add repository" })
        .click();
      await expect(
        page.getByRole("heading", { name: "other", exact: true }),
      ).toBeVisible();
    }

    await page.route("https://api.github.com/repos/writer/notes", (route) =>
      route.fulfill({
        json: { id: 2, full_name: "Writer/Notes", default_branch: "main" },
      }),
    );
    const refRequests: string[] = [];
    await page.route("**/repositories/2/git/ref/heads/main", (route) => {
      refRequests.push(route.request().method());
      return route.fulfill({ status: 404, json: { message: "Not Found" } });
    });
    const sidebar = page.getByRole("navigation", { name: "Repositories" });
    await sidebar
      .getByRole("button", { name: "notes writer", exact: true })
      .click();
    const link = page.getByRole("link", { name: "View on GitHub" });
    await expect(link).toHaveAttribute(
      "href",
      "https://github.com/writer/notes",
    );
    await page.getByRole("button", { name: /README.md/ }).click();
    await page.getByRole("button", { name: "Source", exact: true }).click();
    const pending = "# Pending in the original copy";
    await page.getByLabel("Markdown source").fill(pending);
    await expect(page.getByText("Saved on this device")).toBeVisible();

    await page.getByLabel("Add repository", { exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Repository address").fill("writer/notes");
    await dialog.getByRole("button", { name: "Add repository" }).click();
    const duplicate = outcome === "duplicate";
    await expect(dialog.getByRole("alert")).toContainText(
      duplicate ? "This repository is already on this device." : "GitHub 404",
    );
    expect(refRequests).toEqual(duplicate ? [] : ["GET"]);
    await dialog.getByRole("button", { name: "Close dialog" }).click();
    await expect(link).toHaveCount(0);
    await page.reload();
    await sidebar.getByRole("button", { name: /\bID 1\b/ }).click();
    await expect(link).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Changes 1" })).toBeVisible();
    await page.getByRole("button", { name: /README.md/ }).click();
    await expect(
      page.getByRole("textbox", { name: "Note content" }),
    ).toContainText(pending.slice(2));
    if (duplicate) {
      await sidebar.getByRole("button", { name: /\bID 2\b/ }).click();
      await expect(link).toHaveCount(0);
    } else {
      await expect(
        sidebar.getByRole("button", { name: /\bID 2\b/ }),
      ).toHaveCount(0);
    }
  });
}

test("persists address reuse when sync fails after repository verification", async ({
  page,
}) => {
  const writes = await mockGitHub(page);
  await addRepository(page);
  const link = page.getByRole("link", { name: "View on GitHub" });
  await expect(link).toHaveAttribute("href", "https://github.com/writer/notes");

  await page.getByLabel("Add repository", { exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Repository address").fill("writer/other");
  await dialog
    .getByLabel("Repository personal access token")
    .fill("test-other-repository-token");
  await dialog.getByRole("button", { name: "Add repository" }).click();
  await expect(link).toHaveAttribute("href", "https://github.com/writer/other");
  await page.getByRole("button", { name: /README.md/ }).click();
  await page.getByRole("button", { name: "Source", exact: true }).click();
  const pending = "# Pending in the renamed repository";
  await page.getByLabel("Markdown source").fill(pending);

  await page.route("https://api.github.com/repositories/2", (route) =>
    route.fulfill({
      json: { id: 2, full_name: "Writer/Notes", default_branch: "main" },
    }),
  );
  await page.route("**/repositories/2/git/ref/heads/main", (route) =>
    route.fulfill({ status: 404, json: { message: "Not Found" } }),
  );
  await page.getByRole("button", { name: "Sync changes", exact: true }).click();
  await dialog.getByLabel("Author name").fill("Writer");
  await dialog.getByLabel("Author email").fill("writer@example.com");
  await dialog.getByRole("button", { name: "Commit and sync" }).click();
  await expect(dialog.getByRole("alert")).toContainText("GitHub 404");
  expect(writes).toEqual([]);
  await dialog.getByRole("button", { name: "Close dialog" }).click();
  await expect(link).toHaveCount(0);

  await page.reload();
  const sidebar = page.getByRole("navigation", { name: "Repositories" });
  await sidebar.getByRole("button", { name: /\bID 1\b/ }).click();
  await expect(link).toHaveCount(0);
  await sidebar.getByRole("button", { name: /\bID 2\b/ }).click();
  await expect(link).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Changes 1" })).toBeVisible();
  await page.getByRole("button", { name: /README.md/ }).click();
  await expect(
    page.getByRole("textbox", { name: "Note content" }),
  ).toContainText(pending.slice(2));
});

test("keeps a verified rename and pending edit when GitHub rejects the commit", async ({
  page,
}) => {
  await mockGitHub(page);
  await addRepository(page);
  const link = page.getByRole("link", { name: "View on GitHub" });
  await expect(link).toHaveAttribute("href", "https://github.com/writer/notes");
  await page.route("https://api.github.com/repositories/1", (route) =>
    route.fulfill({
      json: { id: 1, full_name: "writer/renamed", default_branch: "main" },
    }),
  );
  await page.route("**/repositories/1/git/commits", (route) =>
    route.fulfill({ status: 422, json: { message: "Rejected" } }),
  );
  const dialog = page.getByRole("dialog");
  await page.getByRole("button", { name: "Repository settings" }).click();
  await dialog
    .getByLabel("Repository personal access token")
    .fill("test-repository-token");
  await dialog.getByRole("button", { name: "Set token" }).click();
  await page.getByRole("button", { name: /README.md/ }).click();
  await page.getByRole("button", { name: "Source", exact: true }).click();
  const pending = "# Pending after the rejected commit";
  await page.getByLabel("Markdown source").fill(pending);
  await page.getByRole("button", { name: "Sync changes", exact: true }).click();
  await dialog.getByLabel("Author name").fill("Writer");
  await dialog.getByLabel("Author email").fill("writer@example.com");
  await dialog.getByRole("button", { name: "Commit and sync" }).click();
  await expect(dialog.getByRole("alert")).toContainText("GitHub 422");
  await dialog.getByRole("button", { name: "Close dialog" }).click();
  await expect(link).toHaveAttribute(
    "href",
    "https://github.com/writer/renamed",
  );
  await page.reload();
  await expect(link).toHaveAttribute(
    "href",
    "https://github.com/writer/renamed",
  );
  await expect(page.getByRole("button", { name: "Changes 1" })).toBeVisible();
  await page.getByRole("button", { name: /README.md/ }).click();
  await expect(
    page.getByRole("textbox", { name: "Note content" }),
  ).toContainText(pending.slice(2));
});

for (const removedId of [1, 2]) {
  test(`keeps reused addresses hidden after sync, removal of ID ${removedId}, and reload`, async ({
    page,
  }) => {
    await mockGitHub(page);
    await addRepository(page);
    await page.getByRole("button", { name: /README.md/ }).click();
    await page.getByRole("button", { name: "Source", exact: true }).click();
    const pending = "# Pending in the original copy";
    await page.getByLabel("Markdown source").fill(pending);
    await expect(page.getByText("Saved on this device")).toBeVisible();
    const link = page.getByRole("link", { name: "View on GitHub" });
    await expect(link).toHaveAttribute(
      "href",
      "https://github.com/writer/notes",
    );

    await page.getByLabel("Add repository", { exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Repository address").fill("writer/other");
    await dialog
      .getByLabel("Repository personal access token")
      .fill("test-other-repository-token");
    await dialog.getByRole("button", { name: "Add repository" }).click();
    await expect(link).toHaveAttribute(
      "href",
      "https://github.com/writer/other",
    );
    await page.getByRole("button", { name: /README.md/ }).click();
    await page.getByRole("button", { name: "Source", exact: true }).click();
    await page
      .getByLabel("Markdown source")
      .fill("# Edited in the renamed copy");
    await page.route("https://api.github.com/repositories/2", (route) =>
      route.fulfill({
        json: { id: 2, full_name: "Writer/Notes", default_branch: "main" },
      }),
    );
    await page
      .getByRole("button", { name: "Sync changes", exact: true })
      .click();
    await dialog.getByLabel("Author name").fill("Writer");
    await dialog.getByLabel("Author email").fill("writer@example.com");
    await dialog.getByRole("button", { name: "Commit and sync" }).click();
    await expect(page.getByText("Synced 1 note to GitHub.")).toBeVisible();

    const sidebar = page.getByRole("navigation", { name: "Repositories" });
    const removed = sidebar.getByRole("button", {
      name: new RegExp(`\\bID ${removedId}\\b`),
    });
    const remaining = sidebar.getByRole("button", {
      name: new RegExp(`\\bID ${removedId === 1 ? 2 : 1}\\b`),
    });
    await expect(link).toHaveCount(0);
    await remaining.click();
    await expect(link).toHaveCount(0);
    await removed.click();
    await page.getByRole("button", { name: "Remove local copy" }).click();
    await expect(
      dialog.getByText(`(ID ${removedId})`, { exact: false }),
    ).toBeVisible();
    await dialog.getByRole("button", { name: "Remove local copy" }).click();
    await expect(removed).toHaveCount(0);
    await expect(remaining).toBeVisible();
    await expect(link).toHaveCount(0);
    await page.reload();
    await expect(remaining).toBeVisible();
    await expect(link).toHaveCount(0);
    if (removedId === 2) {
      await page
        .getByRole("button", { name: "Changes 1", exact: true })
        .click();
      await page.getByText("README.md", { exact: true }).click();
      await expect(page.getByText(pending, { exact: true })).toBeVisible();
    }
  });
}

test("keeps a legacy reused address hidden after offline removal and reload", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: "Add your first repository" }),
  ).toBeEnabled();
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await page.evaluate(async () => {
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open("gitnote-web");
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction("workspaces", "readwrite");
        const store = tx.objectStore("workspaces");
        for (const [id, fullName] of [
          ["1", "writer/notes"],
          ["2", "Writer/Notes"],
        ]) {
          store.put({
            id,
            fullName,
            branch: "main",
            head: "head",
            tree: "tree",
            entries: [],
            notes: [
              {
                path: "README.md",
                content: "# Pending in " + id,
                base: "# Original",
              },
            ],
            directories: [],
            updatedAt: "",
          });
        }
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onabort = () => reject(tx.error);
      };
    });
  });
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByText("Offline · keep writing")).toBeVisible();
  const sidebar = page.getByRole("navigation", { name: "Repositories" });
  const removed = sidebar.getByRole("button", { name: /\bID 1\b/ });
  const remaining = sidebar.getByRole("button", { name: /\bID 2\b/ });
  const link = page.getByRole("link", { name: "View on GitHub" });
  await expect(removed).toBeVisible();
  await expect(remaining).toBeVisible();
  await expect(link).toHaveCount(0);

  await removed.click();
  await page.getByRole("button", { name: "Remove local copy" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Remove local copy" })
    .click();
  await expect(removed).toHaveCount(0);
  await expect(link).toHaveCount(0);
  await page.reload();
  await expect(remaining).toBeVisible();
  await expect(removed).toHaveCount(0);
  await expect(link).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Changes 1" })).toBeVisible();
  await page.getByRole("button", { name: /README.md/ }).click();
  await expect(
    page.getByRole("textbox", { name: "Note content" }),
  ).toContainText("Pending in 2");
});

test("rejects a stale discovery selection before downloading repository contents", async ({
  page,
}) => {
  await mockGitHub(page);
  const requests: { path: string; authorization?: string }[] = [];
  await page.route(
    /https:\/\/api\.github\.com\/(repos|repositories)\//,
    async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      requests.push({ path, authorization: request.headers().authorization });
      if (path === "/repositories/1")
        return route.fulfill({
          json: { id: 2, full_name: "writer/notes", default_branch: "main" },
        });
      await route.fallback();
    },
  );
  await page.goto("/");
  await page
    .getByRole("button", { name: "GitHub account", exact: true })
    .click();
  await page
    .getByLabel("Personal access token", { exact: true })
    .fill("test-account-token");
  await page
    .getByRole("button", { name: "Connect account", exact: true })
    .click();
  await page.getByRole("button", { name: "Add your first repository" }).click();
  await page.getByRole("button", { name: "Load repositories" }).click();
  await page.getByRole("button", { name: "writer/notes Private" }).click();
  await page
    .getByLabel("Repository personal access token")
    .fill("test-repository-token");
  await page.getByRole("button", { name: "writer/other Public" }).click();
  await page
    .getByLabel("Repository address")
    .fill("https://github.com/writer/notes.git");
  const dialog = page.getByRole("dialog");
  await dialog
    .getByRole("button", { name: "Add repository", exact: true })
    .click();
  await expect(dialog.getByRole("alert")).toContainText(
    "GitHub returned a different repository than expected",
  );
  expect(requests).toEqual([
    { path: "/repositories/1", authorization: "Bearer test-repository-token" },
  ]);
  await dialog.getByRole("button", { name: "Close dialog" }).click();
  await expect(
    page.getByRole("button", { name: "Add your first repository" }),
  ).toBeVisible();
});

test("preserves a discovered repository's exact name and ID for its token", async ({
  page,
}, testInfo) => {
  const repository = "writer/notes.git";
  const oldToken = "test-stale-repository-token";
  const newToken = "test-token-not-real";
  await mockGitHub(page, true, repository);
  const metadataPath = "/repositories/1";
  const manualPath = `/repos/${repository}`;
  const requests: { path: string; authorization?: string }[] = [];
  await page.route("https://api.github.com/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    requests.push({ path, authorization: request.headers().authorization });
    if (path !== metadataPath && path !== manualPath) return route.fallback();
    await route.fulfill({
      json: { id: 2, full_name: repository, default_branch: "main" },
    });
  });

  await page.goto("/");
  await page
    .getByRole("button", { name: "GitHub account", exact: true })
    .click();
  await page
    .getByLabel("Personal access token", { exact: true })
    .fill("test-account-token");
  await page.getByRole("button", { name: "Connect account" }).click();
  await page.getByRole("button", { name: "Add your first repository" }).click();
  await page.getByRole("button", { name: "Load repositories" }).click();
  const result = page.getByRole("button", { name: `${repository} Private` });
  await result.click();
  const dialog = page.getByRole("dialog");
  const address = dialog.getByLabel("Repository address");
  await expect(address).toHaveValue(repository);
  await expect(result).toHaveAttribute("aria-pressed", "true");
  const token = dialog.getByLabel("Repository personal access token");
  const submit = dialog.getByRole("button", {
    name: "Add repository",
    exact: true,
  });
  requests.length = 0;
  for (const draft of ["", oldToken]) {
    if (draft) await token.fill(draft);
    await address.fill(`https://github.com/${repository}`);
    await expect(address).toHaveAccessibleDescription(
      /Reselect the repository from the list or enter an unambiguous owner\/repository address/,
    );
    await expect(result).toHaveAttribute("aria-pressed", "false");
    await expect(token).toHaveValue(draft);
    await expect(submit).toBeDisabled();
    await address.press("Enter");
    await address.evaluate((input: HTMLInputElement) =>
      input.form!.requestSubmit(),
    );
    await expect(submit).toBeDisabled();
    expect(requests).toEqual([]);
    await result.click();
    await expect(address).toHaveValue(repository);
    await expect(result).toHaveAttribute("aria-pressed", "true");
    await expect(submit).toBeEnabled();
  }
  await dialog.getByRole("button", { name: "writer/other Public" }).click();
  await expect(token).not.toBeEditable();
  await expect(dialog.locator("#add-token-status")).toContainText(
    `Restore ${repository} to use it.`,
  );
  await address.fill(repository);
  await expect(token).toBeEditable();
  await submit.click();
  const alert = dialog.getByRole("alert");
  await expect(alert).toContainText("GitHub returned a different repository");
  const close = dialog.getByRole("button", { name: "Close dialog" });
  const heading = dialog.getByRole("heading", { name: "Add a repository" });
  async function expectErrorBelowHeading() {
    await expect(alert).toBeInViewport({ ratio: 1 });
    const [errorBounds, headingBounds] = await Promise.all([
      alert.boundingBox(),
      heading.boundingBox(),
    ]);
    expect(errorBounds!.y).toBeGreaterThanOrEqual(
      headingBounds!.y + headingBounds!.height,
    );
  }
  await expect(close).toBeInViewport({ ratio: 1 });
  await expectErrorBelowHeading();
  await page.screenshot({ path: testInfo.outputPath("add-repository.png") });
  const expectedMetadataRequest = {
    path: metadataPath,
    authorization: `Bearer ${oldToken}`,
  };
  expect(requests).toEqual([expectedMetadataRequest]);

  await page.setViewportSize({ width: 390, height: 540 });
  await submit.click();
  await expect
    .poll(() => requests)
    .toEqual([expectedMetadataRequest, expectedMetadataRequest]);
  await expect(dialog.getByRole("alert")).toContainText(
    "Close and reopen Add a repository",
  );
  await expect(heading).toBeInViewport({ ratio: 1 });
  await expect(close).toBeInViewport({ ratio: 1 });
  await expectErrorBelowHeading();
  await page.screenshot({
    path: testInfo.outputPath("add-repository-compact.png"),
  });
  await dialog
    .locator(".dialog-body")
    .evaluate((element) => (element.scrollTop = 42));
  await expect(heading).toBeInViewport({ ratio: 1 });
  await expect(close).toBeInViewport({ ratio: 1 });

  await token.fill("");
  await submit.click();
  await expect(alert).toContainText("GitHub returned a different repository");
  expect(requests).toEqual([
    expectedMetadataRequest,
    expectedMetadataRequest,
    { path: metadataPath, authorization: "Bearer test-account-token" },
  ]);
  requests.length = 0;

  await close.click();
  await page.getByRole("button", { name: "Add your first repository" }).click();
  await expect(address).toHaveValue("");
  await expect(token).toHaveValue("");
  await expect(result).toHaveAttribute("aria-pressed", "false");
  await address.fill(`https://github.com/${repository}.git`);
  await token.fill(newToken);
  await submit.click();
  await expect(page.getByRole("heading", { name: "notes.git" })).toBeVisible();
  expect(requests[0]).toEqual({
    path: manualPath,
    authorization: `Bearer ${newToken}`,
  });
  expect(requests[1]?.path).toBe("/repositories/2/git/ref/heads/main");
  expect(requests.map(({ authorization }) => authorization)).toEqual(
    Array(6).fill(`Bearer ${newToken}`),
  );
});

test("discards a canceled discovery selection before using a pasted clone URL", async ({
  page,
}) => {
  await mockGitHub(page);
  await page.route("https://api.github.com/user/repos*", (route) =>
    route.fulfill({
      json: [
        {
          id: 2,
          full_name: "writer/notes.git",
          default_branch: "main",
          private: true,
        },
      ],
    }),
  );
  const requests: { path: string; authorization?: string }[] = [];
  await page.route(
    /https:\/\/api\.github\.com\/(repos|repositories)\//,
    async (route) => {
      const request = route.request();
      requests.push({
        path: new URL(request.url()).pathname,
        authorization: request.headers().authorization,
      });
      await route.fallback();
    },
  );

  await page.goto("/");
  await page
    .getByRole("button", { name: "GitHub account", exact: true })
    .click();
  await page
    .getByLabel("Personal access token", { exact: true })
    .fill("test-account-token");
  await page.getByRole("button", { name: "Connect account" }).click();
  const add = page.getByRole("button", { name: "Add your first repository" });
  const dialog = page.getByRole("dialog");
  const address = dialog.getByLabel("Repository address");
  const token = dialog.getByLabel("Repository personal access token");
  const result = dialog.getByRole("button", {
    name: "writer/notes.git Private",
  });
  await add.click();
  await dialog.getByRole("button", { name: "Load repositories" }).click();
  for (const dismiss of [
    () => dialog.getByRole("button", { name: "Close dialog" }).click(),
    () => page.keyboard.press("Escape"),
  ]) {
    await result.click();
    await token.fill("test-discarded-token");
    await dismiss();
    await expect(dialog).toHaveCount(0);
    await add.click();
    await expect(address).toHaveValue("");
    await expect(token).toHaveValue("");
    await expect(result).toHaveAttribute("aria-pressed", "false");
  }

  await address.fill("https://github.com/writer/notes.git");
  await token.fill("test-new-repository-token");
  await dialog
    .getByRole("button", { name: "Add repository", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "notes", exact: true }),
  ).toBeVisible();
  expect(requests.slice(0, 4).map(({ path }) => path)).toEqual([
    "/repos/writer/notes",
    "/repositories/1/git/ref/heads/main",
    "/repositories/1/git/commits/head1",
    "/repositories/1/git/trees/tree1",
  ]);
  expect(
    requests
      .slice(4)
      .map(({ path }) => path)
      .sort(),
  ).toEqual([
    "/repositories/1/git/blobs/blob1",
    "/repositories/1/git/blobs/blob2",
  ]);
  expect(requests.map(({ authorization }) => authorization)).toEqual(
    Array(6).fill("Bearer test-new-repository-token"),
  );
});

test("resolves a reused discovery address after disconnecting the account", async ({
  page,
}) => {
  const repository = "writer/notes";
  const override = "test-token-not-real";
  await mockGitHub(page, true, repository);
  const requests: { path: string; authorization?: string }[] = [];
  await page.route(
    /https:\/\/api\.github\.com\/(repos|repositories)\//,
    async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      requests.push({ path, authorization: request.headers().authorization });
      if (path === `/repos/${repository}`)
        return route.fulfill({
          json: { id: 2, full_name: repository, default_branch: "main" },
        });
      await route.fallback();
    },
  );

  await page.goto("/");
  const account = page.getByRole("button", { name: "GitHub account" });
  await account.click();
  await page
    .getByLabel("Personal access token", { exact: true })
    .fill("test-account-token");
  await page.getByRole("button", { name: "Connect account" }).click();
  const add = page.getByRole("button", { name: "Add your first repository" });
  const dialog = page.getByRole("dialog");
  const address = dialog.getByLabel("Repository address");
  await add.click();
  await dialog.getByRole("button", { name: "Load repositories" }).click();
  await dialog.getByRole("button", { name: `${repository} Private` }).click();
  await expect(address).toHaveValue(repository);
  await dialog.getByRole("button", { name: "Close dialog" }).click();
  await account.click();
  await dialog.getByRole("button", { name: "Disconnect GitHub" }).click();

  await add.click();
  await expect(address).toHaveValue("");
  await address.fill(repository);
  await dialog.getByLabel("Repository personal access token").fill(override);
  await dialog
    .getByRole("button", { name: "Add repository", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "notes", exact: true }),
  ).toBeVisible();
  expect(requests.slice(0, 4).map(({ path }) => path)).toEqual([
    `/repos/${repository}`,
    "/repositories/2/git/ref/heads/main",
    "/repositories/2/git/commits/head1",
    "/repositories/2/git/trees/tree1",
  ]);
  expect(
    requests
      .slice(4)
      .map(({ path }) => path)
      .sort(),
  ).toEqual([
    "/repositories/2/git/blobs/blob1",
    "/repositories/2/git/blobs/blob2",
  ]);
  expect(requests.map(({ authorization }) => authorization)).toEqual(
    Array(6).fill(`Bearer ${override}`),
  );
});

test("stops a manual download at a repository redirect and saves no copy", async ({
  page,
}) => {
  await page.goto("/");
  const metadataUrl = "https://api.github.com/repos/writer/old-notes";
  const destination = new URL("/repositories/2", page.url()).href;
  const destinations: string[] = [];
  page.on("request", (request) => {
    if (
      request.url().startsWith("https://api.github.com/") ||
      request.url() === destination
    )
      destinations.push(request.url());
  });
  await page.route(destination, (route) => route.abort());
  await page.route(metadataUrl, (route) =>
    route.fulfill({ status: 301, headers: { location: destination } }),
  );
  const addFirst = page.getByRole("button", {
    name: "Add your first repository",
  });
  await addFirst.click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Repository address").fill("writer/old-notes");
  await dialog
    .getByLabel("Repository personal access token")
    .fill("test-repository-token");
  await dialog
    .getByRole("button", { name: "Add repository", exact: true })
    .click();
  await expect(dialog.getByRole("alert")).toContainText(
    "Confirm the repository’s current address on GitHub",
  );
  expect(destinations).toEqual([metadataUrl]);
  await page.reload();
  await expect(addFirst).toBeVisible();
});

for (const credential of ["anonymous", "account", "override"]) {
  test(`keeps the resolved repository across ${credential} download retries and token changes`, async ({
    page,
  }) => {
    await mockGitHub(page);
    let metadataId = 1;
    let failBlob = true;
    const accountToken = "test-account-token";
    const originalToken = "test-original-repository-token";
    const replacementToken = "test-replacement-token";
    const requests: { path: string; authorization?: string }[] = [];
    const metadataPath = "/repos/writer/notes";
    let canonicalName =
      credential === "account" ? "writer/renamed-notes.git" : "writer/notes";
    await page.route(
      /https:\/\/api\.github\.com\/(repos|repositories)\//,
      async (route) => {
        const request = route.request();
        const path = new URL(request.url()).pathname;
        requests.push({ path, authorization: request.headers().authorization });
        if (path === metadataPath)
          return route.fulfill({
            json: {
              id: metadataId,
              full_name: "writer/notes",
              default_branch: "main",
            },
          });
        if (path === "/repositories/1")
          return route.fulfill({
            json: { id: 1, full_name: canonicalName, default_branch: "main" },
          });
        if (failBlob && path === "/repositories/1/git/blobs/blob1")
          return route.fulfill({ status: 404, json: {} });
        await route.fallback();
      },
    );

    await page.goto("/");
    if (credential === "account") {
      await page
        .getByRole("button", { name: "GitHub account", exact: true })
        .click();
      await page
        .getByLabel("Personal access token", { exact: true })
        .fill(accountToken);
      await page.getByRole("button", { name: "Connect account" }).click();
    }
    const add = page.getByRole("button", { name: "Add your first repository" });
    await add.click();
    const dialog = page.getByRole("dialog");
    const submit = dialog.getByRole("button", {
      name: "Add repository",
      exact: true,
    });
    const address = dialog.getByLabel("Repository address");
    await address.fill("writer/notes");
    const tokenInput = dialog.getByLabel("Repository personal access token");
    if (credential === "override") await tokenInput.fill(originalToken);

    async function expectDownload(path: string, token?: string) {
      await expect.poll(() => requests.length).toBe(6);
      expect(requests.slice(0, 4).map((request) => request.path)).toEqual([
        path,
        "/repositories/1/git/ref/heads/main",
        "/repositories/1/git/commits/head1",
        "/repositories/1/git/trees/tree1",
      ]);
      expect(
        requests
          .slice(4)
          .map((request) => request.path)
          .sort(),
      ).toEqual([
        "/repositories/1/git/blobs/blob1",
        "/repositories/1/git/blobs/blob2",
      ]);
      expect(requests.map((request) => request.authorization)).toEqual(
        Array(6).fill(token ? `Bearer ${token}` : undefined),
      );
      requests.length = 0;
    }

    const fallbackToken = credential === "account" ? accountToken : undefined;
    await submit.click();
    const alert = dialog.getByRole("alert");
    await expect(alert).toContainText("GitHub 404");
    await expectDownload(
      metadataPath,
      credential === "override" ? originalToken : fallbackToken,
    );
    await expect(page.locator(".workspace-list .workspace")).toHaveCount(0);

    metadataId = 2;
    await tokenInput.fill("");
    await submit.click();
    await expect(alert).toContainText("GitHub 404");
    await expectDownload("/repositories/1", fallbackToken);

    await address.fill(canonicalName);
    if (credential === "account") {
      canonicalName = "writer/latest-notes";
      await tokenInput.fill(originalToken);
      await submit.click();
      await expect(alert).toContainText("GitHub 404");
      await expectDownload("/repositories/1", originalToken);
      await tokenInput.fill("");
    }
    await tokenInput.fill(replacementToken);
    failBlob = false;
    await submit.click();
    await expect(
      page.getByRole("heading", {
        name: canonicalName.split("/")[1],
        exact: true,
      }),
    ).toBeVisible();
    await expectDownload("/repositories/1", replacementToken);
  });
}

test("requires explicit selection when a verified name matches another discovered repository", async ({
  page,
}) => {
  await mockGitHub(page);
  const requests: { path: string; authorization?: string }[] = [];
  await page.route(
    /https:\/\/api\.github\.com\/(repos|repositories)\//,
    async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      requests.push({ path, authorization: request.headers().authorization });
      if (path === "/repositories/1" || path === "/repositories/2")
        return route.fulfill({
          json: {
            id: path.endsWith("/1") ? 1 : 2,
            full_name: path.endsWith("/1")
              ? "writer/other"
              : "writer/renamed-other",
            default_branch: "main",
          },
        });
      if (path === "/repositories/1/git/ref/heads/main")
        return route.fulfill({ status: 404, json: {} });
      await route.fallback();
    },
  );

  await page.goto("/");
  await page
    .getByRole("button", { name: "GitHub account", exact: true })
    .click();
  await page
    .getByLabel("Personal access token", { exact: true })
    .fill("test-account-token");
  await page.getByRole("button", { name: "Connect account" }).click();
  await page.getByRole("button", { name: "Add your first repository" }).click();
  const dialog = page.getByRole("dialog");
  const address = dialog.getByLabel("Repository address");
  const token = dialog.getByLabel("Repository personal access token");
  const submit = dialog.getByRole("button", {
    name: "Add repository",
    exact: true,
  });
  const other = dialog.getByRole("button", { name: /^writer\/other Public/ });
  await dialog.getByRole("button", { name: "Load repositories" }).click();
  await other.click();
  await dialog.getByRole("button", { name: "writer/notes Private" }).click();
  await token.fill("test-notes-token");
  await submit.click();
  await expect(dialog.getByRole("alert")).toContainText("GitHub 404");
  expect(requests.splice(0)).toEqual([
    { path: "/repositories/1", authorization: "Bearer test-notes-token" },
    {
      path: "/repositories/1/git/ref/heads/main",
      authorization: "Bearer test-notes-token",
    },
  ]);

  await address.fill("writer/other");
  await expect(address).toHaveAccessibleDescription(
    /address has identified different repositories/,
  );
  await expect(other).toHaveAttribute("aria-pressed", "false");
  await expect(token).toHaveValue("test-notes-token");
  await expect(submit).toBeDisabled();
  await address.evaluate((input: HTMLInputElement) =>
    input.form!.requestSubmit(),
  );
  expect(requests).toEqual([]);
  await dialog.getByRole("button", { name: "Discard token" }).click();
  await expect(token).toHaveValue("");
  await expect(submit).toBeDisabled();
  await address.press("Enter");
  await address.evaluate((input: HTMLInputElement) =>
    input.form!.requestSubmit(),
  );
  expect(requests).toEqual([]);

  await other.click();
  await expect(other).toHaveAttribute("aria-pressed", "true");
  await token.fill("test-other-token");
  await submit.click();
  await expect(
    page.getByRole("heading", { name: "renamed-other" }),
  ).toBeVisible();
  expect(
    requests.map(({ path }) => path.split("/").slice(1, 3).join("/")),
  ).toEqual(Array(6).fill("repositories/2"));
  expect(requests.map(({ authorization }) => authorization)).toEqual(
    Array(6).fill("Bearer test-other-token"),
  );
});

test("keeps Add repository and its token draft open during a rejected download", async ({
  page,
}) => {
  let releaseDownload!: () => void;
  const pendingDownload = new Promise<void>((resolve) => {
    releaseDownload = resolve;
  });
  const rejectedToken = "test-rejected-token";
  await mockGitHub(page, true);
  await page.route(
    "https://api.github.com/repos/writer/notes",
    async (route) => {
      if (route.request().headers().authorization !== `Bearer ${rejectedToken}`)
        return route.fallback();
      await pendingDownload;
      await route.fulfill({ status: 404, json: { message: rejectedToken } });
    },
  );

  await page.goto("/");
  await page.getByRole("button", { name: "Add your first repository" }).click();
  const dialog = page.getByRole("dialog");
  const tokenInput = dialog.getByLabel("Repository personal access token");
  const connect = dialog.getByRole("button", {
    name: "Connect an account to find private repositories",
  });
  const submit = dialog.getByRole("button", {
    name: "Add repository",
    exact: true,
  });
  await dialog.getByLabel("Repository address").fill("writer/notes");
  await tokenInput.fill(rejectedToken);
  await expect(connect).toBeEnabled();
  await submit.click();
  try {
    await expect(connect).toBeDisabled();
    await expect(dialog).toHaveAccessibleName("Add a repository");
  } finally {
    releaseDownload();
  }
  const alert = dialog.getByRole("alert");
  await expect(alert).toContainText("GitHub 404");
  await expect(alert).not.toContainText(rejectedToken);
  await expect(tokenInput).toHaveValue(rejectedToken);
  await expect(connect).toBeEnabled();
  await tokenInput.fill("test-token-not-real");
  await submit.click();
  await expect(page.getByRole("button", { name: /README.md/ })).toBeVisible();
});

test("keeps private notes and pending edits offline after repository tokens are cleared by reload", async ({
  page,
  context,
}) => {
  const writes = await mockGitHub(page, true, "writer/notes.git");
  await page.goto("/");
  await page.getByRole("button", { name: "Add your first repository" }).click();
  const address = page.getByLabel("Repository address");
  await address.fill("writer/notes.git");
  const tokenInput = page.getByLabel("Repository personal access token");
  await tokenInput.fill("test-token-not-real");
  const submit = page
    .getByRole("dialog")
    .getByRole("button", { name: "Add repository", exact: true });
  await address.fill("writer/notes");
  await expect(submit).toBeDisabled();
  await expect(tokenInput).not.toBeEditable();
  await address.fill("writer/notes.git");
  await tokenInput.fill("");
  await tokenInput.fill("test-token-not-real");
  await address.fill("https://github.com/writer/notes.git.git");
  await submit.click();
  await expect(page.getByRole("button", { name: /README.md/ })).toBeVisible();
  await page.getByRole("button", { name: /README.md/ }).click();
  await page.getByRole("button", { name: "Source", exact: true }).click();
  await page.getByLabel("Markdown source").fill("# Synced without an account");
  await page.getByRole("button", { name: "Sync changes", exact: true }).click();
  await page.getByLabel("Author name").fill("Writer");
  await page.getByLabel("Author email").fill("writer@example.com");
  await page.getByRole("button", { name: "Commit and sync" }).click();
  await expect(page.getByText("Synced 1 note to GitHub.")).toBeVisible();
  expect(writes.map(({ method }) => method)).toEqual(["POST", "POST", "PATCH"]);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  const persisted = await page.evaluate(async () => {
    const workspaces = await new Promise<unknown[]>((resolve, reject) => {
      const open = indexedDB.open("gitnote-web");
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const transaction = db.transaction("workspaces");
        const read = transaction.objectStore("workspaces").getAll();
        transaction.oncomplete = () => {
          db.close();
          resolve(read.result);
        };
        transaction.onerror = () => reject(transaction.error);
      };
    });
    const cachedURLs = await Promise.all(
      (await caches.keys()).map(async (name) =>
        (await (await caches.open(name)).keys()).map((request) => request.url),
      ),
    );
    return JSON.stringify({
      workspaces,
      localStorage,
      sessionStorage,
      cachedURLs,
    });
  });
  expect(persisted).toContain("Synced without an account");
  expect(persisted).not.toContain("test-token-not-real");
  expect(persisted).not.toContain("api.github.com");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export local notes" }).click();
  const exported = await readFile(await (await download).path(), "utf8");
  expect(exported).toContain("Synced without an account");
  expect(exported).not.toContain("test-token-not-real");
  await page.reload();
  await expect(page.getByRole("button", { name: /README.md/ })).toBeVisible();
  await page.emulateMedia({ colorScheme: "dark" });
  await context.setOffline(true);
  const githubRequests: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).hostname === "api.github.com")
      githubRequests.push(request.url());
  });
  await page.reload();
  await expect(page.getByText("Offline · keep writing")).toBeVisible();
  const root = page.locator("html");
  await expect(root).toHaveCSS("background-color", "rgb(25, 22, 31)");
  await page.getByLabel("Appearance").selectOption("light");
  await expect(page.getByText("Make room for a thought.")).toHaveCount(0);
  const emptyEditor = page.locator(".no-note");
  await expect(
    emptyEditor.getByText("Open a note, or start something new."),
  ).toBeVisible();
  await emptyEditor.getByRole("button", { name: "New note" }).click();
  await page.getByLabel("Note path").fill("Offline idea");
  await page.getByRole("button", { name: "Create note", exact: true }).click();
  await expect(page.locator(".editor-heading")).toContainText(
    "Offline idea.md",
  );
  await page.getByRole("button", { name: /README.md/ }).click();
  const editor = page.getByRole("textbox", { name: "Note content" });
  await expect(editor).toContainText("Synced without an account");
  await editor.click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.insertText(" Written offline.");
  const ideasFolder = page.getByRole("button", { name: /^ideas\b/ });
  const advancedNote = page.getByRole("button", { name: /^advanced\.md/ });
  await ideasFolder.click();
  await advancedNote.click();
  const source = page.getByLabel("Markdown source");
  await expect(source).toHaveValue(
    "---\ntitle: Metadata\n---\n\n# Advanced note\n",
  );
  const offlineMarkdown =
    "---\ntitle: Metadata\n---\n\n# Edited in Source\n\n**Offline**\n";
  await source.fill(offlineMarkdown);
  await page.getByRole("button", { name: "Hide sidebar" }).click();
  await expect(page.getByText("Saved on this device")).toBeVisible();
  await page.reload();
  const showSidebar = page.getByRole("button", { name: "Show sidebar" });
  await expect(showSidebar).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator("aside.sidebar")).toBeHidden();
  await showSidebar.click();
  await expect(
    page.getByRole("button", { name: "GitHub account", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Changes 3" })).toBeVisible();
  await page
    .getByRole("button", { name: "Repository settings", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Set token", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Close dialog" }).click();
  await expect(root).toHaveCSS("background-color", "rgb(250, 250, 249)");
  await expect(page.getByLabel("Appearance")).toHaveValue("light");
  await page.getByRole("button", { name: /README.md/ }).click();
  await expect(editor).toContainText("Written offline.");
  await expect(
    page.getByText("Uncommitted changes", { exact: true }),
  ).toBeVisible();
  await ideasFolder.click();
  await advancedNote.click();
  await expect(source).toHaveValue(offlineMarkdown);
  await expect(advancedNote.getByLabel("Uncommitted changes")).toBeVisible();
  await expect(
    page.getByRole("button", { name: /^Sync changes/ }),
  ).toBeDisabled();
  expect(githubRequests).toEqual([]);
});

test.describe("compact repository header", () => {
  test.use({ hasTouch: true });

  test("fits long names on one row and reveals them without native popovers", async ({
    page,
    context,
  }) => {
    const name = "long-repository-name-".repeat(4) + "notes";
    const branch = "long-default-branch-".repeat(7) + "main";
    await page.addInitScript(() => {
      Reflect.deleteProperty(HTMLElement.prototype, "popover");
      Reflect.deleteProperty(HTMLElement.prototype, "showPopover");
      Reflect.deleteProperty(HTMLElement.prototype, "hidePopover");
      Reflect.deleteProperty(HTMLElement.prototype, "togglePopover");
      Reflect.deleteProperty(
        HTMLButtonElement.prototype,
        "popoverTargetElement",
      );
      Reflect.deleteProperty(
        HTMLButtonElement.prototype,
        "popoverTargetAction",
      );
    });
    await mockGitHub(page, false, `writer/${name}`, branch);
    await addRepository(page, `writer/${name}`);
    const header = page.locator("main > header");
    expect(
      await page.evaluate(() => "showPopover" in HTMLElement.prototype),
    ).toBe(false);

    for (const width of [1280, 320]) {
      await page.setViewportSize({ width, height: 840 });
      await expect(header).toHaveCount(1);
      expect((await header.boundingBox())!.height).toBeLessThan(90);
      await expect(
        page.getByText(/^Your Personal Knowledge Space$/i),
      ).toHaveCount(0);
      await expect(page.getByRole("dialog")).toHaveCount(0);
      expect(
        await header.getByRole("button").evaluateAll((buttons) => {
          const boxes = buttons.map((button) => button.getBoundingClientRect());
          return boxes.every(
            (box, index) =>
              box.top === boxes[0].top &&
              box.right <= innerWidth &&
              (index === 0 || boxes[index - 1].right <= box.left),
          );
        }),
      ).toBe(true);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBe(width);
    }

    const branchName = header.getByRole("button", {
      name: `Branch: ${branch}`,
    });
    for (const [trigger, kind, value] of [
      [
        header.getByRole("button", {
          name: "Repository settings",
          exact: true,
        }),
        "Repository settings",
        `writer/${name}`,
      ],
      [branchName, "Branch", branch],
    ] as const) {
      const dialog = page.getByRole("dialog", { name: kind, exact: true });
      await page.keyboard.press("Tab");
      await trigger.focus();
      await expect(trigger).toHaveCSS("outline-style", "solid");
      await page.keyboard.press("Enter");
      await expect(dialog.getByText(value, { exact: true })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(trigger).toBeFocused();

      await trigger.tap();
      await expect(dialog.getByText(value, { exact: true })).toBeVisible();
      await dialog.getByRole("button", { name: "Close dialog" }).tap();
      await expect(dialog).toHaveCount(0);
    }

    const notes = header.getByRole("button", { name: "Notes 2" });
    const changes = header.getByRole("button", { name: "Changes 0" });
    await expect(notes).toHaveAttribute("aria-pressed", "true");
    await changes.tap();
    await expect(changes).toHaveAttribute("aria-pressed", "true");
    await notes.tap();
    await expect(notes).toHaveAttribute("aria-pressed", "true");
    const sync = header.getByRole("button", { name: "Sync changes" });
    await expect(sync).toBeDisabled();

    const download = page.waitForEvent("download");
    await header.getByRole("button", { name: "Export local notes" }).tap();
    expect((await download).suggestedFilename()).toBe(
      `writer-${name}-notes.json`,
    );

    await page.getByRole("button", { name: /README.md/ }).tap();
    await page.getByRole("button", { name: "Source", exact: true }).tap();
    await page.getByLabel("Markdown source").fill("# Pending edit");
    await expect(sync).toBeEnabled();
    await branchName.focus();
    await page.keyboard.press("Tab");
    await expect(sync).toBeFocused();
    await expect(sync).toHaveCSS("outline-style", "solid");
    await expect(sync).toHaveCSS("outline-color", "rgb(255, 255, 255)");
    await page.keyboard.press("Enter");
    await expect(
      page.getByRole("dialog", { name: "Sync changes" }),
    ).toBeVisible();
    await page.keyboard.press("Escape");

    await context.setOffline(true);
    await expect(sync).toBeDisabled();
    await header.getByRole("button", { name: "Repository settings" }).tap();
    await expect(page.getByRole("button", { name: "Set token" })).toBeVisible();
  });
});

test("mobile navigation and removal confirmation work without horizontal overflow", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockGitHub(page);
  await addRepository(page);
  await page.getByRole("button", { name: /README.md/ }).click();
  await expect(
    page.getByRole("textbox", { name: "Note content" }),
  ).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("mobile.png"),
    fullPage: true,
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.getByRole("button", { name: "Back to notes" }).click();
  await expect(page.getByLabel("Search this folder")).toBeVisible();
  await page.getByRole("button", { name: "Repository settings" }).click();
  const settings = page.getByRole("dialog", { name: "Repository settings" });
  await expect(settings).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("mobile-repository-settings.png"),
  });
  await settings.getByRole("button", { name: "Close dialog" }).click();
  await expect(page.getByText("Make room for a thought.")).toHaveCount(0);
  const emptyEditor = page.locator(".no-note");
  await expect(
    emptyEditor.getByText("Open a note, or start something new."),
  ).toBeVisible();
  await emptyEditor.getByRole("button", { name: "New note" }).click();
  await expect(page.getByLabel("Note path")).toBeVisible();
  await page.getByRole("button", { name: "Close dialog" }).click();
  await page
    .getByRole("button", { name: "Remove local copy", exact: true })
    .click();
  await page.getByRole("button", { name: "Keep local copy" }).click();
  await expect(
    page.getByRole("heading", { name: "notes", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Remove local copy", exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Remove local copy", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Add your first repository" }),
  ).toBeVisible();
  await expect(page.getByText(/^Your Personal Knowledge Space$/i)).toHaveCount(
    0,
  );
});

test("refuses a changed remote branch and keeps edits available for export", async ({
  page,
}) => {
  await mockGitHub(page);
  await addRepository(page);
  await page.getByRole("button", { name: /GitHub account/ }).click();
  await page.getByLabel("Personal access token").fill("test-token-not-real");
  await page
    .getByRole("button", { name: "Connect account", exact: true })
    .click();
  await page.getByRole("button", { name: /README.md/ }).click();
  await page.getByRole("button", { name: "Source", exact: true }).click();
  await page.getByLabel("Markdown source").fill("# Keep my edits");
  await page.route("**/git/ref/heads/main", (route) =>
    route.fulfill({ json: { object: { sha: "someone-elses-commit" } } }),
  );
  await page.getByRole("button", { name: /^Sync changes/ }).click();
  await page.getByRole("button", { name: "Commit and sync" }).click();
  await expect(page.getByRole("alert")).toContainText(
    "remote branch has changed",
  );
  await page.getByRole("button", { name: "Close dialog" }).click();
  await expect(page.getByLabel("Markdown source")).toHaveValue(
    "# Keep my edits",
  );
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download Markdown" }).click();
  expect((await download).suggestedFilename()).toBe("README.md");
  await page.reload();
  await page.getByRole("button", { name: /README.md/ }).click();
  await expect(
    page.getByRole("textbox", { name: "Note content" }),
  ).toContainText("Keep my edits");
});

test("reports failed persistence without claiming edits were saved", async ({
  page,
}) => {
  await mockGitHub(page);
  await addRepository(page);
  await page.evaluate(() => {
    IDBObjectStore.prototype.put = function () {
      throw new DOMException("Storage full", "QuotaExceededError");
    };
  });
  await page.getByRole("button", { name: /README.md/ }).click();
  await page.getByRole("button", { name: "Source", exact: true }).click();
  await page.getByLabel("Markdown source").fill("# Still in memory");
  await expect(page.getByRole("alert")).toContainText("Could not save");
  await page.getByRole("button", { name: "Hide sidebar" }).click();
  await page.getByRole("button", { name: "Show sidebar" }).click();
  await expect(page.getByRole("alert")).toContainText("Could not save");
  await expect(page.getByText("Not saved — export your notes")).toBeVisible();
  await expect(page.getByLabel("Markdown source")).toHaveValue(
    "# Still in memory",
  );
});

test("keeps the export warning when Add cannot save verified address reuse", async ({
  page,
}) => {
  await mockGitHub(page);
  await addRepository(page);
  await page.route("https://api.github.com/repos/writer/notes", (route) =>
    route.fulfill({
      json: { id: 2, full_name: "Writer/Notes", default_branch: "main" },
    }),
  );
  await page.evaluate(() => {
    IDBObjectStore.prototype.put = function () {
      throw new DOMException("Storage full", "QuotaExceededError");
    };
  });
  await page.getByRole("button", { name: /README.md/ }).click();
  await page.getByRole("button", { name: "Source", exact: true }).click();
  const edit = "# Still in memory";
  await page.getByLabel("Markdown source").fill(edit);
  await expect(page.getByText("Not saved — export your notes")).toBeVisible();

  await page.getByLabel("Add repository", { exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Repository address").fill("writer/notes");
  await dialog.getByRole("button", { name: "Add repository" }).click();
  await expect(dialog.getByRole("alert")).toContainText(
    "Could not save the verified repository address. Download or export any unsaved edits before closing or reloading this tab.",
  );
  await dialog.getByRole("button", { name: "Close dialog" }).click();
  await expect(page.getByLabel("Markdown source")).toHaveValue(edit);
  await expect(page.getByText("Not saved — export your notes")).toBeVisible();
});

test("prevents a second tab from overwriting the working copy", async ({
  page,
  context,
}) => {
  await mockGitHub(page);
  await addRepository(page);
  const second = await context.newPage();
  await second.goto("/");
  await expect(second.getByRole("alert")).toContainText("open in another tab");
  await expect(
    second.getByRole("button", { name: "Add your first repository" }),
  ).toBeDisabled();
  await page.close();
  await second.reload();
  await expect(
    second.getByRole("heading", { name: "notes", exact: true }),
  ).toBeVisible();
});

for (const mobile of [false, true]) {
  test(`appearance follows System and persists overrides on ${mobile ? "mobile" : "desktop"}`, async ({
    page,
  }) => {
    if (mobile) await page.setViewportSize({ width: 320, height: 720 });
    const root = page.locator("html");
    const appearance = page.getByLabel("Appearance");

    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto("/");
      await expect(appearance).toBeVisible();
      await expect(appearance).toBeInViewport({ ratio: 1 });
      await expect(
        page.getByRole("button", { name: "GitHub account", exact: true }),
      ).toBeInViewport({ ratio: 1 });
      await expect(appearance).toHaveValue("system");
      await expect(root).toHaveCSS(
        "background-color",
        scheme === "light" ? "rgb(250, 250, 249)" : "rgb(25, 22, 31)",
      );
      expect(await root.evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(
        await root.evaluate((el) => el.clientWidth),
      );
    }

    await appearance.selectOption("light");
    await expect(root).toHaveCSS("color-scheme", "light");
    await page.reload();
    await expect(appearance).toHaveValue("light");
    await expect(root).toHaveCSS("background-color", "rgb(250, 250, 249)");
    await appearance.selectOption("dark");
    await page.emulateMedia({ colorScheme: "light" });
    await expect(root).toHaveCSS("background-color", "rgb(25, 22, 31)");
    await appearance.selectOption("system");
    await expect(root).toHaveCSS("background-color", "rgb(250, 250, 249)");
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(root).toHaveCSS("background-color", "rgb(25, 22, 31)");
  });
}

test("live System changes preserve dialog input, editor selections, and a private repository session", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  const writes = await mockGitHub(page, true);
  await page.goto("/");
  const root = page.locator("html");
  await page.getByRole("button", { name: /GitHub account/ }).click();
  const token = page.getByLabel("Personal access token");
  await token.fill("test-token-not-real");
  await page.emulateMedia({ colorScheme: "dark" });
  const dialog = page.getByRole("dialog");
  await expect(dialog).toHaveCSS("background-color", "rgb(39, 34, 48)");
  expect(
    await dialog.evaluate(
      (el) => getComputedStyle(el, "::backdrop").backgroundColor,
    ),
  ).toBe("rgba(8, 6, 13, 0.76)");
  await expect(token).toBeFocused();
  await expect(token).toHaveValue("test-token-not-real");
  await page
    .getByRole("button", { name: "Connect account", exact: true })
    .click();
  await expect(page.getByText("Connected as writer.")).toBeVisible();
  await downloadRepository(page);

  await page.getByRole("button", { name: /README.md/ }).click();
  const rich = page.getByRole("textbox", { name: "Note content" });
  await rich.press("ControlOrMeta+End");
  await page.keyboard.type(" Theme edit");
  await rich.press("Shift+ArrowLeft");
  const selection = () =>
    page.evaluate(() => window.getSelection()?.toString());
  expect(await selection()).toBe("t");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(root).toHaveCSS("background-color", "rgb(250, 250, 249)");
  await expect(rich).toBeFocused();
  expect(await selection()).toBe("t");

  await page.getByRole("button", { name: "Source", exact: true }).click();
  const source = page.getByLabel("Markdown source");
  await expect(source).toHaveValue(/Theme edit/);
  await source.focus();
  await source.evaluate((el: HTMLTextAreaElement) =>
    el.setSelectionRange(2, 8),
  );
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(source).toHaveCSS("background-color", "rgb(39, 34, 48)");
  await expect(source).toBeFocused();
  expect(
    await source.evaluate((el: HTMLTextAreaElement) => [
      el.selectionStart,
      el.selectionEnd,
    ]),
  ).toEqual([2, 8]);

  await expect(
    page.getByRole("button", { name: "GitHub account: writer" }),
  ).toBeVisible();
  await expect(page.getByText("Saved on this device")).toBeVisible();
  await page.reload();
  const account = page.getByRole("button", {
    name: "GitHub account",
    exact: true,
  });
  const sync = page.getByRole("button", { name: "Sync changes", exact: true });
  const commit = page.getByRole("button", { name: "Commit and sync" });
  const verifySignedOut = async () => {
    await expect(account).toBeVisible();
    await page.getByRole("button", { name: /^Notes \d+$/ }).click();
    await page.getByRole("button", { name: /README.md/ }).click();
    await expect(rich).toContainText("Theme edit");
    await page.getByRole("button", { name: /^Changes/ }).click();
    await expect(page.getByText("1 changed file waiting")).toBeVisible();
    await page.locator("summary").press("Space");
    await expect(page.locator(".diff")).toContainText("Theme edit");
    await sync.click();
    await expect(
      page.getByText(
        "Set a repository token or connect your GitHub account before syncing.",
      ),
    ).toBeVisible();
    await expect(commit).toBeDisabled();
    await page.getByRole("button", { name: "Open account" }).click();
    await expect(token).toHaveValue("");
  };

  await verifySignedOut();
  await token.fill("test-token-not-real");
  await page
    .getByRole("button", { name: "Connect account", exact: true })
    .click();
  const connectedAccount = page.getByRole("button", {
    name: "GitHub account: writer",
  });
  await expect(connectedAccount).toBeVisible();
  await sync.click();
  await expect(commit).toBeEnabled();
  await dialog.getByRole("button", { name: "Close dialog" }).click();
  await connectedAccount.click();
  await page.getByRole("button", { name: "Disconnect GitHub" }).click();
  await verifySignedOut();
  expect(writes).toEqual([]);
});

test("manual appearance changes keep native select focus and preserve editor selections", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await mockGitHub(page);
  await addRepository(page);
  await page.getByRole("button", { name: /README.md/ }).click();
  const appearance = page.getByLabel("Appearance");
  const rich = page.getByRole("textbox", { name: "Note content" });
  const source = page.getByLabel("Markdown source");
  const root = page.locator("html");
  const paragraph = rich.getByText("Start writing here.", { exact: true });
  await paragraph.click();
  await paragraph.evaluate((el) => {
    const text = el.firstChild!;
    const end = text.textContent!.length;
    getSelection()?.setBaseAndExtent(text, end - 1, text, end);
  });
  expect(await page.evaluate(() => getSelection()?.toString())).toBe(".");
  await appearance.focus();
  await expect(appearance).toBeFocused();
  await page.keyboard.press("d");
  await expect(root).toHaveAttribute("data-appearance", "dark");
  await expect(appearance).toBeFocused();
  await rich.focus();
  await expect
    .poll(() => page.evaluate(() => getSelection()?.toString()))
    .toBe(".");
  await page.keyboard.type("!");
  await expect(rich).toContainText("Start writing here!");

  await page.getByRole("button", { name: "Source", exact: true }).click();
  await source.press("ControlOrMeta+Home");
  await source.press("Shift+ArrowRight");
  const selection = () =>
    source.evaluate((el: HTMLTextAreaElement) => [
      el.selectionStart,
      el.selectionEnd,
    ]);
  const markdown = await source.inputValue();
  expect(await selection()).toEqual([0, 1]);
  await appearance.focus();
  await expect(appearance).toBeFocused();
  await page.keyboard.press("l");
  await expect(root).toHaveAttribute("data-appearance", "light");
  await expect(appearance).toBeFocused();
  expect(await selection()).toEqual([0, 1]);
  await expect(source).toHaveValue(markdown);
  await source.focus();
  await page.keyboard.type("?");
  await expect(source).toHaveValue(`?${markdown.slice(1)}`);
});

function contrast(first: string, second: string) {
  function luminance(color: string) {
    const channels = color.match(/\d+/g)!.slice(0, 3).map(Number);
    return channels.reduce((sum, channel, index) => {
      const srgb = channel / 255;
      const linear =
        srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
      return sum + linear * [0.2126, 0.7152, 0.0722][index];
    }, 0);
  }
  const a = luminance(first) + 0.05;
  const b = luminance(second) + 0.05;
  return Math.max(a, b) / Math.min(a, b);
}

async function expectContrast(
  locator: Locator,
  property = "color",
  minimum = 4.5,
  pseudo?: string,
  backgroundElement?: "parentElement",
) {
  const { foreground, background } = await locator.evaluate(
    (element, { property, pseudo, backgroundElement }) => {
      const foreground = getComputedStyle(element, pseudo).getPropertyValue(
        property,
      );
      let surface = backgroundElement ? element[backgroundElement] : element;
      while (surface) {
        const background = getComputedStyle(surface).backgroundColor;
        if (background.startsWith("rgb(")) return { foreground, background };
        surface = surface.parentElement;
      }
      throw new Error("No opaque background");
    },
    { property, pseudo, backgroundElement },
  );
  expect(
    contrast(foreground, background),
    `${locator}: ${foreground} on ${background}`,
  ).toBeGreaterThanOrEqual(minimum);
}

async function expectKeyboardFocus(locator: Locator) {
  await locator.focus();
  await locator.page().keyboard.press("Shift+Tab");
  await locator.page().keyboard.press("Tab");
  await expect(locator).toBeFocused();
  await expect(locator).toHaveCSS("outline-style", "solid");
  await expectContrast(locator, "outline-color", 3);
}

async function expectHover(locator: Locator) {
  await expect(locator).toBeEnabled();
  await locator.hover();
  await expect(locator).toHaveCSS("outline-style", "dashed");
  await expectContrast(locator, "outline-color", 3);
}

for (const mobile of [false, true]) {
  test(`appearance contrast and keyboard focus in populated ${mobile ? "mobile" : "desktop"} views`, async ({
    page,
  }) => {
    if (mobile) await page.setViewportSize({ width: 320, height: 720 });
    await mockGitHub(page);
    await addRepository(page);
    const appearance = page.getByLabel("Appearance");
    const workspace = page.locator(".workspace.active");
    const search = page.getByLabel("Search this folder");
    const note = page.getByRole("button", { name: /README.md/ });
    const write = page.getByRole("button", { name: "Write", exact: true });
    const source = page.getByRole("button", { name: "Source", exact: true });
    const editor = page.getByRole("textbox", { name: "Note content" });
    const changes = page.getByRole("button", { name: /^Changes/ });

    await page
      .getByRole("button", { name: "New note", exact: true })
      .first()
      .click();
    await page.getByLabel("Note path").fill("appearance");
    await page
      .getByRole("button", { name: "Create note", exact: true })
      .click();
    await expect(page.locator(".editor-heading")).toContainText(
      "appearance.md",
    );
    if (mobile)
      await page.getByRole("button", { name: "Back to notes" }).click();

    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await expect(appearance).toHaveCSS("color-scheme", scheme);
      await expectContrast(appearance);
      await expectContrast(appearance, "border-top-color", 3);
      await expectHover(appearance);
      const selectedBackground = await workspace.evaluate(
        (element) => getComputedStyle(element).backgroundColor,
      );
      await expectHover(workspace);
      await expect(workspace).toHaveCSS("background-color", selectedBackground);
      await expectKeyboardFocus(workspace);
      await expectContrast(workspace.locator("strong"));
      await search.focus();
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Tab");
      await expect(search).toBeFocused();
      await expect(page.locator(".search")).toHaveCSS("outline-style", "solid");
      await expectContrast(page.locator(".search"), "outline-color", 3);
      await expectContrast(search, "color", 4.5, "::placeholder");
      await expectKeyboardFocus(note);
      await note.click();
      await expectKeyboardFocus(write);
      await expectKeyboardFocus(source);
      const bold = page.getByRole("button", { name: "Bold" });
      await expectHover(bold);
      await expectKeyboardFocus(bold);
      await expectContrast(editor);
      await source.click();
      const markdown = page.getByLabel("Markdown source");
      await expectContrast(markdown);
      await markdown.fill("# Updated note\n\n[GitNote](https://example.com)\n");
      await write.click();
      const link = editor.getByRole("link", { name: "GitNote" });
      await expect(link).toHaveCSS("text-decoration-line", "underline");
      await expectContrast(link);
      expect(
        await editor.evaluate((el) => el.getBoundingClientRect().right),
      ).toBeLessThanOrEqual(
        await page.locator("html").evaluate((el) => el.clientWidth),
      );

      await page.getByRole("button", { name: /GitHub account/ }).click();
      const dialog = page.getByRole("dialog");
      const token = page.getByLabel("Personal access token");
      await expect(token).toHaveCSS("color-scheme", scheme);
      await expectKeyboardFocus(token);
      await expectContrast(dialog);
      await expectContrast(token, "color", 4.5, "::placeholder");
      await page.keyboard.press("Shift+Tab");
      const close = dialog.getByRole("button", { name: "Close dialog" });
      await expect(close).toBeFocused();
      await expect(close).toHaveCSS("outline-style", "solid");
      await expectContrast(close, "outline-color", 3);
      await page.keyboard.press("Escape");

      await changes.click();
      const row = page.locator("summary").filter({ hasText: "README.md" });
      const chevron = row.locator(".change-chevron");
      await expect(chevron).toBeVisible();
      await expect(chevron).toHaveCSS("transform", "none");
      await expectContrast(chevron, "stroke", 3);
      await expectHover(row);
      await expectContrast(chevron, "stroke", 3);
      await expectKeyboardFocus(row);
      await row.press("Space");
      await expect(chevron).toHaveCSS("transform", "matrix(0, 1, -1, 0, 0, 0)");
      await expectContrast(row.getByText("Modified", { exact: true }));
      await expectContrast(row.locator(".change-kind"));
      const added = page
        .locator("summary")
        .filter({ hasText: "appearance.md" });
      await expectContrast(added.getByText("Added", { exact: true }));
      await expectContrast(added.locator(".change-kind"));
      const diff = row.locator("..").locator(".diff");
      await expect(diff).toBeVisible();
      for (const panel of await diff.locator("h3, pre").all()) {
        await expectContrast(panel);
      }
      await row.press("Space");
      await expect(diff).toBeHidden();
      await expect(chevron).toHaveCSS("transform", "none");
      expect(
        await page.locator("html").evaluate((el) => el.scrollWidth),
      ).toBeLessThanOrEqual(
        await page.locator("html").evaluate((el) => el.clientWidth),
      );
      await page.getByRole("button", { name: /^Notes \d+$/ }).click();
      if (mobile && (await editor.isVisible())) {
        await page.getByRole("button", { name: "Back to notes" }).click();
      }
    }
  });
}

for (const mode of ["Rich text", "Source"] as const) {
  test(`selected rows and the ${mode} editor visibly disable during a request in both palettes`, async ({
    page,
  }) => {
    await mockGitHub(page);
    await addRepository(page);
    const sync = page.getByRole("button", { name: /Sync changes/ });
    await expect(sync).toBeDisabled();
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await expect(sync).toHaveCSS("color-scheme", scheme);
      await sync.hover();
      await expect(sync.and(page.locator(":hover"))).toBeVisible();
      await expect(sync).not.toHaveCSS("outline-style", "dashed");
      await expectContrast(sync);
    }
    const workspace = page.locator(".workspace.active");
    const note = page.getByRole("button", { name: /README.md/ });
    await note.click();
    const rich = page.getByRole("textbox", { name: "Note content" });
    const source = page.getByLabel("Markdown source");
    const editor = mode === "Source" ? source : rich;
    await rich.fill("Pending change");
    if (mode === "Source")
      await page.getByRole("button", { name: "Source", exact: true }).click();
    const modes = page.locator(".segmented button");
    const selectedMode = modes.and(page.locator('[aria-pressed="true"]'));
    const inactiveMode = modes.and(page.locator('[aria-pressed="false"]'));
    const dot = note.locator(".dirty-dot");
    await expect(dot).toBeVisible();

    let finishRequest!: () => void;
    const pendingRequest = new Promise<void>((resolve) => {
      finishRequest = resolve;
    });
    await page.route("https://api.github.com/user", async (route) => {
      await pendingRequest;
      await route.fallback();
    });
    const background = (row: Locator) =>
      row.evaluate((element) => getComputedStyle(element).backgroundColor);
    const enabled = [];
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      enabled.push({
        scheme,
        workspace: await background(workspace),
        note: await background(note),
        editor: await background(editor),
      });
      await expectContrast(
        dot,
        "background-color",
        3,
        undefined,
        "parentElement",
      );
    }

    await page
      .getByRole("button", { name: "GitHub account", exact: true })
      .click();
    await page.getByLabel("Personal access token").fill("test-token-not-real");
    await page
      .getByRole("button", { name: "Connect account", exact: true })
      .click();
    try {
      await expect(workspace).toBeDisabled();
      await expect(note).toBeDisabled();
      await expect(selectedMode).toBeDisabled();
      await expect(inactiveMode).toBeDisabled();
      if (mode === "Source") await expect(source).toBeDisabled();
      else await expect(rich).toHaveAttribute("contenteditable", "false");
      for (const colors of enabled) {
        await page.emulateMedia({ colorScheme: colors.scheme });
        await expect(workspace).not.toHaveCSS(
          "background-color",
          colors.workspace,
        );
        await expect(note).not.toHaveCSS("background-color", colors.note);
        await expect(editor).not.toHaveCSS("background-color", colors.editor);
        await expect(editor).toHaveCSS("outline-style", "dashed");
        await expectContrast(editor, "outline-color", 3);
        await expectContrast(editor);
        await expect(selectedMode).toHaveCSS("outline-style", "solid");
        await expect(selectedMode).toHaveCSS("outline-offset", "-2px");
        await expectContrast(selectedMode, "outline-color", 3);
        await expect(inactiveMode).toHaveCSS("outline-style", "none");
        for (const row of [workspace, note]) {
          await expect(row).toHaveCSS("outline-style", "dashed");
          await expectContrast(row, "outline-color", 3);
        }
        await expectContrast(note.locator("span").first());
        await expectContrast(
          dot,
          "background-color",
          3,
          undefined,
          "parentElement",
        );
      }
    } finally {
      finishRequest();
    }
    await expect(note).toBeEnabled();
    await expect(editor).toBeEditable();
  });
}
