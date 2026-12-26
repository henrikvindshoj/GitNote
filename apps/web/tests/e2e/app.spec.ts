import { readFile } from "node:fs/promises";
import {
  test,
  expect,
  type BrowserContext,
  type Locator,
  type Page,
} from "@playwright/test";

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
    if (path === `/repos/${repository}` || path === "/repositories/1")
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

async function setRepositoryToken(page: Page, token = "test-token-not-real") {
  await page
    .getByRole("button", { name: "Repository settings", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "Repository settings" });
  await dialog.getByLabel("Repository personal access token").fill(token);
  await dialog.getByRole("button", { name: /^(Set|Replace) token$/ }).click();
  await expect(dialog).toHaveCount(0);
}

async function fillAuthor(page: Page) {
  const dialog = page.getByRole("dialog", { name: "Sync changes" });
  await dialog.getByLabel("Author name").fill("Writer");
  await dialog.getByLabel("Author email").fill("writer@example.com");
}

function savedToken(page: Page, id: string) {
  return page.evaluate(
    (key) => localStorage.getItem(key),
    `git-note-repository-token:${id}`,
  );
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
  const appearance = sidebar.getByLabel("Appearance");
  const addFirstRepository = page.getByRole("button", {
    name: "Add your first repository",
  });

  await expect(toggle).toHaveAccessibleName("Hide sidebar");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(appearance).toBeEnabled();
  await appearance.focus();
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
  await expect(appearance).toBeVisible();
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
  await expect(page.getByLabel("Search notes")).toBeVisible();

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
  const journal = page.locator(".folder-row", { hasText: "journal" });
  const year = page.locator(".folder-row", { hasText: "2026" });
  await expect(journal).toHaveAttribute("aria-expanded", "true");
  await expect(year).toHaveAttribute("aria-expanded", "true");
  await year.click();
  await expect(year).toHaveAttribute("aria-current", "true");
  await expect(year).toHaveAttribute("aria-expanded", "false");
  await page
    .getByRole("button", { name: "New note", exact: true })
    .first()
    .click();
  await expect(page.getByRole("dialog")).toContainText(
    "Create in journal/2026",
  );
  await page.getByLabel("Note path").fill("September");
  await page.getByRole("button", { name: "Create note", exact: true }).click();
  await expect(page.locator(".editor-heading")).toContainText(
    "journal/2026/September.md",
  );
  await expect(journal).toHaveAttribute("aria-expanded", "true");
  await expect(year).toHaveAttribute("aria-expanded", "true");
  const september = page.locator(".file-row", { hasText: "September.md" });
  await expect(september).toHaveClass(/active/);
  await expect(september).toHaveCSS("padding-left", "44px");
  await page.getByLabel("Search notes").fill("absent");
  await expect(page.getByText("No matching notes")).toBeVisible();
  await page.getByLabel("Search notes").fill("");
  await page.locator(".folder-row", { hasText: "ideas" }).click();
  await page.getByRole("button", { name: /advanced.md/ }).click();
  await expect(page.locator(".editor-heading")).toContainText(
    "ideas/advanced.md",
  );
  await expect(journal).toHaveAttribute("aria-expanded", "true");
  await expect(year).toHaveAttribute("aria-expanded", "true");
  await expect(september).toBeVisible();
  await page.getByLabel("Appearance").selectOption("dark");
  await expect(page.getByLabel("Markdown source")).toHaveValue(
    "---\ntitle: Metadata\n---\n\n# Advanced note\n",
  );
  await expect(
    page.getByRole("button", { name: "Write", exact: true }),
  ).toBeDisabled();
});

test("deletes only empty folders and lets them be created again", async ({
  page,
}) => {
  await mockGitHub(page);
  await addRepository(page);
  const target = page.locator('.folder-row[aria-current="true"]');
  const deleteFolder = page.getByRole("button", { name: "Delete folder" });
  const folderRow = (name: string) =>
    page.locator(".folder-row").filter({ hasText: name });
  const createFolder = async (path: string) => {
    await page.getByRole("button", { name: "New folder", exact: true }).click();
    await page.getByLabel("Folder path").fill(path);
    await page.getByRole("button", { name: "Create folder" }).click();
  };
  await expect(target).toHaveCount(0);
  await expect(deleteFolder).toHaveCount(0);
  await createFolder("scratch");
  await expect(deleteFolder).toHaveCount(0);
  await folderRow("ideas").click();
  await expect(target).toHaveText("ideas");
  await expect(page.getByRole("button", { name: /advanced.md/ })).toBeVisible();
  await expect(deleteFolder).toHaveCount(0);

  await folderRow("scratch").click();
  await expect(target).toHaveText("scratch");
  await deleteFolder.click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(target).toHaveCount(0);
  await expect(folderRow("scratch")).toHaveCount(0);
  await expect(page.getByText("Saved on this device")).toBeVisible();
  await page.reload();
  await expect(folderRow("ideas")).toBeVisible();
  await expect(folderRow("scratch")).toHaveCount(0);

  await createFolder("scratch");
  await expect(page.getByText("That path already exists.")).toHaveCount(0);
  await expect(folderRow("scratch")).toBeVisible();

  await createFolder("outer/inner");
  await expect(folderRow("outer")).toHaveAttribute("aria-expanded", "true");
  await expect(folderRow("inner")).toBeVisible();
  await folderRow("outer").click();
  await expect(target).toHaveText("outer");
  await expect(deleteFolder).toHaveCount(0);
  await folderRow("outer").click();
  await folderRow("inner").click();
  await expect(target).toHaveText("inner");
  await deleteFolder.click();
  await expect(target).toHaveText("outer");
  await expect(folderRow("inner")).toHaveCount(0);
  await expect(deleteFolder).toBeVisible();
  await expect(deleteFolder).toBeEnabled();
});

test("expands and collapses folders in the file tree and resets per repository", async ({
  page,
}) => {
  await mockGitHub(page);
  await addRepository(page);
  const ideas = page.locator(".folder-row", { hasText: "ideas" });
  const advanced = page.locator(".file-row", { hasText: "advanced.md" });
  const rows = page.locator(".file-list .file-row");
  const target = page.locator('.file-list [aria-current="true"]');
  const dialog = page.getByRole("dialog");
  const newNote = page
    .getByRole("button", { name: "New note", exact: true })
    .first();
  await expect(page.getByRole("button", { name: "Parent folder" })).toHaveCount(
    0,
  );
  await expect(ideas).toHaveAttribute("aria-expanded", "false");
  await expect(rows).toHaveText(["ideas", /^README\.md/]);
  await expect(target).toHaveCount(0);
  await newNote.click();
  await expect(dialog).toContainText("Create in the repository root.");
  await dialog.getByRole("button", { name: "Close dialog" }).click();

  await ideas.click();
  await expect(ideas).toHaveAttribute("aria-expanded", "true");
  await expect(ideas).toHaveAttribute("aria-current", "true");
  await expect(target).toHaveCount(1);
  await expect(rows).toHaveText(["ideas", /^advanced\.md/, /^README\.md/]);
  await expect(ideas).toHaveCSS("padding-left", "12px");
  await expect(advanced).toHaveCSS("padding-left", "28px");
  await newNote.click();
  await expect(dialog).toContainText("Create in ideas.");
  await dialog.getByRole("button", { name: "Close dialog" }).click();

  await advanced.click();
  await expect(advanced).toHaveClass(/active/);
  await expect(ideas).toHaveAttribute("aria-current", "true");
  await ideas.click();
  await expect(ideas).toHaveAttribute("aria-expanded", "false");
  await expect(advanced).toHaveCount(0);
  await ideas.click();
  await expect(advanced).toBeVisible();

  await page.getByLabel("Add repository", { exact: true }).click();
  await dialog.getByLabel("Repository address").fill("writer/other");
  await dialog
    .getByRole("button", { name: "Add repository", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "other", exact: true }),
  ).toBeVisible();
  await expect(ideas).toHaveAttribute("aria-expanded", "false");
  await ideas.click();
  await page.getByRole("button", { name: "notes writer", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "notes", exact: true }),
  ).toBeVisible();
  await expect(ideas).toHaveAttribute("aria-expanded", "false");
  await expect(advanced).toHaveCount(0);
  await expect(target).toHaveCount(0);
  await newNote.click();
  await expect(dialog).toContainText("Create in the repository root.");
});

test("search reveals nested matches and restores the open folders when cleared", async ({
  page,
}) => {
  await mockGitHub(page);
  await addRepository(page);
  const search = page.getByLabel("Search notes");
  const rows = page.locator(".file-list .file-row");
  const ideas = page.locator(".folder-row", { hasText: "ideas" });
  await page.getByRole("button", { name: "New folder", exact: true }).click();
  await page.getByLabel("Folder path").fill("journal/2026");
  await page.getByRole("button", { name: "Create folder" }).click();
  const before = ["ideas", "journal", "2026", /^README\.md/];
  await expect(rows).toHaveText(before);
  await expect(search).toHaveAttribute("placeholder", "Search notes…");

  await search.fill("advanced NOTE");
  await expect(rows).toHaveText(["ideas", /^advanced\.md/]);
  await expect(ideas).toHaveAttribute("aria-expanded", "true");
  await expect(rows.nth(1).locator("small")).toContainText("Advanced note");
  await search.fill("202");
  await expect(rows).toHaveText(["journal", "2026"]);
  await expect(
    page.locator(".folder-row", { hasText: "2026" }),
  ).toHaveAttribute("aria-expanded", "false");
  await search.fill("absent");
  await expect(rows).toHaveCount(0);
  await expect(
    page.getByText("No matching notes, PDFs or folders."),
  ).toBeVisible();
  await search.fill("");
  await expect(rows).toHaveText(before);
  await expect(ideas).toHaveAttribute("aria-expanded", "false");
});

test("the file tree expands and opens notes at 760 pixels", async ({
  page,
}) => {
  await page.setViewportSize({ width: 760, height: 900 });
  await mockGitHub(page);
  await addRepository(page);
  const ideas = page.locator(".folder-row", { hasText: "ideas" });
  const advanced = page.locator(".file-row", { hasText: "advanced.md" });
  const list = page.locator(".file-list");
  await page.getByRole("button", { name: "New folder", exact: true }).click();
  await page
    .getByLabel("Folder path")
    .fill(`a/b/c/d/e/${"a-very-long-folder-name-".repeat(4)}`);
  await page.getByRole("button", { name: "Create folder" }).click();
  await expect(page.locator(".folder-row")).toHaveCount(7);
  expect(
    await list.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(0);

  await ideas.click();
  await expect(ideas).toHaveAttribute("aria-expanded", "true");
  await advanced.click();
  await expect(page.locator(".editor-heading")).toContainText(
    "ideas/advanced.md",
  );
  await page.getByRole("button", { name: "Back to notes" }).click();
  await expect(ideas).toHaveAttribute("aria-expanded", "true");
  await expect(advanced).toBeVisible();
  expect(
    await page.locator("html").evaluate((el) => el.scrollWidth),
  ).toBeLessThanOrEqual(
    await page.locator("html").evaluate((el) => el.clientWidth),
  );
});

test("searches note names and unsaved note text across the repository", async ({
  page,
}) => {
  await mockGitHub(page);
  await addRepository(page);
  await page
    .getByRole("button", { name: "New note", exact: true })
    .first()
    .click();
  await page.getByLabel("Note path").fill("Shopping list");
  await page.getByRole("button", { name: "Create note", exact: true }).click();
  const editor = page.getByRole("textbox", { name: "Note content" });
  await editor.click();
  await page.keyboard.type("Buy bread and qa-unicorn-marker today.");
  const search = page.getByLabel("Search notes");
  const shopping = page.locator(".file-row", { hasText: "Shopping list.md" });
  const readme = page.locator(".file-row", { hasText: "README.md" });
  const empty = page.getByText("No matching notes, PDFs or folders.");

  await search.fill("qa-unicorn-marker");
  await expect(shopping).toBeVisible();
  await expect(shopping.locator("small")).toContainText("qa-unicorn-marker");
  await expect(readme).toHaveCount(0);
  await search.fill("QA-UNICORN-MARKER");
  await expect(shopping).toBeVisible();
  await expect(shopping.locator("small")).toContainText("qa-unicorn-marker");
  await expect(readme).toHaveCount(0);

  await search.fill("start writing");
  await expect(readme).toBeVisible();
  await expect(readme.locator("small")).toContainText("Start writing here.");
  await expect(shopping).toHaveCount(0);

  await search.fill("READ");
  await expect(readme).toBeVisible();
  await expect(readme.locator("small")).toHaveText(/^A place for ideas/);
  await search.fill("ping li");
  await expect(shopping).toBeVisible();
  await expect(readme).toHaveCount(0);

  await search.fill("Advanced");
  await expect(page.locator(".file-row")).toHaveText([
    "ideas",
    /^advanced\.md/,
  ]);
  await search.fill("absent");
  await expect(empty).toBeVisible();
  await expect(page.locator(".file-row")).toHaveCount(0);
  await search.fill("");
  await expect(shopping).toBeVisible();
  await expect(readme).toBeVisible();
});

test("keeps Write after adding a divider to a blank note", async ({ page }) => {
  await mockGitHub(page);
  await addRepository(page);
  await page
    .getByRole("button", { name: "New note", exact: true })
    .first()
    .click();
  await page.getByLabel("Note path").fill("divider");
  await page.getByRole("button", { name: "Create note", exact: true }).click();
  const editor = page.getByRole("textbox", { name: "Note content" });
  await editor.click();
  await page.getByRole("button", { name: "Divider", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Write", exact: true }),
  ).toBeEnabled();
  await expect(editor).toBeVisible();
  await expect(editor.locator("hr")).toHaveCount(1);
  await expect(page.getByLabel("Markdown source")).toHaveCount(0);
  await expect(page.getByText("This note uses advanced Markdown")).toHaveCount(
    0,
  );
  await page.getByRole("button", { name: "Source", exact: true }).click();
  await expect(page.getByLabel("Markdown source")).toHaveValue(/^---/);
});

async function createSourceNote(page: Page, path: string, content: string) {
  await mockGitHub(page);
  await addRepository(page);
  await page
    .getByRole("button", { name: "New note", exact: true })
    .first()
    .click();
  await page.getByLabel("Note path").fill(path);
  await page.getByRole("button", { name: "Create note", exact: true }).click();
  await page.getByRole("button", { name: "Source", exact: true }).click();
  await page.getByLabel("Markdown source").fill(content);
}

test("opens an http autolink in Write and keeps its form", async ({ page }) => {
  await createSourceNote(
    page,
    "autolink",
    "See <https://example.com> for details.",
  );
  const write = page.getByRole("button", { name: "Write", exact: true });
  await expect(write).toBeEnabled();
  await write.click();
  await expect(write).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".source-notice")).toHaveCount(0);
  const link = page.locator('.tiptap a[href="https://example.com"]');
  await expect(link).toHaveText("https://example.com");
  expect(
    await link.evaluate((element) => element.getAttributeNames().sort()),
  ).toEqual(["href", "rel", "target"]);

  const address = page.url();
  let popups = 0;
  page.on("popup", () => popups++);
  await link.click();
  await page.waitForTimeout(300);
  expect(page.url()).toBe(address);
  expect(popups).toBe(0);

  await page.locator(".tiptap p").click({ position: { x: 2, y: 2 } });
  await page.keyboard.press("End");
  await page.keyboard.type(" More.");
  await page.getByRole("button", { name: "Source", exact: true }).click();
  const source = page.getByLabel("Markdown source");
  await expect(source).toHaveValue(
    /^See <https:\/\/example\.com> for details\. More\.\n?$/,
  );

  await write.click();
  await link.click();
  await page.getByRole("button", { name: "Insert link", exact: true }).click();
  const url = page.getByLabel("Link URL");
  await expect(url).toHaveValue("https://example.com");
  await url.fill("https://example.org");
  await page.getByRole("button", { name: "Apply link", exact: true }).click();
  await page.getByRole("button", { name: "Source", exact: true }).click();
  await expect(source).toHaveValue(
    /^See \[https:\/\/example\.com\]\(https:\/\/example\.org\) for details\. More\.\n?$/,
  );
});

