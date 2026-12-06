import { test, expect, type Page } from "@playwright/test";

async function mockGitHub(
  page: Page,
  privateRepository = false,
  repository = "writer/notes",
  branch = "main",
) {
  const writes: { method: string; path: string; body: unknown }[] = [];
  await page.route("https://api.github.com/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    if (
      privateRepository &&
      path.startsWith("/repos/") &&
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
      ];
    else if (path === `/repos/${repository}`)
      body = {
        id: 1,
        full_name: repository,
        default_branch: branch,
        private: privateRepository,
      };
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
  const editorPane = page.locator(".editor-pane");
  const originalWidth = (await editorPane.boundingBox())!.width;
  await toggle.click();
  expect((await editorPane.boundingBox())!.width).toBeGreaterThan(
    originalWidth,
  );
  await toggle.click();
  expect((await editorPane.boundingBox())!.width).toBe(originalWidth);
  await expect(
    sidebar.getByRole("button", { name: /notes writer/ }),
  ).toHaveClass(/active/);
  await expect(page.getByText("No uncommitted changes")).toBeVisible();
  await page.getByRole("button", { name: "Source", exact: true }).click();
  await expect(page.getByLabel("Markdown source")).toHaveValue(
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
  await expect(toggle).toHaveAccessibleName("Hide sidebar");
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
  await expect(page.getByLabel("Markdown source")).toHaveValue(
    "---\ntitle: Metadata\n---\n\n# Advanced note\n",
  );
  await expect(
    page.getByRole("button", { name: "Write", exact: true }),
  ).toBeDisabled();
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

test("toggles the sidebar and edits a downloaded private note offline while signed out", async ({
  page,
  context,
}) => {
  await mockGitHub(page, true);
  await page.goto("/");
  await page.getByRole("button", { name: /GitHub account/ }).click();
  await page.getByLabel("Personal access token").fill("test-token-not-real");
  await page
    .getByRole("button", { name: "Connect account", exact: true })
    .click();
  await expect(page.getByText("Connected as writer.")).toBeVisible();
  await downloadRepository(page);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await expect(page.getByRole("button", { name: /README.md/ })).toBeVisible();
  await context.setOffline(true);
  const githubRequests: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).hostname === "api.github.com")
      githubRequests.push(request.url());
  });
  await page.reload();
  await expect(page.getByText("Offline · keep writing")).toBeVisible();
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
  await page.getByRole("button", { name: "Source", exact: true }).click();
  await page.getByLabel("Markdown source").fill("# Written offline");
  await page.getByRole("button", { name: "Hide sidebar" }).click();
  await page.getByRole("button", { name: "Show sidebar" }).click();
  await expect(
    page.getByRole("button", { name: /GitHub account/ }),
  ).toBeVisible();
  await expect(page.getByText("Saved on this device")).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: /README.md/ }).click();
  await expect(
    page.getByRole("textbox", { name: "Note content" }),
  ).toContainText("Written offline");
  await expect(
    page.getByRole("button", { name: /^Sync changes/ }),
  ).toBeDisabled();
  expect(githubRequests).toEqual([]);
});

test.describe("compact repository header", () => {
  test.use({ hasTouch: true });

  test("fits long names on one row and reveals them without native popovers", async ({
    page,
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
      [header.getByRole("button", { name, exact: true }), "Repository", name],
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