test("keeps a regular link and an autolink in their own forms", async ({
  page,
}) => {
  await createSourceNote(
    page,
    "links",
    "[example](https://example.com) and <https://example.com>",
  );
  await page.getByRole("button", { name: "Write", exact: true }).click();
  await expect(page.locator(".tiptap a")).toHaveCount(2);
  await page.locator(".tiptap p").click({ position: { x: 2, y: 2 } });
  await page.keyboard.press("End");
  await page.keyboard.type(" More.");
  await page.getByRole("button", { name: "Source", exact: true }).click();
  await expect(page.getByLabel("Markdown source")).toHaveValue(
    /^\[example\]\(https:\/\/example\.com\) and <https:\/\/example\.com> More\.\n?$/,
  );
});

test("writes a formatted autolink as a regular link", async ({ page }) => {
  await createSourceNote(
    page,
    "bold-link",
    "Intro\n\n**<https://example.com>**",
  );
  await page.getByRole("button", { name: "Write", exact: true }).click();
  await page.locator(".tiptap p", { hasText: "Intro" }).click();
  await page.keyboard.press("End");
  await page.keyboard.type(" more");
  await page.getByRole("button", { name: "Source", exact: true }).click();
  await expect(page.getByLabel("Markdown source")).toHaveValue(
    /^Intro more\n\n\[\*\*https:\/\/example\.com\*\*\]\(https:\/\/example\.com\)\n?$/,
  );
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
  await expect(page.getByText("2 notes in this repository")).toBeVisible();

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
  await expect(page.getByText("1 note in this repository")).toBeVisible();
  await expect(notesTab).toHaveText("Notes 1");
  await expect(changesTab).toHaveText("Changes 1");
  await expect(syncCount).toHaveText("1");
  await expect(badge).toHaveText("1");
  await page.getByLabel("Search notes").fill("READ");
  await expect(page.getByText("No matching notes")).toBeVisible();
  await page.getByLabel("Search notes").fill("");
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
  await expect(page.getByText("No local changes.")).toBeVisible();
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

  await setRepositoryToken(page);
  await page.getByRole("button", { name: /^Sync changes/ }).click();
  await fillAuthor(page);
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
  await expect(page.getByText("No local changes.")).toBeVisible();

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
  await expect(page.getByText("0 notes in this repository")).toBeVisible();
  await expect(
    page.getByRole("button", { name: /ideas/ }).filter({
      has: page.locator("svg"),
    }),
  ).toHaveCount(1);
  await expect(changesTab).toHaveText("Changes 1");
});

test("renames and moves a note and syncs the move", async ({ page }) => {
  const writes = await mockGitHub(page);
  await addRepository(page);
  const readme = page.getByRole("button", { name: /README.md/ });
  const moveButton = page.getByRole("button", { name: "Rename or move" });
  const dialog = page.getByRole("dialog", { name: "Rename or move note" });
  const pathField = dialog.getByLabel("Note path");
  const linksLine = dialog.getByText(
    "Links from other notes to this note are not updated and may stop working.",
  );
  const heading = page.locator(".editor-heading");
  const content = page.getByRole("textbox", { name: "Note content" });
  const changesTab = page.getByRole("button", { name: /^Changes/ });

  await readme.click();
  await expect(content).toContainText("A place for ideas");
  expect(
    await heading
      .locator("button[aria-label]")
      .evaluateAll((buttons) => buttons.map((b) => b.ariaLabel)),
  ).toEqual(["Download Markdown", "Rename or move", "Delete note"]);
  await moveButton.click();
  await expect(pathField).toHaveValue("README.md");
  await expect(pathField).toBeFocused();
  await expect(dialog).toContainText("A missing extension becomes .md.");
  await expect(linksLine).toHaveCount(0);

  await pathField.fill("ideas/advanced.md");
  await expect(linksLine).toBeVisible();
  await dialog.getByRole("button", { name: "Move note" }).click();
  await expect(dialog.getByRole("alert")).toHaveText(
    "That path already exists.",
  );
  await pathField.fill("renamed");
  await expect(linksLine).toHaveCount(0);
  await pathField.fill("");
  await expect(
    dialog.getByRole("button", { name: "Move note" }),
  ).toBeDisabled();
  await dialog.getByRole("button", { name: "Close dialog" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(readme).toBeVisible();
  await expect(heading).toContainText("README.md");
  await expect(changesTab).toHaveText("Changes 0");

  await moveButton.click();
  await pathField.fill("archive/notes");
  await expect(linksLine).toBeVisible();
  await dialog.getByRole("button", { name: "Move note" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(heading).toContainText("archive/notes.md");
  await expect(content).toContainText("A place for ideas");
  await expect(readme).toHaveCount(0);
  await expect(changesTab).toHaveText("Changes 2");

  for (const reload of [false, true]) {
    if (reload) await page.reload();
    await changesTab.click();
    await expect(
      page
        .locator("details", { hasText: "README.md" })
        .locator(".change-kind.deleted"),
    ).toHaveText("D");
    await expect(
      page
        .locator("details", { hasText: "archive/notes.md" })
        .locator(".change-kind"),
    ).toHaveText("A");
    await page.getByRole("button", { name: /^Notes \d/ }).click();
  }

  await setRepositoryToken(page);
  await page.getByRole("button", { name: /^Sync changes/ }).click();
  await fillAuthor(page);
  await page.getByRole("button", { name: "Commit and sync" }).click();
  await expect(page.getByText(/Synced .* Commit newcommi/)).toBeVisible();
  expect(writes.map(({ method, path }) => [method, path])).toEqual([
    ["POST", "/repositories/1/git/trees"],
    ["POST", "/repositories/1/git/commits"],
    ["PATCH", "/repositories/1/git/refs/heads/main"],
  ]);
  expect(writes[0].body).toEqual({
    base_tree: "tree1",
    tree: [
      {
        path: "archive/notes.md",
        mode: "100644",
        type: "blob",
        content: "# A place for ideas\n\nStart writing here.\n",
      },
      { path: "README.md", mode: "100644", type: "blob", sha: null },
    ],
  });
  await expect(changesTab).toHaveText("Changes 0");
});

async function moveOpenNoteTo(page: Page, path: string) {
  await page.getByRole("button", { name: "Rename or move" }).click();
  const dialog = page.getByRole("dialog", { name: "Rename or move note" });
  await dialog.getByLabel("Note path").fill(path);
  await dialog.getByRole("button", { name: "Move note" }).click();
  return dialog;
}

for (const mobile of [false, true]) {
  test(`the file list follows a note moved to another folder${mobile ? " at 320 pixels" : ""}`, async ({
    page,
  }) => {
    if (mobile) await page.setViewportSize({ width: 320, height: 700 });
    await mockGitHub(page);
    await addRepository(page);
    const target = page.locator('.folder-row[aria-current="true"]');
    const search = page.getByLabel("Search notes");
    const pathHeading = page.locator(".editor-heading > span");
    const row = (name: string) => page.locator(".file-row", { hasText: name });

    await page.locator(".folder-row", { hasText: "ideas" }).click();
    await expect(target).toHaveText("ideas");
    await search.fill("advan");
    await row("advanced.md").click();
    await expect(pathHeading).toHaveText("ideas/advanced.md");

    const dialog = await moveOpenNoteTo(page, "advanced.md");
    await expect(dialog).toHaveCount(0);
    await expect(pathHeading).toHaveText("advanced.md");
    await expect(target).toHaveCount(0);
    await expect(search).toHaveValue("");
    await expect(row("advanced.md")).toHaveClass(/active/);
    await expect(row("README.md")).not.toHaveClass(/active/);
    await expect(page.locator(".file-footer")).toHaveText(
      "2 notes in this repository",
    );
    if (mobile) {
      // Back to notes closes the note, so the moved note is listed but no
      // row stays selected.
      await page.getByRole("button", { name: "Back to notes" }).click();
      await expect(target).toHaveCount(0);
      await expect(search).toHaveValue("");
      await expect(row("advanced.md")).toBeVisible();
      await expect(row("README.md")).toBeVisible();
      await expect(page.locator(".file-row.active")).toHaveCount(0);
      await row("advanced.md").click();
    }

    await moveOpenNoteTo(page, "archive/notes");
    await expect(pathHeading).toHaveText("archive/notes.md");
    await expect(target).toHaveText("archive");
    await expect(target).toHaveAttribute("aria-expanded", "true");
    await expect(row("notes.md")).toHaveClass(/active/);
    // At 320 pixels an open note hides the file panel, so return to it.
    if (mobile)
      await page.getByRole("button", { name: "Back to notes" }).click();
    await expect(row("notes.md")).toBeVisible();
    await expect(page.locator(".file-footer")).toHaveText(
      "2 notes in this repository",
    );
  });
}

test("a same-folder rename or a refused move keeps the file list's folder", async ({
  page,
}) => {
  await mockGitHub(page);
  await addRepository(page);
  const target = page.locator('.folder-row[aria-current="true"]');
  const search = page.getByLabel("Search notes");
  const pathHeading = page.locator(".editor-heading > span");
  const row = (name: string) => page.locator(".file-row", { hasText: name });

  await page.locator(".folder-row", { hasText: "ideas" }).click();
  await row("advanced.md").click();
  await search.fill("advan");

  const dialog = await moveOpenNoteTo(page, "README.md");
  await expect(dialog.getByRole("alert")).toHaveText(
    "That path already exists.",
  );
  await dialog.getByRole("button", { name: "Close dialog" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(target).toHaveText("ideas");
  await expect(search).toHaveValue("advan");
  await expect(row("advanced.md")).toHaveClass(/active/);
  await expect(pathHeading).toHaveText("ideas/advanced.md");

  await page.getByRole("button", { name: "Rename or move" }).click();
  await dialog.getByRole("button", { name: "Close dialog" }).click();
  await expect(target).toHaveText("ideas");
  await expect(search).toHaveValue("advan");
  await expect(pathHeading).toHaveText("ideas/advanced.md");

  await moveOpenNoteTo(page, "ideas/renamed.md");
  await expect(dialog).toHaveCount(0);
  await expect(pathHeading).toHaveText("ideas/renamed.md");
  await expect(target).toHaveText("ideas");
  await expect(search).toHaveValue("advan");
  await expect(row("renamed.md")).toHaveClass(/active/);
  await expect(row("advanced.md")).toHaveCount(0);
});

test("keeps a pending deletion when sync is refused", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockGitHub(page);
  await addRepository(page);
  await setRepositoryToken(page);
  await page.getByRole("button", { name: /README.md/ }).click();
  await page.getByRole("button", { name: "Delete note", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Delete note?" })
    .getByRole("button", { name: "Delete note" })
    .click();
  await expect(page.getByLabel("Search notes")).toBeVisible();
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
  await fillAuthor(page);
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

  await setRepositoryToken(page);
  await page.getByRole("button", { name: /^Sync changes/ }).click();
  await expect(page.getByRole("dialog")).toContainText(
    "Create one commit with all 4 changed files",
  );
  await fillAuthor(page);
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
  await expect(page.getByText("No local changes.")).toBeVisible();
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
  await expect(page.getByText("No local changes.")).toBeVisible();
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

test("discards an unsynced edit from Changes", async ({ page }) => {
  await mockGitHub(page);
  await addRepository(page);
  const original = "# A place for ideas\n\nStart writing here.\n";
  const readme = page.getByRole("button", { name: /README.md/ });
  const source = page.getByLabel("Markdown source");
  const editor = page.getByRole("textbox", { name: "Note content" });
  const changesTab = page.getByRole("button", { name: /^Changes/ });
  const syncCount = page.locator(".sync-button .button-count");
  const badge = page.locator(".workspace .badge");
  const dialog = page.getByRole("dialog", { name: "Discard changes?" });

  await readme.click();
  await page.getByRole("button", { name: "Source", exact: true }).click();
  await source.fill("# Edited\n");
  await expect(page.getByText("Saved on this device")).toBeVisible();
  await expect(changesTab).toHaveText("Changes 1");
  await changesTab.click();
  const change = page.locator("details", { hasText: "README.md" });
  await expect(change.locator(".change-kind")).toHaveText("M");
  await change.locator("summary").click();
  const discard = change.getByRole("button", {
    name: "Discard changes to README.md",
  });
  await expect(discard).toHaveText("Discard");

  await discard.click();
  await expect(dialog.locator("strong")).toHaveText("README.md");
  await expect(dialog).toContainText("last synced version");
  await expect(dialog).toContainText("cannot be undone");
  await expect(dialog.locator(".dialog-actions button")).toHaveText([
    "Keep edits",
    "Discard changes",
  ]);
  await dialog.getByRole("button", { name: "Keep edits" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(change.locator(".diff > div").last()).toContainText("# Edited");
  await expect(changesTab).toHaveText("Changes 1");
  await expect(syncCount).toHaveText("1");
  await expect(badge).toHaveText("1");

  await discard.click();
  await dialog.getByRole("button", { name: "Discard changes" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(change).toHaveCount(0);
  await expect(page.getByText("No local changes.")).toBeVisible();
  await expect(changesTab).toHaveText("Changes 0");
  await expect(syncCount).toHaveCount(0);
  await expect(badge).toHaveCount(0);
  await expect(page.getByText("Saved on this device")).toBeVisible();

  await page.getByRole("button", { name: /^Notes \d/ }).click();
  await expect(readme.getByLabel("Uncommitted changes")).toHaveCount(0);
  await readme.click();
  await page.getByRole("button", { name: "Write", exact: true }).click();
  await expect(editor).toContainText("A place for ideas");
  await expect(editor).not.toContainText("Edited");
  await expect(page.getByText("No uncommitted changes")).toBeVisible();
  await page.getByRole("button", { name: "Source", exact: true }).click();
  await expect(source).toHaveValue(original);
  await expect(changesTab).toHaveText("Changes 0");

  await page.reload();
  await expect(changesTab).toHaveText("Changes 0");
  await readme.click();
  await page.getByRole("button", { name: "Write", exact: true }).click();
  await expect(editor).toContainText("A place for ideas");
  await expect(page.getByText("No uncommitted changes")).toBeVisible();
  await page.getByRole("button", { name: "Source", exact: true }).click();
  await expect(source).toHaveValue(original);

  await page
    .getByRole("button", { name: "New note", exact: true })
    .first()
    .click();
  await page.getByLabel("Note path").fill("draft");
  await page.getByRole("button", { name: "Create note", exact: true }).click();
  await changesTab.click();
  const added = page.locator("details", { hasText: "draft.md" });
  await expect(added.locator(".change-kind")).toHaveText("A");
  await added.locator("summary").click();
  await expect(added.locator(".diff")).toBeVisible();
  await expect(added.getByRole("button")).toHaveCount(0);
});

test("keeps pasted images when discarding and disables Discard while syncing", async ({
  page,
}) => {
  await mockGitHub(page);
  await addRepository(page);
  const source = page.getByLabel("Markdown source");
  const changesTab = page.getByRole("button", { name: /^Changes/ });
  const dialog = page.getByRole("dialog", { name: "Discard changes?" });
  const change = page.locator("details", { hasText: "README.md" });

  await page.getByRole("button", { name: /README.md/ }).click();
  await page.getByRole("button", { name: "Source", exact: true }).click();
  await source.evaluate((element: HTMLTextAreaElement) => element.focus());
  await pasteFile(source, png);
  await expect(source).toHaveValue(/!\[\]\(images\//);
  await expect(changesTab).toHaveText("Changes 2");
  await changesTab.click();
  await change.locator("summary").click();
  await change.getByRole("button", { name: /^Discard changes to/ }).click();
  await dialog.getByRole("button", { name: "Discard changes" }).click();
  await expect(change).toHaveCount(0);
  await expect(changesTab).toHaveText("Changes 1");
  await expect(page.locator("details")).toHaveCount(1);
  await expect(page.locator("details summary")).toContainText(
    /images\/.*\.png/,
  );
  await expect(page.locator("details .change-kind")).toHaveText("A");

  await page.getByRole("button", { name: /^Notes \d/ }).click();
  await page.getByRole("button", { name: "Source", exact: true }).click();
  await source.fill("# Edited\n");
  await expect(changesTab).toHaveText("Changes 2");
  await changesTab.click();
  await change.locator("summary").click();
  const discard = change.getByRole("button", {
    name: "Discard changes to README.md",
  });
  await expect(discard).toBeEnabled();
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/git/commits", async (route) => {
    if (route.request().method() === "POST") await held;
    await route.fallback();
  });
  await setRepositoryToken(page);
  await page.getByRole("button", { name: /^Sync changes/ }).click();
  await fillAuthor(page);
  const commit = page.waitForRequest(
    (request) =>
      request.method() === "POST" && request.url().endsWith("/git/commits"),
  );
  await page.getByRole("button", { name: "Commit and sync" }).click();
  await commit;
  await expect(discard).toBeDisabled();
  release();
  await expect(page.getByText("Synced 1 note and 1 image")).toBeVisible();
});

test("shows a placeholder for an image that is not stored and keeps its reference", async ({
  page,
}) => {
  const content = "Intro\n\n![Diagram](images/missing.png)\n";
  await page.goto("/");
  await page.evaluate(async (content) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("git-note-web", 1);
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
        const request = indexedDB.open("git-note-web", 1);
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

async function seedNotes(
  page: Page,
  notes: { path: string; content: string }[],
  directories: string[] = [],
  images: string[] = [],
) {
  await page.goto("/");
  await page.evaluate(
    async ({ notes, directories, images, png }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("git-note-web", 1);
        request.onupgradeneeded = () =>
          request.result.createObjectStore("workspaces", { keyPath: "id" });
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction("workspaces", "readwrite");
        tx.objectStore("workspaces").put({
          id: "links-fixture",
          fullName: "writer/links",
          branch: "main",
          head: "fixture",
          tree: "fixture",
          entries: [],
          notes: notes.map((note) => ({ ...note, base: note.content })),
          directories,
          images: images.map((path) => ({
            path,
            type: "image/png",
            bytes: new Uint8Array(png),
            synced: true,
          })),
          updatedAt: new Date().toISOString(),
        });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    },
    { notes, directories, images, png },
  );
  await page.reload();
}

const sibling = "nested/Sibling note.md";
const resume = "nested/Résumé Æble #1.md";
const resumeHref = "R%C3%A9sum%C3%A9%20%C3%86ble%20%231.md";

async function openSibling(page: Page, content: string, more = "") {
  await seedNotes(
    page,
    [
      { path: sibling, content },
      { path: resume, content: "The destination\n" },
      ...(more ? [{ path: "nested/Other.md", content: more }] : []),
    ],
    ["nested"],
  );
  await page.getByRole("button", { name: /^nested/ }).click();
  await page.getByRole("button", { name: /Sibling note\.md/ }).click();
  await expect(
    page.getByRole("button", { name: "Write", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".editor-heading .muted")).toHaveText(sibling);
}

test("moving a note to another folder keeps its own links and images working", async ({
  page,
}) => {
  await seedNotes(
    page,
    [
      {
        path: sibling,
        content: `[Résumé](${resumeHref})\n\n![Photo|120](images/photo.png)\n`,
      },
      { path: resume, content: "The destination\n" },
    ],
    ["nested", "nested/images"],
    ["nested/images/photo.png"],
  );
  const heading = page.locator(".editor-heading .muted");
  const dialog = page.getByRole("dialog", { name: "Rename or move note" });
  const source = page.getByLabel("Markdown source");
  const photo = page.getByRole("img", { name: "Photo", exact: true });
  const moved = `[Résumé](nested/${resumeHref})\n\n![Photo|120](nested/images/photo.png)\n`;
  await page.getByRole("button", { name: /^nested/ }).click();
  await page.getByRole("button", { name: /Sibling note\.md/ }).click();
  await expect(photo).toHaveJSProperty("naturalWidth", 1);
  await page.getByRole("button", { name: "Rename or move" }).click();
  await dialog.getByLabel("Note path").fill("Sibling note.md");
  await expect(
    dialog.getByText(
      "Links from other notes to this note are not updated and may stop working.",
    ),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Move note" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(heading).toHaveText("Sibling note.md");
  await expect(page.getByRole("button", { name: /^Changes/ })).toHaveText(
    "Changes 2",
  );

  for (const reload of [false, true]) {
    if (reload) {
      await page.reload();
      await page.getByRole("button", { name: /^Sibling note\.md/ }).click();
      await expect(heading).toHaveText("Sibling note.md");
    }
    await expect(
      page.getByRole("button", { name: "Write", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(photo).toHaveAttribute("width", "120");
    await expect(photo).toHaveJSProperty("naturalWidth", 1);
    await expect(page.locator(".tiptap .image-placeholder")).toHaveCount(0);
    await page.getByRole("button", { name: "Source", exact: true }).click();
    await expect(source).toHaveValue(moved);
    await page.getByRole("button", { name: "Write", exact: true }).click();
  }

  await page.locator(".tiptap a").click();
  await page.getByRole("button", { name: "Open linked note" }).click();
  await expect(heading).toHaveText(resume);
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test.describe("relative note links", () => {
  test("opens a sibling note from a rendered relative link without navigating", async ({
    page,
  }) => {
    const content = `[Résumé](${resumeHref})\n`;
    await openSibling(page, content);
    const url = page.url();
    const open = page.getByRole("button", { name: "Open linked note" });
    await page.locator(".tiptap a").click();
    await expect(open).toBeVisible();
    await expect(open).toHaveAttribute("title", "Open linked note");

    await page.getByRole("button", { name: "Insert link" }).click();
    await expect(page.getByLabel("Link URL")).toHaveValue("Résumé Æble #1.md");
    await page.getByRole("button", { name: "Apply link" }).click();
    await expect(page.locator(".link-form")).toHaveCount(0);
    await expect(page.getByText("No uncommitted changes")).toBeVisible();

    const nested = page.locator(".folder-row", { hasText: "nested" });
    await nested.click();
    await expect(nested).toHaveAttribute("aria-expanded", "false");
    await page.getByRole("button", { name: "New folder", exact: true }).click();
    await page.getByLabel("Folder path").fill("elsewhere");
    await page.getByRole("button", { name: "Create folder" }).click();
    await page.locator(".folder-row", { hasText: "elsewhere" }).click();
    await page.locator(".tiptap a").click();
    await open.click();
    await expect(page.locator(".editor-heading .muted")).toHaveText(resume);
    await expect(page.locator('.folder-row[aria-current="true"]')).toHaveText(
      "nested",
    );
    await expect(
      page.locator(".folder-row", { hasText: "nested" }),
    ).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator(".file-row.active")).toHaveCount(1);
    await expect(page.locator(".file-row.active")).toContainText(
      "Résumé Æble #1.md",
    );
    expect(page.url()).toBe(url);
    await page.getByRole("button", { name: /Sibling note\.md/ }).click();
    await page.getByRole("button", { name: "Source", exact: true }).click();
    await expect(page.getByLabel("Markdown source")).toHaveValue(content);
  });

  test("opens a linked note with the keyboard only", async ({ page }) => {
    await openSibling(page, `[Résumé](${resumeHref})\n`);
    await page.getByRole("textbox", { name: "Note content" }).focus();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    const open = page.getByRole("button", { name: "Open linked note" });
    await expect(open).toBeVisible();
    for (let i = 0; i < 5; i++) {
      await page.keyboard.press("Shift+Tab");
      if (await open.evaluate((button) => button === document.activeElement))
        break;
    }
    await expect(open).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator(".editor-heading .muted")).toHaveText(resume);
  });

  test("clicking link text places the caret for editing and keeps the destination", async ({
    page,
  }) => {
    await openSibling(page, `[Résumé](${resumeHref})\n`);
    const link = page.locator(".tiptap a");
    await link.click();
    await page.keyboard.type("X");
    await expect(link).toContainText("X");
    const text = await link.textContent();
    expect(text).toHaveLength(7);
    expect(text?.replace("X", "")).toBe("Résumé");
    await page.getByRole("button", { name: "Source", exact: true }).click();
    await expect(page.getByLabel("Markdown source")).toHaveValue(
      `[${text}](${resumeHref})`,
    );
  });

  test("a missing or unsafe target opens nothing", async ({ page }) => {
    const targets = [
      "missing.md",
      "../../outside.md",
      ".hidden/x.md",
      "image.png",
    ];
    const content = targets
      .map((target, i) => `[link ${i}](${target})`)
      .join("\n\n");
    await openSibling(page, `${content}\n`);
    const url = page.url();
    for (const [i] of targets.entries()) {
      await page.locator(".tiptap a", { hasText: `link ${i}` }).click();
      await page.getByRole("button", { name: "Open linked note" }).click();
      await expect(page.getByRole("alert")).toContainText(
        "That note could not be found in this working copy.",
      );
      await expect(page.locator(".editor-heading .muted")).toHaveText(sibling);
      expect(page.url()).toBe(url);
      await page.getByRole("button", { name: "Dismiss error" }).click();
      await expect(page.getByRole("alert")).toHaveCount(0);
    }
    await expect(page.getByText("No uncommitted changes")).toBeVisible();
  });

  test("opening a linked note clears an earlier not-found error", async ({
    page,
  }) => {
    await openSibling(page, `[gone](missing.md)\n\n[note](${resumeHref})\n`);
    const open = page.getByRole("button", { name: "Open linked note" });
    const alert = page.getByRole("alert");
    const notFound = "That note could not be found in this working copy.";
    await page.locator(".tiptap a", { hasText: "gone" }).click();
    await open.click();
    await expect(alert).toContainText(notFound);
    await expect(page.locator(".editor-heading .muted")).toHaveText(sibling);

    await page.locator(".tiptap a", { hasText: "gone" }).click();
    await open.click();
    await expect(alert).toContainText(notFound);
    await expect(page.locator(".editor-heading .muted")).toHaveText(sibling);

    await page.locator(".tiptap a", { hasText: "note" }).click();
    await open.click();
    await expect(page.locator(".editor-heading .muted")).toHaveText(resume);
    await expect(alert).toHaveCount(0);
  });

  test("clicking a relative link never navigates or opens a page", async ({
    page,
    context,
  }) => {
    await openSibling(
      page,
      `[Résumé](${resumeHref}) and [root](/root.md) and [up](../up.md)\n`,
    );
    const url = page.url();
    const pages: string[] = [];
    const navigations: string[] = [];
    const requests: string[] = [];
    context.on("page", (opened) => pages.push(opened.url()));
    page.on("framenavigated", (frame) => navigations.push(frame.url()));
    page.on("request", (request) => requests.push(request.url()));
    for (const name of ["Résumé", "root", "up"]) {
      const link = page.locator(".tiptap a", { hasText: name });
      await link.click();
      await link.click({ button: "middle" });
      await link.click({ modifiers: ["ControlOrMeta"] });
    }
    await page.waitForTimeout(500);
    expect(pages).toEqual([]);
    expect(navigations).toEqual([]);
    expect(requests).toEqual([]);
    expect(page.url()).toBe(url);
    await expect(page.locator(".editor-heading .muted")).toHaveText(sibling);
  });

  test("ignores a link fragment", async ({ page }) => {
    await openSibling(
      page,
      "[Other](Other.md#Heading)\n",
      "# Heading\n\nOther note\n",
    );
    await page.locator(".tiptap a").click();
    await page.getByRole("button", { name: "Open linked note" }).click();
    await expect(page.locator(".editor-heading .muted")).toHaveText(
      "nested/Other.md",
    );
  });

  test("web and mail links get no open button", async ({ page }) => {
    await openSibling(
      page,
      `[site](https://example.com)\n\n[mail](mailto:a@example.com)\n\n[note](${resumeHref})\n`,
    );
    const open = page.getByRole("button", { name: "Open linked note" });
    await page.locator(".tiptap a", { hasText: "note" }).click();
    await expect(open).toBeVisible();
    await page.locator(".tiptap a", { hasText: "site" }).click();
    await expect(open).toHaveCount(0);
    await page.locator(".tiptap a", { hasText: "mail" }).click();
    await expect(open).toHaveCount(0);
  });

  test("the link dialog saves a relative note path encoded", async ({
    page,
  }) => {
    await openSibling(page, "Read this next\n");
    await page.locator(".tiptap p").click();
    await page.keyboard.press("End");
    await page.keyboard.press("Shift+Home");
    await page.getByRole("button", { name: "Insert link" }).click();
    const input = page.getByLabel("Link URL");
    await expect(input).toHaveAttribute("type", "text");
    await expect(input).toHaveAttribute(
      "placeholder",
      "https://example.com or Other note.md",
    );
    await input.fill("Résumé Æble #1.md");
    await page.getByRole("button", { name: "Apply link" }).click();
    await page.getByRole("button", { name: "Source", exact: true }).click();
    await expect(page.getByLabel("Markdown source")).toHaveValue(
      `[Read this next](${resumeHref})`,
    );
    await page.getByRole("button", { name: "Write", exact: true }).click();
    await page.locator(".tiptap a").click();
    await page.getByRole("button", { name: "Open linked note" }).click();
    await expect(page.locator(".editor-heading .muted")).toHaveText(resume);
  });

  test("the link dialog keeps a pasted percent-encoded path", async ({
    page,
  }) => {
    await openSibling(page, "Read this next\n");
    await page.locator(".tiptap p").click();
    await page.keyboard.press("End");
    await page.keyboard.press("Shift+Home");
    await page.getByRole("button", { name: "Insert link" }).click();
    await page.getByLabel("Link URL").fill(resumeHref);
    await page.getByRole("button", { name: "Apply link" }).click();
    await page.getByRole("button", { name: "Source", exact: true }).click();
    await expect(page.getByLabel("Markdown source")).toHaveValue(
      `[Read this next](${resumeHref})`,
    );
    await page.getByRole("button", { name: "Write", exact: true }).click();
    await page.locator(".tiptap a").click();
    await page.getByRole("button", { name: "Open linked note" }).click();
    await expect(page.locator(".editor-heading .muted")).toHaveText(resume);
  });

  test("the link dialog still saves web and mail addresses unchanged", async ({
    page,
  }) => {
    await openSibling(page, "one\n\ntwo\n");
    for (const [text, href] of [
      ["one", "https://example.com"],
      ["two", "mailto:a@example.com"],
    ]) {
      await page
        .locator(".tiptap p", { hasText: text })
        .dblclick({ position: { x: 4, y: 8 } });
      await page.getByRole("button", { name: "Insert link" }).click();
      await page.getByLabel("Link URL").fill(href);
      await page.getByRole("button", { name: "Apply link" }).click();
      await expect(page.locator(".link-form")).toHaveCount(0);
    }
    await page.getByRole("button", { name: "Source", exact: true }).click();
    await expect(page.getByLabel("Markdown source")).toHaveValue(
      "[one](https://example.com)\n\n[two](mailto:a@example.com)",
    );
  });

  test("the link dialog rejects unsafe targets", async ({ page }) => {
    const content = "Pick me\n";
    await openSibling(page, content);
    await page.locator(".tiptap p").click();
    await page.keyboard.press("End");
    await page.keyboard.press("Shift+Home");
    await page.getByRole("button", { name: "Insert link" }).click();
    const input = page.getByLabel("Link URL");
    const message =
      "Enter an https, http or mailto address, or a relative path to a .md note in this repository.";
    for (const value of [
      "javascript:alert(1)",
      "data:text/html,x",
      "file:///etc/passwd",
      "/root.md",
      "//host/x.md",
      "a\\b.md",
      "../../outside.md",
      "photo.png",
      "%2E%2E/%2E%2E/outside.md",
      "a%2F..%2F..%2Fb.md",
    ]) {
      await input.fill(value);
      await expect(page.getByRole("alert")).toHaveCount(0);
      await expect(input).not.toHaveAttribute("aria-invalid");
      await page.getByRole("button", { name: "Apply link" }).click();
      const alert = page.locator(".link-form").getByRole("alert");
      await expect(alert).toHaveText(message);
      await expect(input).toHaveAttribute("aria-invalid", "true");
      await expect(input).toHaveAttribute(
        "aria-describedby",
        (await alert.getAttribute("id"))!,
      );
      await expect(page.locator(".tiptap a")).toHaveCount(0);
    }
    await expect(page.getByText("No uncommitted changes")).toBeVisible();
    await page.getByRole("button", { name: "Source", exact: true }).click();
    await expect(page.getByLabel("Markdown source")).toHaveValue(content);
  });

  test("following links never rewrites existing destinations", async ({
    page,
  }) => {
    const mixed = "nested/Mixed links.md";
    const content = `See [Résumé](${resumeHref}), [top](../Top%20note.md) and [site](https://example.com).\n\nAlso [other](./Other.md#Heading) and [up](../nested/Other.md).\n`;
    await seedNotes(
      page,
      [
        { path: mixed, content },
        { path: resume, content: "The destination\n" },
        { path: "nested/Other.md", content: "Other\n" },
        { path: "Top note.md", content: "[back](nested/Mixed%20links.md)\n" },
      ],
      ["nested"],
    );
    const url = page.url();
    await page.getByRole("button", { name: /^nested/ }).click();
    await page.getByRole("button", { name: /Mixed links\.md/ }).click();
    const heading = page.locator(".editor-heading .muted");
    await expect(heading).toHaveText(mixed);
    const open = page.getByRole("button", { name: "Open linked note" });
    await page.locator(".tiptap a", { hasText: "site" }).click();
    await expect(open).toHaveCount(0);
    await page.locator(".tiptap a", { hasText: "other" }).click();
    await page.locator(".tiptap a", { hasText: "top" }).click();
    await open.click();
    await expect(heading).toHaveText("Top note.md");
    await expect(page.locator('.folder-row[aria-current="true"]')).toHaveCount(
      0,
    );
    await page.locator(".tiptap a", { hasText: "back" }).click();
    await open.click();
    await expect(heading).toHaveText(mixed);
    await expect(page.getByText("No uncommitted changes")).toBeVisible();
    await page.getByRole("button", { name: "Source", exact: true }).click();
    await expect(page.getByLabel("Markdown source")).toHaveValue(content);
    expect(page.url()).toBe(url);
  });
});

async function serveNote(page: Page, sha: string, content: string) {
  await page.route(
    `https://api.github.com/repositories/1/git/blobs/${sha}`,
    (route) =>
      route.fulfill({
        json: {
          encoding: "base64",
          content: Buffer.from(content).toString("base64"),
        },
      }),
  );
}

function countImageRequests(page: Page) {
  const requests: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/git/blobs/image1"))
      requests.push(request.url());
  });
  return requests;
}

test("loads an image from the repository once, keeps it offline, and never lists it as a change", async ({
  page,
  context,
}) => {
  await mockGitHub(page);
  const content = "# Ideas\n\n![Photo](../image.png)\n\n![Again](../image.png)";
  await serveNote(page, "blob2", content);
  const requests = countImageRequests(page);
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(
    "https://api.github.com/repositories/1/git/blobs/image1",
    async (route) => {
      await held;
      await route.fulfill({
        json: {
          encoding: "base64",
          // GitHub wraps base64 blob content across lines.
          content: Buffer.from(png)
            .toString("base64")
            .replace(/.{20}/g, "$&\n"),
        },
      });
    },
  );
  await addRepository(page);
  await page
    .getByRole("button", { name: /ideas/ })
    .filter({ has: page.locator("svg") })
    .first()
    .click();
  await page.getByRole("button", { name: /advanced.md/ }).click();
  await expect(
    page.getByRole("button", { name: "Write", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  const placeholders = page.locator(".tiptap .image-placeholder");
  await expect(placeholders).toHaveText(["Photo", "Again"]);
  await expect.poll(() => requests.length).toBe(1);

  // Edits made while the image downloads stay, and so does their undo history.
  const editor = page.getByRole("textbox", { name: "Note content" });
  await page.locator(".tiptap h1").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" typed");
  await expect(
    page.getByText("Uncommitted changes", { exact: true }),
  ).toBeVisible();
  release();
  // ProseMirror adds a src-less separator img next to inline images.
  const images = page.locator(".tiptap img:not(.ProseMirror-separator)");
  await expect(images).toHaveCount(2);
  await expect(placeholders).toHaveCount(0);
  for (const [index, alt] of ["Photo", "Again"].entries()) {
    await expect(images.nth(index)).toHaveAttribute("src", /^blob:/);
    await expect(images.nth(index)).toHaveAttribute("alt", alt);
    await expect(images.nth(index)).toHaveJSProperty("naturalWidth", 1);
  }
  await expect(editor).toBeFocused();
  await expect(page.locator(".tiptap h1")).toHaveText("Ideas typed");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.locator(".tiptap h1")).toHaveText("Ideas");
  await expect(page.getByText("No uncommitted changes")).toBeVisible();
  await page.getByRole("button", { name: "Source", exact: true }).click();
  await expect(page.getByLabel("Markdown source")).toHaveValue(content);
  await page.getByRole("button", { name: "Write", exact: true }).click();
  await expect(images).toHaveCount(2);

  await page.getByRole("button", { name: "Changes 0", exact: true }).click();
  await expect(page.getByText("No local changes.")).toBeVisible();
  await expect(page.locator(".sidebar")).not.toContainText("image.png");
  await expect(
    page.getByRole("button", { name: "Sync changes", exact: true }),
  ).toBeEnabled();
  await expect(page.getByText("Saved on this device")).toBeVisible();
  expect(requests).toHaveLength(1);

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByText("Offline · keep writing")).toBeVisible();
  await page
    .getByRole("button", { name: /ideas/ })
    .filter({ has: page.locator("svg") })
    .first()
    .click();
  await page.getByRole("button", { name: /advanced.md/ }).click();
  await expect(images).toHaveCount(2);
  await expect(images.first()).toHaveAttribute("src", /^blob:/);
  await expect(images.first()).toHaveJSProperty("naturalWidth", 1);
  await expect(
    page.getByRole("button", { name: "Changes 0", exact: true }),
  ).toBeVisible();
  expect(requests).toHaveLength(1);
});

test("keeps the placeholder and an editable note when a repository image cannot load, then retries on reopening", async ({
  page,
}) => {
  await mockGitHub(page);
  await serveNote(
    page,
    "blob1",
    "# Photos\n\n![Photo](image.png)\n\n![Again](./image.png)\n",
  );
  const requests = countImageRequests(page);
  await page.route(
    "https://api.github.com/repositories/1/git/blobs/image1",
    (route) => route.fulfill({ status: 403, json: { message: "Forbidden" } }),
  );
  await addRepository(page);
  await page.getByRole("button", { name: /README.md/ }).click();
  const placeholders = page.locator(".tiptap .image-placeholder");
  await expect(placeholders).toHaveText(["Photo", "Again"]);
  await expect(page.getByRole("img", { name: "Photo" })).toBeVisible();
  await expect.poll(() => requests.length).toBe(1);
  await page.locator(".tiptap h1").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" edited");
  await expect(page.locator(".tiptap h1")).toHaveText("Photos edited");
  await expect(
    page.getByText("Uncommitted changes", { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(placeholders).toHaveCount(2);
  await expect(
    page.locator(".tiptap img:not(.ProseMirror-separator)"),
  ).toHaveCount(0);
  expect(requests).toHaveLength(1);

  await page
    .getByRole("button", { name: /ideas/ })
    .filter({ has: page.locator("svg") })
    .first()
    .click();
  await page.getByRole("button", { name: /advanced.md/ }).click();
  await page.getByRole("button", { name: /README.md/ }).click();
  await expect(placeholders).toHaveText(["Photo", "Again"]);
  await expect.poll(() => requests.length).toBe(2);
  await expect(page.locator(".tiptap h1")).toHaveText("Photos edited");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Changes 1", exact: true }),
  ).toBeVisible();
});

test("saves a repository token for its copy and syncs with it after a reload", async ({
  page,
}) => {
  const token = "test-token-not-real";
  const writes = await mockGitHub(page, true);
  const authorizations: (string | undefined)[] = [];
  await page.route("https://api.github.com/**", async (route) => {
    authorizations.push(route.request().headers().authorization);
    await route.fallback();
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Add your first repository" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(
    "Public repositories download without a token.",
  );
  await expect(dialog.locator("#add-token-hint")).toContainText(
    "It is saved in this browser.",
  );
  await dialog.getByLabel("Repository address").fill("writer/notes");
  await dialog.getByLabel("Repository personal access token").fill(token);
  await dialog
    .getByRole("button", { name: "Add repository", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "notes", exact: true }),
  ).toBeVisible();
  expect(authorizations).toEqual(Array(6).fill(`Bearer ${token}`));
  expect(await savedToken(page, "1")).toBe(token);
  await page.getByRole("button", { name: /README.md/ }).click();
  await page.getByRole("button", { name: "Source", exact: true }).click();
  await page.getByLabel("Markdown source").fill("# Synced after reload\n");
  await expect(page.getByText("Saved on this device")).toBeVisible();

  await page.reload();
  await expect(
    page.getByRole("button", { name: "Changes 1", exact: true }),
  ).toBeVisible();
  expect(await savedToken(page, "1")).toBe(token);
  authorizations.length = 0;
  await page
    .getByRole("button", { name: "Repository settings", exact: true })
    .click();
  await expect(dialog).toContainText(
    "A repository token is saved for this repository in this browser.",
  );
  await expect(dialog).toContainText(
    "The token stays saved in this browser until you clear it or remove the local copy. Anything that can run script on this site, or anyone who can open this browser profile, can read it.",
  );
  await expect(
    dialog.getByLabel("Repository personal access token"),
  ).toHaveValue("");
  await dialog.getByRole("button", { name: "Close dialog" }).click();
  await page.getByRole("button", { name: /^Sync changes/ }).click();
  await fillAuthor(page);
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
        content: "# Synced after reload\n",
      },
    ],
  });
  expect(authorizations).toEqual(Array(5).fill(`Bearer ${token}`));
});

test("replaces and clears a saved repository token", async ({ page }) => {
  const writes = await mockGitHub(page);
  const authorizations: (string | undefined)[] = [];
  await page.route("https://api.github.com/**", async (route) => {
    authorizations.push(route.request().headers().authorization);
    await route.fallback();
  });
  await addRepository(page);
  const dialog = page.getByRole("dialog");
  const sync = page.getByRole("button", { name: "Sync changes", exact: true });
  const commit = page.getByRole("button", { name: "Commit and sync" });
  const settings = page.getByRole("button", {
    name: "Repository settings",
    exact: true,
  });
  await settings.click();
  await expect(dialog).toContainText(
    "No repository token is set. Sync needs one.",
  );
  await dialog.getByRole("button", { name: "Close dialog" }).click();
  await setRepositoryToken(page, "test-first-token");
  expect(await savedToken(page, "1")).toBe("test-first-token");
  await settings.click();
  await expect(
    dialog.getByRole("button", { name: "Replace token" }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Close dialog" }).click();
  await setRepositoryToken(page, "test-replacement-token");
  expect(await savedToken(page, "1")).toBe("test-replacement-token");

  await page.getByRole("button", { name: /README.md/ }).click();
  await page.getByRole("button", { name: "Source", exact: true }).click();
  await page.getByLabel("Markdown source").fill("# Replaced token\n");
  authorizations.length = 0;
  await sync.click();
  await fillAuthor(page);
  await commit.click();
  await expect(page.getByText("Synced 1 note to GitHub.")).toBeVisible();
  expect(writes).toHaveLength(3);
  expect(authorizations).toEqual(
    Array(5).fill("Bearer test-replacement-token"),
  );

  await page.getByLabel("Markdown source").fill("# After clearing\n");
  await settings.click();
  await dialog.getByRole("button", { name: "Clear token" }).click();
  await expect(dialog).toHaveCount(0);
  expect(await savedToken(page, "1")).toBeNull();
  for (const reload of [false, true]) {
    if (reload) {
      await page.reload();
      await expect(
        page.getByRole("button", { name: "Changes 1", exact: true }),
      ).toBeVisible();
    }
    await sync.click();
    await expect(dialog).toContainText(
      "Set a repository token in Repository settings before syncing.",
    );
    await expect(commit).toBeDisabled();
    await expect(
      dialog.getByRole("button", { name: "Open account" }),
    ).toHaveCount(0);
    await dialog.getByRole("button", { name: "Repository settings" }).click();
    await expect(dialog).toHaveAccessibleName("Repository settings");
    await expect(
      dialog.getByRole("button", { name: "Set token" }),
    ).toBeVisible();
    await dialog.getByRole("button", { name: "Close dialog" }).click();
  }
  expect(await savedToken(page, "1")).toBeNull();
  expect(writes).toHaveLength(3);
  expect(authorizations).toEqual(
    Array(5).fill("Bearer test-replacement-token"),
  );
});

test("removing a local copy deletes only its saved token", async ({ page }) => {
  await mockGitHub(page);
  await addRepository(page);
  await setRepositoryToken(page, "test-notes-token");
  await page.getByLabel("Add repository", { exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Repository address").fill("writer/other");
  await dialog
    .getByLabel("Repository personal access token")
    .fill("test-other-token");
  await dialog
    .getByRole("button", { name: "Add repository", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "other", exact: true }),
  ).toBeVisible();
  expect(await savedToken(page, "1")).toBe("test-notes-token");
  expect(await savedToken(page, "2")).toBe("test-other-token");

  await page.getByRole("button", { name: "notes writer", exact: true }).click();
  await page.getByRole("button", { name: "Remove local copy" }).click();
  await dialog.getByRole("button", { name: "Remove local copy" }).click();
  await expect(
    page.getByRole("heading", { name: "other", exact: true }),
  ).toBeVisible();
  expect(await savedToken(page, "1")).toBeNull();
  expect(await savedToken(page, "2")).toBe("test-other-token");
  await page.reload();
  await page
    .getByRole("button", { name: "Repository settings", exact: true })
    .click();
  await expect(
    dialog.getByRole("button", { name: "Replace token" }),
  ).toBeVisible();
});

test("remembers the commit author name and email after a reload", async ({
  page,
}) => {
  const writes = await mockGitHub(page);
  await addRepository(page);
  await setRepositoryToken(page);
  await page.getByRole("button", { name: /README.md/ }).click();
  await page.getByRole("button", { name: "Source", exact: true }).click();
  await page.getByLabel("Markdown source").fill("# Remember the author\n");
  const dialog = page.getByRole("dialog", { name: "Sync changes" });
  const sync = page.getByRole("button", { name: /^Sync changes/ });
  await sync.click();
  await expect(dialog.getByLabel("Author name")).toHaveValue("");
  await expect(dialog.getByLabel("Author email")).toHaveValue("");
  await fillAuthor(page);
  await dialog.getByRole("button", { name: "Close dialog" }).click();

  await page.reload();
  await expect(
    page.getByRole("button", { name: "Changes 1", exact: true }),
  ).toBeVisible();
  await sync.click();
  await expect(dialog.getByLabel("Author name")).toHaveValue("Writer");
  await expect(dialog.getByLabel("Author email")).toHaveValue(
    "writer@example.com",
  );
  await dialog.getByRole("button", { name: "Commit and sync" }).click();
  await expect(page.getByText("Synced 1 note to GitHub.")).toBeVisible();
  expect(writes[1].body).toMatchObject({
    author: { name: "Writer", email: "writer@example.com" },
  });
});

// Installs the fake clock before navigation, then opens README.md in Source with one pending edit.
async function openAutoSyncRepository(page: Page, token = true) {
  await page.clock.install();
  const writes = await mockGitHub(page);
  const requests: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.origin === "https://api.github.com")
      requests.push(`${request.method()} ${url.pathname}`);
  });
  await addRepository(page);
  if (token) await setRepositoryToken(page);
  await page.getByRole("button", { name: /README.md/ }).click();
  await page.getByRole("button", { name: "Source", exact: true }).click();
  const source = page.getByLabel("Markdown source");
  await source.fill("# Auto synced\n");
  await expect(page.getByText("Saved on this device")).toBeVisible();
  requests.length = 0;
  return { writes, requests, source };
}

async function setAutoSync(
  page: Page,
  change: (dialog: Locator) => Promise<unknown>,
) {
  await page.getByRole("button", { name: /^Sync changes/ }).click();
  const dialog = page.getByRole("dialog", { name: "Sync changes" });
  await change(dialog);
  await dialog.getByRole("button", { name: "Close dialog" }).click();
  await expect(dialog).toHaveCount(0);
}

async function turnOnAutoSync(page: Page, interval = "Every minute") {
  await setAutoSync(page, async (dialog) => {
    await fillAuthor(page);
    await dialog.getByRole("checkbox", { name: "Auto sync" }).check();
    await dialog.getByLabel("Interval").selectOption({ label: interval });
  });
}

// Lets a tick that was due finish before asserting that it sent nothing.
async function settle(page: Page) {
  await page.waitForTimeout(300);
}

const writePaths = (writes: { method: string; path: string }[]) =>
  writes.map(({ method, path }) => `${method} ${path}`);
const syncWrites = [
  "POST /repositories/1/git/trees",
  "POST /repositories/1/git/commits",
  "PATCH /repositories/1/git/refs/heads/main",
];

test("auto sync is off by default and commits nothing", async ({ page }) => {
  const { writes } = await openAutoSyncRepository(page);
  await setAutoSync(page, async (dialog) => {
    await fillAuthor(page);
    await expect(
      dialog.getByRole("checkbox", { name: "Auto sync" }),
    ).not.toBeChecked();
    const interval = dialog.getByLabel("Interval");
    await expect(interval).toBeDisabled();
    await expect(interval.locator("option:checked")).toHaveText(
      "Every 5 minutes",
    );
  });
  await page.clock.runFor("15:00");
  await settle(page);
  expect(writes).toEqual([]);
  await expect(
    page.getByRole("button", { name: "Changes 1", exact: true }),
  ).toBeVisible();
});

test("auto sync commits pending changes on the interval without interrupting the editor", async ({
  page,
}) => {
  const { writes, source } = await openAutoSyncRepository(page);
  await setAutoSync(page, async (dialog) => {
    await fillAuthor(page);
    const checkbox = dialog.getByRole("checkbox", { name: "Auto sync" });
    await expect(checkbox).toHaveAccessibleDescription(
      /auto sync downloads newer commits from main when the working copy is clean\. With local changes, it commits and pushes/,
    );
    await checkbox.check();
    await dialog.getByLabel("Interval").selectOption({ label: "Every minute" });
    await expect(dialog).toBeVisible();
    expect(writes).toEqual([]);
  });
  await source.focus();
  await page.clock.runFor("00:58");
  await settle(page);
  expect(writes).toEqual([]);
  await page.clock.runFor("00:03");
  await expect(
    page.getByText("Synced 1 note to GitHub. Commit newcommi."),
  ).toBeVisible();
  expect(writePaths(writes)).toEqual(syncWrites);
  expect(writes[0].body).toMatchObject({
    tree: [{ path: "README.md", content: "# Auto synced\n" }],
  });
  expect(writes[1].body).toMatchObject({
    message: "Update notes",
    author: { name: "Writer", email: "writer@example.com" },
    parents: ["head1"],
  });
  await expect(
    page.getByRole("button", { name: "Changes 0", exact: true }),
  ).toBeVisible();
  await expect(source).toBeEnabled();
  await expect(source).toBeFocused();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("auto sync applies interval changes and turning off straight away", async ({
  page,
}) => {
  const { writes, source } = await openAutoSyncRepository(page);
  await turnOnAutoSync(page, "Every 10 minutes");
  await page.clock.runFor("05:00");
  await settle(page);
  expect(writes).toEqual([]);
  await setAutoSync(page, (dialog) =>
    dialog.getByLabel("Interval").selectOption({ label: "Every minute" }),
  );
  await page.clock.runFor("01:01");
  await expect(page.getByText("Synced 1 note to GitHub.")).toBeVisible();
  expect(writePaths(writes)).toEqual(syncWrites);

  await setAutoSync(page, (dialog) =>
    dialog.getByRole("checkbox", { name: "Auto sync" }).uncheck(),
  );
  await source.fill("# Not synced automatically\n");
  await page.clock.runFor("15:00");
  await settle(page);
  expect(writes).toHaveLength(3);
  await expect(
    page.getByRole("button", { name: "Changes 1", exact: true }),
  ).toBeVisible();
});

test("auto sync skips silently when it cannot or should not sync", async ({
  page,
  context,
}) => {
  const { writes, requests, source } = await openAutoSyncRepository(
    page,
    false,
  );
  const dialog = page.getByRole("dialog");
  const expectSkipped = async () => {
    await page.clock.runFor("03:00");
    await settle(page);
    expect(requests).toEqual([]);
    await expect(page.locator(".alert")).toHaveCount(0);
  };
  await turnOnAutoSync(page);
  await expectSkipped();

  await setRepositoryToken(page);
  for (const email of ["writer@", ""]) {
    await setAutoSync(page, (sync) =>
      sync.getByLabel("Author email").fill(email),
    );
    await expectSkipped();
  }
  await setAutoSync(page, (sync) =>
    sync.getByLabel("Author email").fill("writer@example.com"),
  );

  await context.setOffline(true);
  await expect(page.getByText("Offline · keep writing")).toBeVisible();
  await expectSkipped();
  await context.setOffline(false);

  await page.getByRole("button", { name: /^Sync changes/ }).click();
  await expect(dialog).toBeVisible();
  await page.clock.runFor("03:00");
  await settle(page);
  expect(requests).toEqual([]);
  await dialog.getByRole("button", { name: "Close dialog" }).click();
  await page
    .getByRole("button", { name: "Repository settings", exact: true })
    .click();
  await expect(dialog).toBeVisible();
  await page.clock.runFor("03:00");
  await settle(page);
  expect(requests).toEqual([]);
  await dialog.getByRole("button", { name: "Close dialog" }).click();

  await source.fill("# A place for ideas\n\nStart writing here.\n");
  await expect(
    page.getByRole("button", { name: "Changes 0", exact: true }),
  ).toBeVisible();
  const branch = page.waitForRequest("**/git/ref/heads/main");
  await page.clock.runFor("01:01");
  await branch;
  await settle(page);
  expect(requests).toEqual([
    "GET /repositories/1",
    "GET /repositories/1/git/ref/heads/main",
  ]);
  expect(writes).toEqual([]);

  await source.fill("# Auto synced\n");
  await page.clock.runFor("01:01");
  await expect(page.getByText("Synced 1 note to GitHub.")).toBeVisible();
  expect(writePaths(writes)).toEqual(syncWrites);
});

test("auto sync downloads newer commits for a clean public copy", async ({
  page,
}) => {
  await page.clock.install();
  const writes = await mockGitHub(page);
  await addRepository(page);
  await page.getByRole("button", { name: /README.md/ }).click();
  const editor = page.getByRole("textbox", { name: "Note content" });
  await expect(editor).toContainText("A place for ideas");
  await setAutoSync(page, async (dialog) => {
    await expect(dialog.getByLabel("Author name")).toHaveValue("");
    await dialog.getByRole("checkbox", { name: "Auto sync" }).check();
    await dialog.getByLabel("Interval").selectOption({ label: "Every minute" });
  });
  await advanceRemote(page);
  await page.clock.runFor("01:01");
  await expect(
    page.getByText("Updated 1 note from GitHub", { exact: false }),
  ).toBeVisible();
  await expect(editor).toContainText("Changed on GitHub");
  await expect(
    page.getByRole("button", { name: "Changes 0", exact: true }),
  ).toBeVisible();
  expect(writes).toEqual([]);

  await page.reload();
  await page.getByRole("button", { name: /README.md/ }).click();
  await page.getByRole("button", { name: "Source", exact: true }).click();
  await expect(page.getByLabel("Markdown source")).toHaveValue(
    "# Changed on GitHub\n",
  );
});

test("auto sync leaves a local edit made during a download pending", async ({
  page,
}) => {
  await page.clock.install();
  const writes = await mockGitHub(page);
  await addRepository(page);
  await page.getByRole("button", { name: /README.md/ }).click();
  await page.getByRole("button", { name: "Source", exact: true }).click();
  const source = page.getByLabel("Markdown source");
  await advanceRemote(page);
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/git/blobs/readme2", async (route) => {
    await held;
    await route.fallback();
  });
  await turnOnAutoSync(page);
  const download = page.waitForRequest("**/git/blobs/readme2");
  await page.clock.runFor("01:01");
  await download;
  await source.fill("# Written during download\n");
  await expect(page.getByText("Saved on this device")).toBeVisible();
  const downloaded = page.waitForResponse("**/git/blobs/readme2");
  release();
  await downloaded;
  await settle(page);
  await expect(source).toHaveValue("# Written during download\n");
  await expect(
    page.getByRole("button", { name: "Changes 1", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Updated 1 note from GitHub", { exact: false }),
  ).toHaveCount(0);
  expect(writes).toEqual([]);
});

test("auto sync keeps edits made while it runs", async ({ page }) => {
  const { writes, source } = await openAutoSyncRepository(page);
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/git/commits", async (route) => {
    if (route.request().method() === "POST") await held;
    await route.fallback();
  });
  await turnOnAutoSync(page);
  const commit = page.waitForRequest(
    (request) =>
      request.method() === "POST" && request.url().endsWith("/git/commits"),
  );
  await page.clock.runFor("01:01");
  await commit;
  await source.evaluate((element: HTMLTextAreaElement) => {
    element.focus();
    element.setSelectionRange(element.value.length, element.value.length);
  });
  await page.keyboard.type("Typed while syncing.\n");
  const edited = "# Auto synced\nTyped while syncing.\n";
  await expect(source).toHaveValue(edited);

  await page.getByRole("button", { name: /^Sync changes/ }).click();
  const dialog = page.getByRole("dialog", { name: "Sync changes" });
  await expect(
    dialog.getByRole("button", { name: "Commit and sync" }),
  ).toBeDisabled();
  await dialog.getByRole("button", { name: "Close dialog" }).click();
  await page.getByRole("button", { name: "Remove local copy" }).click();
  const remove = page.getByRole("dialog", { name: "Remove local copy?" });
  await expect(
    remove.getByRole("button", { name: "Remove local copy" }),
  ).toBeDisabled();
  await remove.getByRole("button", { name: "Keep local copy" }).click();

  release();
  await expect(page.getByText("Synced 1 note to GitHub.")).toBeVisible();
  expect(writePaths(writes)).toEqual(syncWrites);
  expect(writes[0].body).toMatchObject({
    tree: [{ path: "README.md", content: "# Auto synced\n" }],
  });
  await expect(source).toHaveValue(edited);
  await expect(
    page.getByRole("button", { name: "Changes 1", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Saved on this device")).toBeVisible();

  await page.reload();
  await page.getByRole("button", { name: /README.md/ }).click();
  await page.getByRole("button", { name: "Source", exact: true }).click();
  await expect(source).toHaveValue(edited);
  await expect(
    page.getByRole("button", { name: "Changes 1", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Changes 1", exact: true }).click();
  await page.locator("summary").filter({ hasText: "README.md" }).click();
  await expect(page.locator(".diff pre").first()).toHaveText("# Auto synced");
});

test("auto sync shows a failure once and retries after a local change", async ({
  page,
}) => {
  const { requests, source } = await openAutoSyncRepository(page);
  await page.route("**/git/ref/heads/main", (route) =>
    route.fulfill({ json: { object: { sha: "someone-elses-commit" } } }),
  );
  await turnOnAutoSync(page);
  requests.length = 0;
  await page.clock.runFor("01:01");
  const alert = page.getByRole("alert");
  await expect(alert).toHaveCount(1);
  await expect(alert).toContainText("The remote branch has changed.");
  await page.getByRole("button", { name: "Dismiss error" }).click();
  await expect(alert).toHaveCount(0);
  const attempted = requests.length;
  expect(attempted).toBeGreaterThan(0);

  await page.clock.runFor("05:00");
  await settle(page);
  await expect(alert).toHaveCount(0);
  expect(requests).toHaveLength(attempted);

  await source.fill("# Try again\n");
  await page.clock.runFor("01:01");
  await expect(alert).toContainText("The remote branch has changed.");
  expect(requests.length).toBeGreaterThan(attempted);
  await expect(source).toHaveValue("# Try again\n");
});

test("remembers the auto sync setting after a reload", async ({ page }) => {
  await page.clock.install();
  await mockGitHub(page);
  await addRepository(page);
  await setAutoSync(page, async (dialog) => {
    await dialog.getByRole("checkbox", { name: "Auto sync" }).check();
    await dialog
      .getByLabel("Interval")
      .selectOption({ label: "Every 10 minutes" });
  });
  await page.reload();
  await page.getByRole("button", { name: /^Sync changes/ }).click();
  const dialog = page.getByRole("dialog", { name: "Sync changes" });
  await expect(
    dialog.getByRole("checkbox", { name: "Auto sync" }),
  ).toBeChecked();
  const interval = dialog.getByLabel("Interval");
  await expect(interval).toBeEnabled();
  await expect(interval.locator("option:checked")).toHaveText(
    "Every 10 minutes",
  );
  expect(
    await page.evaluate(() => [
      localStorage.getItem("git-note-auto-sync"),
      localStorage.getItem("git-note-auto-sync-interval"),
    ]),
  ).toEqual(["on", "10"]);
});

test("opens Sync changes with nothing to commit, online and offline", async ({
  page,
  context,
}) => {
  await page.clock.install();
  await mockGitHub(page);
  await addRepository(page);
  await setRepositoryToken(page);
  const sync = page.getByRole("button", { name: "Sync changes", exact: true });
  const dialog = page.getByRole("dialog", { name: "Sync changes" });
  for (const offline of [false, true]) {
    await context.setOffline(offline);
    await expect(sync).toBeEnabled();
    await sync.click();
    await expect(dialog).toContainText(
      "No local changes. There is nothing to commit.",
    );
    await expect(dialog).not.toContainText(/up to date/i);
    await expect(dialog).not.toContainText("Create one commit");
    await expect(
      dialog.getByRole("button", { name: "Commit and sync" }),
    ).toBeDisabled();
    await expect(
      dialog.getByRole("checkbox", { name: "Auto sync" }),
    ).toBeEnabled();
    await dialog.getByRole("button", { name: "Close dialog" }).click();
    await expect(dialog).toHaveCount(0);
  }
});

test("a clean working copy says GitHub was not checked instead of up to date", async ({
  page,
}) => {
  await mockGitHub(page, false, "writer/notes", "drafts");
  await addRepository(page);
  await page.getByRole("button", { name: "Changes 0", exact: true }).click();
  const pane = page.locator(".changes-pane");
  await expect(
    pane.getByRole("heading", { name: "No local changes.", exact: true }),
  ).toBeVisible();
  await expect(pane).toContainText(
    "Your working copy has no uncommitted changes. git-note has not checked GitHub for newer commits on drafts.",
  );
  await expect(pane).not.toContainText(/up to date/i);
});

test("explains offline why Commit and sync is disabled and recovers online", async ({
  page,
  context,
}) => {
  await mockGitHub(page);
  await addRepository(page);
  await setRepositoryToken(page);
  await page.getByRole("button", { name: /README.md/ }).click();
  await page.getByRole("button", { name: "Source", exact: true }).click();
  await page.getByLabel("Markdown source").fill("# Offline edit\n");
  await expect(page.getByText("Saved on this device")).toBeVisible();
  const notice =
    "You’re offline. Your changes are saved on this device and can be synced when the connection returns.";
  const sync = page.getByRole("button", { name: "Sync changes", exact: true });
  const dialog = page.getByRole("dialog", { name: "Sync changes" });
  const commit = dialog.getByRole("button", { name: "Commit and sync" });
  const status = dialog.locator("form [role=status]");

  await context.setOffline(true);
  await expect(sync).toBeEnabled();
  await sync.click();
  await expect(dialog.getByText(notice)).toBeVisible();
  await expect(commit).toBeDisabled();
  await expect(commit).toHaveAccessibleDescription(notice);

  await context.setOffline(false);
  await expect(dialog.getByText(notice)).toHaveCount(0);
  await expect(status).toBeEmpty();
  await expect(commit).toBeEnabled();
  await expect(commit).not.toHaveAttribute("aria-describedby");

  const region = await status.elementHandle();
  await context.setOffline(true);
  await expect(status.getByText(notice)).toBeVisible();
  expect(await region!.evaluate((element) => element.isConnected)).toBe(true);
  expect(await region!.textContent()).toBe(notice);
  await expect(commit).toBeDisabled();
});

test("offers no account connection or repository discovery", async ({
  page,
}) => {
  await mockGitHub(page);
  await page.goto("/");
  for (const name of [
    "GitHub account",
    "Connect account",
    "Open account",
    "Load repositories",
    "Connect an account to find private repositories",
  ])
    await expect(page.getByRole("button", { name })).toHaveCount(0);
  await page.getByRole("button", { name: "Add your first repository" }).click();
  const dialog = page.getByRole("dialog", { name: "Add a repository" });
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByRole("heading", { name: "Your GitHub repositories" }),
  ).toHaveCount(0);
  await expect(dialog.getByLabel("Filter GitHub repositories")).toHaveCount(0);
  await expect(
    dialog.getByRole("button", { name: /account|Load repositories/ }),
  ).toHaveCount(0);
});

test("keeps a saved repository token out of notes, exports, session storage and errors", async ({
  page,
}) => {
  const token = "test-token-not-real";
  await mockGitHub(page, true);
  await page.goto("/");
  await page.getByRole("button", { name: "Add your first repository" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Repository address").fill("writer/notes");
  await dialog.getByLabel("Repository personal access token").fill(token);
  await dialog
    .getByRole("button", { name: "Add repository", exact: true })
    .click();
  await page.getByRole("button", { name: /README.md/ }).click();
  await page.getByRole("button", { name: "Source", exact: true }).click();
  const source = page.getByLabel("Markdown source");
  await source.fill("# First sync\n");
  await page.getByRole("button", { name: /^Sync changes/ }).click();
  await fillAuthor(page);
  await page.getByRole("button", { name: "Commit and sync" }).click();
  await expect(page.getByText("Synced 1 note to GitHub.")).toBeVisible();

  await source.fill("# Rejected sync\n");
  await page.route("https://api.github.com/repositories/1", (route) =>
    route.fulfill({ status: 401, json: { message: `Bad token ${token}` } }),
  );
  await page.getByRole("button", { name: /^Sync changes/ }).click();
  await page.getByRole("button", { name: "Commit and sync" }).click();
  await expect(dialog.getByRole("alert")).toContainText("GitHub 401");
  expect(await page.locator("body").innerText()).not.toContain(token);
  await dialog.getByRole("button", { name: "Close dialog" }).click();
  expect(await page.locator("body").innerText()).not.toContain(token);

  const stored = await page.evaluate(async () => {
    const workspaces = await new Promise<unknown[]>((resolve, reject) => {
      const open = indexedDB.open("git-note-web");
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
    return JSON.stringify({ workspaces, sessionStorage });
  });
  expect(stored).toContain("Rejected sync");
  expect(stored).not.toContain(token);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export local notes" }).click();
  const exported = await readFile(await (await download).path(), "utf8");
  expect(exported).toContain("Rejected sync");
  expect(exported).not.toContain(token);
  expect(await savedToken(page, "1")).toBe(token);
});

test("keeps using a repository token that cannot be saved in this browser", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      get() {
        throw new DOMException("Storage unavailable", "SecurityError");
      },
    });
  });
  const token = "test-token-not-real";
  const writes = await mockGitHub(page, true);
  const authorizations: (string | undefined)[] = [];
  await page.route("https://api.github.com/**", async (route) => {
    authorizations.push(route.request().headers().authorization);
    await route.fallback();
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Add your first repository" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Repository address").fill("writer/notes");
  await dialog.getByLabel("Repository personal access token").fill(token);
  await dialog
    .getByRole("button", { name: "Add repository", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "notes", exact: true }),
  ).toBeVisible();
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("could not be saved in this browser");
  await expect(alert).not.toContainText(token);

  await page.getByRole("button", { name: /README.md/ }).click();
  await page.getByRole("button", { name: "Source", exact: true }).click();
  await page.getByLabel("Markdown source").fill("# Kept in memory\n");
  await page.getByRole("button", { name: /^Sync changes/ }).click();
  await fillAuthor(page);
  await page.getByRole("button", { name: "Commit and sync" }).click();
  await expect(page.getByText("Synced 1 note to GitHub.")).toBeVisible();
  expect(writes).toHaveLength(3);
  expect(authorizations).toEqual(Array(11).fill(`Bearer ${token}`));

  await page.getByRole("button", { name: "Remove local copy" }).click();
  await dialog.getByRole("button", { name: "Remove local copy" }).click();
  await expect(alert).toContainText(
    "The repository token could not be removed from this browser.",
  );
  await expect(alert).not.toContainText(token);
});

test("isolates repository tokens and applies changes on the next operation", async ({
  page,
  context,
}, testInfo) => {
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
  await add.first().click();
  const address = page.getByLabel("Repository address");
  const tokenStatus = dialog.locator("#add-token-status");
  await expect(tokenInput).toHaveAttribute("type", "password");
  await expect(tokenInput).toBeDisabled();
  await address.fill("writer/notes");
  await tokenInput.fill(repositoryToken);
  await address.fill("https://github.com/Writer/Notes.git");
  await expect(tokenInput).toHaveValue(repositoryToken);
  await expect(tokenInput).toBeEditable();
  expect(credentials).toEqual([]);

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

  await address.fill("writer/other");
  await expect(tokenInput).toHaveValue(repositoryToken);
  await expect(tokenInput).not.toBeEditable();
  await expect(tokenStatus).toContainText("Restore writer/notes");
  await expect(tokenStatus).toContainText("download anonymously.");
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
  await address.fill("writer/notes");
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
  expect(credentials.splice(0)).toEqual(Array(6).fill(undefined));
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
  await fillAuthor(page);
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
  await expect(dialog).toContainText(
    "Set a repository token in Repository settings before syncing.",
  );
  await expect(commit).toBeDisabled();
  expect(credentials).toEqual([]);
  await dialog.getByRole("button", { name: "Close dialog" }).click();

  await context.setOffline(true);
  await expect(sync).toBeEnabled();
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
  expect(await savedToken(page, "1")).toBeNull();
  expect(await savedToken(page, "2")).toBe(otherToken);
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
  let releaseLookup!: () => void;
  const lookup = new Promise<void>((resolve) => {
    releaseLookup = resolve;
  });
  await page.route(
    "https://api.github.com/repos/writer/notes",
    async (route) => {
      await lookup;
      await route.fulfill({ json: reused });
    },
  );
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

  await page.getByLabel("Add repository", { exact: true }).click();
  const dialog = page.getByRole("dialog");
  await page.setViewportSize({ width: 390, height: 360 });
  await dialog.getByLabel("Repository address").fill("writer/notes");
  const submit = dialog.getByRole("button", {
    name: "Add repository",
    exact: true,
  });
  await submit.click();
  await expect(submit).toBeDisabled();
  const body = dialog.locator(".dialog-body");
  expect(await body.evaluate((element) => element.scrollTop)).toBeGreaterThan(
    0,
  );
  const status = dialog
    .getByRole("status")
    .filter({ hasText: "Downloading repository…" });
  await expect(status).toBeInViewport({ ratio: 1 });
  const [statusBounds, bodyBounds] = await Promise.all([
    status.boundingBox(),
    body.boundingBox(),
  ]);
  expect(bodyBounds!.y).toBeGreaterThanOrEqual(
    statusBounds!.y + statusBounds!.height,
  );
  await page.screenshot({
    path: testInfo.outputPath("repository-download-loading.png"),
  });
  releaseLookup();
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
    await fillAuthor(page);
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
      const open = indexedDB.open("git-note-web");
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

const newerReleaseMarker =
  '<meta name="git-note-test-release" content="newer" />';

async function openControlledApp(page: Page) {
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: "Add your first repository" }),
  ).toBeEnabled();
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
}

function shellCaches(page: Page) {
  return page.evaluate(async () =>
    Promise.all(
      (await caches.keys()).map(async (name) => {
        const cache = await caches.open(name);
        const shell = await cache.match("/index.html");
        return {
          name,
          html: shell ? await shell.text() : null,
          urls: (await cache.keys()).map(
            (request) => new URL(request.url).pathname,
          ),
        };
      }),
    ),
  );
}

// Serves the built page as a newer release: it carries a marker and loads the
// real entry script under a hashed name the original build does not have.
async function routeNewerRelease(
  page: Page,
  context: BrowserContext,
  abortNewAsset = false,
) {
  const origin = new URL(page.url()).origin;
  const newAssetRequests: string[] = [];
  await context.route(
    (url) =>
      url.origin === origin && ["/", "/index.html"].includes(url.pathname),
    async (route) => {
      const response = await route.fetch();
      const html = (await response.text())
        .replace(/\/assets\/(index-[^".]+)\.js/, "/assets/$1-newer.js")
        .replace("<head>", `<head>${newerReleaseMarker}`);
      await route.fulfill({ response, body: html });
    },
  );
  await context.route(/\/assets\/index-[^/]+-newer\.js$/, async (route) => {
    newAssetRequests.push(route.request().url());
    if (abortNewAsset) return route.abort();
    const response = await route.fetch({
      url: route.request().url().replace("-newer.js", ".js"),
    });
    await route.fulfill({ response });
  });
  return newAssetRequests;
}

test("serves the newer release loaded online after an offline reload", async ({
  page,
  context,
}) => {
  await openControlledApp(page);
  expect(await shellCaches(page)).toHaveLength(1);
  await routeNewerRelease(page, context);
  await page.reload();
  await expect(page.locator('meta[name="git-note-test-release"]')).toHaveCount(
    1,
  );
  await expect(
    page.getByRole("button", { name: "Add your first repository" }),
  ).toBeEnabled();
  await expect
    .poll(async () =>
      (await shellCaches(page)).map(({ html, urls }) => ({
        newer: html?.includes(newerReleaseMarker),
        newAsset: urls.some((url) => url.endsWith("-newer.js")),
      })),
    )
    .toEqual([{ newer: true, newAsset: true }]);

  await context.unrouteAll();
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('meta[name="git-note-test-release"]')).toHaveCount(
    1,
  );
  await expect(
    page.getByRole("button", { name: "Add your first repository" }),
  ).toBeVisible();
  await expect(page.getByText("Offline · keep writing")).toBeVisible();
});

test("keeps the previous offline copy when a release refresh fails", async ({
  page,
  context,
}) => {
  await openControlledApp(page);
  const [original] = await shellCaches(page);
  const newAssetRequests = await routeNewerRelease(page, context, true);
  await page.reload();
  await expect(page.locator('meta[name="git-note-test-release"]')).toHaveCount(
    1,
  );
  // The page and the worker's refresh each request the new asset once.
  await expect.poll(() => newAssetRequests.length).toBeGreaterThanOrEqual(2);
  await expect.poll(() => shellCaches(page)).toEqual([original]);

  await context.unrouteAll();
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByText("Offline · keep writing")).toBeVisible();
  await expect(page.locator('meta[name="git-note-test-release"]')).toHaveCount(
    0,
  );
  await expect(
    page.getByRole("button", { name: "Add your first repository" }),
  ).toBeVisible();
});

test("lists and restores a pending deletion after an offline reload", async ({
  page,
  context,
}) => {
  await mockGitHub(page);
  await openControlledApp(page);
  await downloadRepository(page);
  await page.getByRole("button", { name: /README.md/ }).click();
  await page.getByRole("button", { name: "Delete note", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Delete note?" })
    .getByRole("button", { name: "Delete note" })
    .click();
  const changesTab = page.getByRole("button", { name: /^Changes/ });
  await expect(changesTab).toHaveText("Changes 1");

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByText("Offline · keep writing")).toBeVisible();
  await expect(changesTab).toHaveText("Changes 1");
  await changesTab.click();
  const change = page.locator("details", { hasText: "README.md" });
  await expect(change.locator(".change-kind.deleted")).toHaveText("D");
  await expect(change.locator("summary")).toContainText("Deleted");
  await change.locator("summary").click();
  await change.getByRole("button", { name: "Restore README.md" }).click();
  await expect(page.getByText("No local changes.")).toBeVisible();
  await page.getByRole("button", { name: /^Notes \d/ }).click();
  await page.getByRole("button", { name: /README.md/ }).click();
  await expect(
    page.getByRole("textbox", { name: "Note content" }),
  ).toContainText("A place for ideas");
});

test("preserves an exact .git repository name and its verified ID for its token", async ({
  page,
}, testInfo) => {
  const repository = "writer/notes.git";
  const oldToken = "test-stale-repository-token";
  const newToken = "test-token-not-real";
  await mockGitHub(page, true, repository);
  const metadataPath = "/repositories/1";
  const manualPath = `/repos/${repository}`;
  let resolvedId = 1;
  const requests: { path: string; authorization?: string }[] = [];
  await page.route("https://api.github.com/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    requests.push({ path, authorization: request.headers().authorization });
    if (path !== metadataPath && path !== manualPath) return route.fallback();
    await route.fulfill({
      json: { id: resolvedId, full_name: repository, default_branch: "main" },
    });
  });

  await page.goto("/");
  await page.getByRole("button", { name: "Add your first repository" }).click();
  const dialog = page.getByRole("dialog");
  const address = dialog.getByLabel("Repository address");
  const token = dialog.getByLabel("Repository personal access token");
  const submit = dialog.getByRole("button", {
    name: "Add repository",
    exact: true,
  });
  await address.fill(repository);
  await token.fill(oldToken);
  await address.fill(`https://github.com/${repository}`);
  await expect(address).toHaveAccessibleDescription(
    "This URL could refer to two repositories. Enter the intended repository’s current owner/repository address.",
  );
  await expect(token).toHaveValue(oldToken);
  await expect(submit).toBeDisabled();
  await address.press("Enter");
  await address.evaluate((input: HTMLInputElement) =>
    input.form!.requestSubmit(),
  );
  await expect(submit).toBeDisabled();
  expect(requests).toEqual([]);
  await address.fill("writer/other");
  await expect(token).not.toBeEditable();
  await expect(dialog.locator("#add-token-status")).toContainText(
    `Restore ${repository} to use it.`,
  );
  await address.fill(repository);
  await expect(token).toBeEditable();
  await submit.click();
  const alert = dialog.getByRole("alert");
  await expect(alert).toContainText("GitHub 404");
  expect(requests.splice(0)).toEqual([
    { path: manualPath, authorization: `Bearer ${oldToken}` },
    {
      path: "/repositories/1/git/ref/heads/main",
      authorization: `Bearer ${oldToken}`,
    },
  ]);

  resolvedId = 2;
  await submit.click();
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
    "Close and reopen Add a repository. Enter the intended repository’s current owner/repository address, then enter its token if needed.",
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
  await expect
    .poll(() => requests)
    .toEqual([
      expectedMetadataRequest,
      expectedMetadataRequest,
      { path: metadataPath, authorization: undefined },
    ]);
  await expect(alert).toContainText("GitHub returned a different repository");
  requests.length = 0;

  await close.click();
  await page.getByRole("button", { name: "Add your first repository" }).click();
  await expect(address).toHaveValue("");
  await expect(token).toHaveValue("");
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

test("discards a canceled Add draft before using a pasted clone URL", async ({
  page,
}) => {
  await mockGitHub(page);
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
  const add = page.getByRole("button", { name: "Add your first repository" });
  const dialog = page.getByRole("dialog");
  const address = dialog.getByLabel("Repository address");
  const token = dialog.getByLabel("Repository personal access token");
  await add.click();
  for (const dismiss of [
    () => dialog.getByRole("button", { name: "Close dialog" }).click(),
    () => page.keyboard.press("Escape"),
  ]) {
    await address.fill("writer/notes.git");
    await token.fill("test-discarded-token");
    await dismiss();
    await expect(dialog).toHaveCount(0);
    await add.click();
    await expect(address).toHaveValue("");
    await expect(token).toHaveValue("");
  }

  await address.fill("https://github.com/writer/notes.git");
  await expect(address).not.toHaveAttribute("aria-invalid");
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

for (const credential of ["anonymous", "override"]) {
  test(`keeps the resolved repository across ${credential} download retries and token changes`, async ({
    page,
  }) => {
    await mockGitHub(page);
    let metadataId = 1;
    let failBlob = true;
    const originalToken = "test-original-repository-token";
    const replacementToken = "test-replacement-token";
    const requests: { path: string; authorization?: string }[] = [];
    const metadataPath = "/repos/writer/notes";
    const canonicalName = "writer/notes";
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

    await submit.click();
    const alert = dialog.getByRole("alert");
    await expect(alert).toContainText("GitHub 404");
    await expectDownload(
      metadataPath,
      credential === "override" ? originalToken : undefined,
    );
    await expect(page.locator(".workspace-list .workspace")).toHaveCount(0);

    metadataId = 2;
    await tokenInput.fill("");
    await submit.click();
    await expect(alert).toContainText("GitHub 404");
    await expectDownload("/repositories/1");

    await address.fill(canonicalName);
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

test("blocks an address that has identified different repositories", async ({
  page,
}) => {
  await mockGitHub(page);
  let rejectRef = true;
  const requests: { path: string; authorization?: string }[] = [];
  await page.route(
    /https:\/\/api\.github\.com\/(repos|repositories)\//,
    async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      requests.push({ path, authorization: request.headers().authorization });
      if (path === "/repos/writer/notes" || path === "/repos/writer/public")
        return route.fulfill({
          json: {
            id: path.endsWith("/notes") ? 1 : 2,
            full_name: "writer/other",
            default_branch: "main",
          },
        });
      if (path === "/repositories/2")
        return route.fulfill({
          json: {
            id: 2,
            full_name: "writer/renamed-other",
            default_branch: "main",
          },
        });
      if (rejectRef && path.endsWith("/git/ref/heads/main"))
        return route.fulfill({ status: 404, json: {} });
      await route.fallback();
    },
  );

  await page.goto("/");
  await page.getByRole("button", { name: "Add your first repository" }).click();
  const dialog = page.getByRole("dialog");
  const address = dialog.getByLabel("Repository address");
  const token = dialog.getByLabel("Repository personal access token");
  const submit = dialog.getByRole("button", {
    name: "Add repository",
    exact: true,
  });
  await address.fill("writer/notes");
  await token.fill("test-notes-token");
  await submit.click();
  await expect.poll(() => requests.length).toBe(2);
  await expect(dialog.getByRole("alert")).toContainText("GitHub 404");
  expect(requests.splice(0)).toEqual([
    { path: "/repos/writer/notes", authorization: "Bearer test-notes-token" },
    {
      path: "/repositories/1/git/ref/heads/main",
      authorization: "Bearer test-notes-token",
    },
  ]);
  await address.fill("writer/public");
  await dialog.getByRole("button", { name: "Discard token" }).click();
  await token.fill("test-public-token");
  await submit.click();
  await expect.poll(() => requests.length).toBe(2);
  await expect(dialog.getByRole("alert")).toContainText("GitHub 404");
  expect(requests.splice(0)).toEqual([
    { path: "/repos/writer/public", authorization: "Bearer test-public-token" },
    {
      path: "/repositories/2/git/ref/heads/main",
      authorization: "Bearer test-public-token",
    },
  ]);

  await address.fill("writer/other");
  await expect(address).toHaveAccessibleDescription(
    "This address has identified different repositories. Enter the intended repository’s current owner/repository address.",
  );
  await expect(token).toHaveValue("test-public-token");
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

  await address.fill("writer/public");
  await token.fill("test-other-token");
  rejectRef = false;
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
  const address = dialog.getByLabel("Repository address");
  const submit = dialog.getByRole("button", {
    name: "Add repository",
    exact: true,
  });
  await address.fill("writer/notes");
  await tokenInput.fill(rejectedToken);
  await expect(address).toBeEnabled();
  await submit.click();
  try {
    await expect(address).toBeDisabled();
    await expect(dialog).toHaveAccessibleName("Add a repository");
  } finally {
    releaseDownload();
  }
  const alert = dialog.getByRole("alert");
  await expect(alert).toContainText("GitHub 404");
  await expect(alert).not.toContainText(rejectedToken);
  await expect(tokenInput).toHaveValue(rejectedToken);
  await expect(address).toBeEnabled();
  await tokenInput.fill("test-token-not-real");
  await submit.click();
  await expect(page.getByRole("button", { name: /README.md/ })).toBeVisible();
});

test("keeps private notes and pending edits offline with a saved repository token", async ({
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
      const open = indexedDB.open("git-note-web");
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
    return JSON.stringify({ workspaces, sessionStorage, cachedURLs });
  });
  expect(persisted).toContain("Synced without an account");
  expect(persisted).not.toContain("test-token-not-real");
  expect(persisted).not.toContain("api.github.com");
  expect(
    await page.evaluate(() =>
      Object.entries(localStorage).filter(([, value]) =>
        value.includes("test-token-not-real"),
      ),
    ),
  ).toEqual([["git-note-repository-token:1", "test-token-not-real"]]);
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
  await expect(page.getByLabel("Appearance")).toBeVisible();
  await expect(page.getByRole("button", { name: "Changes 3" })).toBeVisible();
  await page
    .getByRole("button", { name: "Repository settings", exact: true })
    .click();
  await expect(
    page.getByText(
      "A repository token is saved for this repository in this browser.",
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Replace token", exact: true }),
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
  ).toBeEnabled();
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
    await expect(sync).toBeEnabled();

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
    await expect(sync).toBeEnabled();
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
  await expect(page.getByLabel("Search notes")).toBeVisible();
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
  await setRepositoryToken(page);
  await page.getByRole("button", { name: /README.md/ }).click();
  await page.getByRole("button", { name: "Source", exact: true }).click();
  await page.getByLabel("Markdown source").fill("# Keep my edits");
  await page.route("**/git/ref/heads/main", (route) =>
    route.fulfill({ json: { object: { sha: "someone-elses-commit" } } }),
  );
  await page.getByRole("button", { name: /^Sync changes/ }).click();
  await fillAuthor(page);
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

const githubAdvancedNote = "---\ntitle: Metadata\n---\n\n# Advanced note\n";
// Moves main on GitHub to head2, whose tree holds the given README.md and ideas/advanced.md.
async function advanceRemote(
  page: Page,
  { readme = "# Changed on GitHub\n", advanced = githubAdvancedNote } = {},
) {
  await page.route("**/git/ref/heads/main", (route) =>
    route.fulfill({ json: { object: { sha: "head2" } } }),
  );
  await page.route("**/git/commits/head2", (route) =>
    route.fulfill({ json: { tree: { sha: "tree2" } } }),
  );
  await page.route(
    (url) => url.pathname.endsWith("/git/trees/tree2"),
    (route) =>
      route.fulfill({
        json: {
          truncated: false,
          tree: [
            { path: "README.md", type: "blob", mode: "100644", sha: "readme2" },
            { path: "ideas", type: "tree", mode: "040000", sha: "folder2" },
            {
              path: "ideas/advanced.md",
              type: "blob",
              mode: "100644",
              sha: "advanced2",
            },
            { path: "image.png", type: "blob", mode: "100644", sha: "image1" },
          ],
        },
      }),
  );
  for (const [sha, text] of [
    ["readme2", readme],
    ["advanced2", advanced],
  ])
    await page.route(`**/git/blobs/${sha}`, (route) =>
      route.fulfill({
        json: {
          encoding: "base64",
          content: Buffer.from(text).toString("base64"),
        },
      }),
    );
}

async function editReadme(page: Page, text: string) {
  await page.getByRole("button", { name: /README.md/ }).click();
  await page.getByRole("button", { name: "Source", exact: true }).click();
  await page.getByLabel("Markdown source").fill(text);
  await expect(page.getByText("Saved on this device")).toBeVisible();
}

async function openUpdateFromSync(page: Page) {
  await page.getByRole("button", { name: /^Sync changes/ }).click();
  await page
    .getByRole("dialog", { name: "Sync changes" })
    .getByRole("button", { name: "Update from GitHub" })
    .click();
  return page.getByRole("dialog", { name: "Update from GitHub" });
}

test("recovers from a moved remote branch with Update from GitHub, keeps my version and syncs on the new head", async ({
  page,
}) => {
  const writes = await mockGitHub(page);
  await addRepository(page);
  await setRepositoryToken(page);
  await editReadme(page, "# My local edit\n");
  await advanceRemote(page);
  await page.getByRole("button", { name: /^Sync changes/ }).click();
  await fillAuthor(page);
  const sync = page.getByRole("dialog", { name: "Sync changes" });
  await sync.getByRole("button", { name: "Commit and sync" }).click();
  const alert = sync.locator(".alert.error");
  await expect(alert).toContainText(
    "The remote branch has changed. Your edits are safe locally.",
  );
  await expect(alert).not.toContainText(/export|outside git-note|fresh copy/i);
  await alert.getByRole("button", { name: "Update from GitHub" }).click();

  const update = page.getByRole("dialog", { name: "Update from GitHub" });
  const conflict = update.getByRole("group", { name: "README.md" });
  await expect(conflict.locator(".diff > div").first()).toContainText(
    "GitHub’s version# Changed on GitHub",
  );
  await expect(conflict.locator(".diff > div").last()).toContainText(
    "Your version# My local edit",
  );
  const apply = update.getByRole("button", { name: "Apply update" });
  await expect(apply).toBeDisabled();
  await conflict.getByRole("radio", { name: "Keep my version" }).check();
  await apply.click();
  await expect(update).toHaveCount(0);
  await expect(
    page.getByText(
      "Updated 0 notes from GitHub and kept 1 local change. Commit head2.",
    ),
  ).toBeVisible();
  await expect(page.getByLabel("Markdown source")).toHaveValue(
    "# My local edit\n",
  );
  await page.getByRole("button", { name: "Changes 1", exact: true }).click();
  await expect(page.locator("details", { hasText: "README.md" })).toContainText(
    "Modified",
  );
  await expect(page.locator(".changes-note")).toContainText(
    "use Update from GitHub in Sync changes to get newer commits",
  );

  await page.getByRole("button", { name: /^Sync changes/ }).click();
  await sync.getByRole("button", { name: "Commit and sync" }).click();
  await expect(page.getByText("Synced 1 note to GitHub.")).toBeVisible();
  expect(writes.find((w) => w.path.endsWith("/git/trees"))?.body).toEqual({
    base_tree: "tree2",
    tree: [
      {
        path: "README.md",
        mode: "100644",
        type: "blob",
        content: "# My local edit\n",
      },
    ],
  });
  expect(writes.find((w) => w.path.endsWith("/git/commits"))?.body).toEqual(
    expect.objectContaining({ parents: ["head2"] }),
  );
});

test("Use GitHub's version replaces my edit and survives a reload", async ({
  page,
}) => {
  const writes = await mockGitHub(page);
  await addRepository(page);
  await editReadme(page, "# My local edit\n");
  await advanceRemote(page);
  const update = await openUpdateFromSync(page);
  const conflict = update.getByRole("group", { name: "README.md" });
  await conflict.getByRole("radio", { name: "Use GitHub’s version" }).check();
  await update.getByRole("button", { name: "Apply update" }).click();
  await expect(update).toHaveCount(0);
  await expect(
    page.getByText(
      "Updated 1 note from GitHub and kept 0 local changes. Commit head2.",
    ),
  ).toBeVisible();
  await expect(page.getByLabel("Markdown source")).toHaveValue(
    "# Changed on GitHub\n",
  );
  await expect(
    page.getByRole("button", { name: "Changes 0", exact: true }),
  ).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: /README.md/ }).click();
  await page.getByRole("button", { name: "Source", exact: true }).click();
  await expect(page.getByLabel("Markdown source")).toHaveValue(
    "# Changed on GitHub\n",
  );
  await expect(
    page.getByRole("button", { name: "Changes 0", exact: true }),
  ).toBeVisible();
  expect(writes).toEqual([]);
});

test("applies a GitHub change to another note without asking and keeps my edit", async ({
  page,
}) => {
  await mockGitHub(page);
  await addRepository(page);
  await editReadme(page, "# My local edit\n");
  await advanceRemote(page, {
    readme: "# A place for ideas\n\nStart writing here.\n",
    advanced: "# Advanced, edited on GitHub\n",
  });
  const update = await openUpdateFromSync(page);
  await expect(update).toHaveCount(0);
  await expect(
    page.getByText(
      "Updated 1 note from GitHub and kept 1 local change. Commit head2.",
    ),
  ).toBeVisible();
  await expect(page.getByLabel("Markdown source")).toHaveValue(
    "# My local edit\n",
  );
  await page
    .getByRole("button", { name: /ideas/ })
    .filter({ has: page.locator("svg") })
    .first()
    .click();
  await page.getByRole("button", { name: /advanced.md/ }).click();
  await expect(
    page.getByRole("textbox", { name: "Note content" }),
  ).toContainText("Advanced, edited on GitHub");
  await expect(
    page.getByRole("button", { name: "Changes 1", exact: true }),
  ).toBeVisible();
});

test("cancelling the conflict dialog leaves the copy as it was", async ({
  page,
}) => {
  const writes = await mockGitHub(page);
  await addRepository(page);
  await setRepositoryToken(page);
  await editReadme(page, "# My local edit\n");
  await advanceRemote(page);
  const update = await openUpdateFromSync(page);
  const conflict = update.getByRole("group", { name: "README.md" });
  await conflict.getByRole("radio", { name: "Use GitHub’s version" }).check();
  await update.getByRole("button", { name: "Cancel" }).click();
  await expect(update).toHaveCount(0);
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Changes 1", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: /README.md/ }).click();
  await page.getByRole("button", { name: "Source", exact: true }).click();
  await expect(page.getByLabel("Markdown source")).toHaveValue(
    "# My local edit\n",
  );
  // The head was not advanced, so sync is still refused.
  await page.getByRole("button", { name: /^Sync changes/ }).click();
  await fillAuthor(page);
  await page.getByRole("button", { name: "Commit and sync" }).click();
  await expect(page.getByRole("alert")).toContainText(
    "The remote branch has changed.",
  );
  expect(writes).toEqual([]);
});

test("reports an unchanged branch as already up to date without further requests", async ({
  page,
}) => {
  const writes = await mockGitHub(page);
  await addRepository(page);
  await editReadme(page, "# My local edit\n");
  const requests: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.origin === "https://api.github.com")
      requests.push(`${request.method()} ${url.pathname}`);
  });
  const update = await openUpdateFromSync(page);
  await expect(update).toHaveCount(0);
  await expect(
    page.getByText("Already up to date with GitHub. Nothing changed."),
  ).toBeVisible();
  expect(requests).toEqual([
    "GET /repositories/1",
    "GET /repositories/1/git/ref/heads/main",
  ]);
  expect(writes).toEqual([]);
  await expect(page.getByLabel("Markdown source")).toHaveValue(
    "# My local edit\n",
  );
});

test("a failed request during the update changes nothing", async ({ page }) => {
  await mockGitHub(page);
  await addRepository(page);
  await setRepositoryToken(page);
  await editReadme(page, "# My local edit\n");
  await advanceRemote(page);
  await page.route(
    (url) => url.pathname.endsWith("/git/trees/tree2"),
    (route) => route.fulfill({ status: 500, json: { message: "Oops" } }),
  );
  const update = await openUpdateFromSync(page);
  await expect(update.getByRole("alert")).toContainText("GitHub 500.");
  await update.getByRole("button", { name: "Close dialog" }).click();
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Changes 1", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: /README.md/ }).click();
  await page.getByRole("button", { name: "Source", exact: true }).click();
  await expect(page.getByLabel("Markdown source")).toHaveValue(
    "# My local edit\n",
  );
  await page.getByRole("button", { name: /^Sync changes/ }).click();
  await fillAuthor(page);
  await page.getByRole("button", { name: "Commit and sync" }).click();
  await expect(page.getByRole("alert")).toContainText(
    "The remote branch has changed.",
  );
});

test("offers Update from GitHub without a token or changes, only while online", async ({
  page,
  context,
}) => {
  await mockGitHub(page);
  await addRepository(page);
  await page.getByRole("button", { name: "Sync changes", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Sync changes" });
  await expect(dialog).toContainText("No local changes.");
  await expect(dialog).toContainText("Set a repository token");
  const update = dialog.getByRole("button", { name: "Update from GitHub" });
  await expect(update).toBeEnabled();
  await context.setOffline(true);
  await expect(update).toBeDisabled();
  await context.setOffline(false);
  await expect(update).toBeEnabled();
});

for (const width of [390, 360])
  test(`keeps the Sync changes actions visible on one line each at ${width} pixels`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await mockGitHub(page);
    await addRepository(page);
    // Without a token the dialog is at its tallest and its body scrolls.
    await page.getByRole("button", { name: /^Sync changes/ }).click();
    const dialog = page.getByRole("dialog", { name: "Sync changes" });
    const card = (await dialog.boundingBox())!;
    for (const name of ["Update from GitHub", "Commit and sync"]) {
      const box = (await dialog.getByRole("button", { name }).boundingBox())!;
      // A one-line label keeps the button at most 40 pixels tall; a wrapped one is taller.
      expect(box.height).toBeLessThanOrEqual(40);
      expect(box.y).toBeGreaterThanOrEqual(card.y);
      expect(box.y + box.height).toBeLessThanOrEqual(card.y + card.height);
    }
  });

test("an auto sync refused by a moved branch offers Update from GitHub in the page banner", async ({
  page,
}) => {
  await openAutoSyncRepository(page);
  await advanceRemote(page);
  await turnOnAutoSync(page);
  await page.clock.runFor("01:01");
  const banner = page.locator("main > .alert.error");
  await expect(banner).toContainText("The remote branch has changed.");
  await banner.getByRole("button", { name: "Update from GitHub" }).click();
  await expect(
    page
      .getByRole("dialog", { name: "Update from GitHub" })
      .getByRole("group", { name: "README.md" }),
  ).toContainText("# Auto synced");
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

test("live System changes preserve dialog input, editor selections, and a saved repository token", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  const writes = await mockGitHub(page, true);
  await page.goto("/");
  const root = page.locator("html");
  await page.getByRole("button", { name: "Add your first repository" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Repository address").fill("writer/notes");
  const token = dialog.getByLabel("Repository personal access token");
  await token.fill("test-token-not-real");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(dialog).toHaveCSS("background-color", "rgb(39, 34, 48)");
  expect(
    await dialog.evaluate(
      (el) => getComputedStyle(el, "::backdrop").backgroundColor,
    ),
  ).toBe("rgba(8, 6, 13, 0.76)");
  await expect(token).toBeFocused();
  await expect(token).toHaveValue("test-token-not-real");
  await dialog
    .getByRole("button", { name: "Add repository", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "notes", exact: true }),
  ).toBeVisible();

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

  await expect(page.getByText("Saved on this device")).toBeVisible();
  await page.reload();
  const sync = page.getByRole("button", { name: "Sync changes", exact: true });
  const commit = page.getByRole("button", { name: "Commit and sync" });
  const openPendingSync = async () => {
    await page.getByRole("button", { name: /^Notes \d+$/ }).click();
    await page.getByRole("button", { name: /README.md/ }).click();
    await expect(rich).toContainText("Theme edit");
    await page.getByRole("button", { name: /^Changes/ }).click();
    await expect(page.getByText("1 changed file waiting")).toBeVisible();
    await page.locator("summary").press("Space");
    await expect(page.locator(".diff")).toContainText("Theme edit");
    await sync.click();
  };

  await openPendingSync();
  await expect(commit).toBeEnabled();
  await expect(dialog).not.toContainText("Set a repository token");
  await dialog.getByRole("button", { name: "Close dialog" }).click();
  await page
    .getByRole("button", { name: "Repository settings", exact: true })
    .click();
  await dialog.getByRole("button", { name: "Clear token" }).click();
  for (const reload of [false, true]) {
    if (reload) await page.reload();
    await openPendingSync();
    await expect(dialog).toContainText(
      "Set a repository token in Repository settings before syncing.",
    );
    await expect(commit).toBeDisabled();
    await dialog.getByRole("button", { name: "Repository settings" }).click();
    await expect(dialog).toHaveAccessibleName("Repository settings");
    await expect(dialog).toContainText(
      "No repository token is set. Sync needs one.",
    );
    await dialog.getByRole("button", { name: "Close dialog" }).click();
  }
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
    const search = page.getByLabel("Search notes");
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
      await markdown.fill(
        "# Updated note\n\n[git-note](https://example.com)\n",
      );
      await write.click();
      const link = editor.getByRole("link", { name: "git-note" });
      await expect(link).toHaveCSS("text-decoration-line", "underline");
      await expectContrast(link);
      expect(
        await editor.evaluate((el) => el.getBoundingClientRect().right),
      ).toBeLessThanOrEqual(
        await page.locator("html").evaluate((el) => el.clientWidth),
      );

      await page
        .getByRole("button", { name: "Repository settings", exact: true })
        .click();
      const dialog = page.getByRole("dialog");
      const token = dialog.getByLabel("Repository personal access token");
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
    const newFolder = page.getByRole("button", {
      name: "New folder",
      exact: true,
    });
    await expect(newFolder).toBeEnabled();
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await expect(newFolder).toHaveCSS("color-scheme", scheme);
      await newFolder.hover();
      await expect(newFolder.and(page.locator(":hover"))).toBeVisible();
      await expect(newFolder).toHaveCSS("outline-style", "dashed");
      await expectContrast(newFolder);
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
    await page.route(
      "https://api.github.com/repos/writer/missing",
      async (route) => {
        await pendingRequest;
        await route.fulfill({ status: 404, json: { message: "Not Found" } });
      },
    );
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

    await page.getByLabel("Add repository", { exact: true }).click();
    await page.getByLabel("Repository address").fill("writer/missing");
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Add repository", exact: true })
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
