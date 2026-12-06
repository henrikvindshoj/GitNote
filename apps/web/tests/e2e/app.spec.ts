import { test, expect, type Locator, type Page } from "@playwright/test";

async function mockGitHub(page: Page) {
  const writes: { method: string; path: string; body: unknown }[] = [];
  await page.route("https://api.github.com/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    if (method !== "GET")
      writes.push({ method, path, body: request.postDataJSON() });
    let body: unknown;
    if (path === "/user") body = { id: 7, login: "writer" };
    else if (path === "/user/repos")
      body = [
        {
          id: 1,
          full_name: "writer/notes",
          default_branch: "main",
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
    else if (path === "/repos/writer/notes")
      body = { id: 1, full_name: "writer/notes", default_branch: "main" };
    else if (path.endsWith("/git/ref/heads/main"))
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
async function addRepository(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Add your first repository" }).click();
  await page.getByLabel("Repository address").fill("writer/notes");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Add repository", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "notes", exact: true }),
  ).toBeVisible();
}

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
  await expect(page.getByText("Saved on this device")).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: /README.md/ }).click();
  await page.getByRole("button", { name: "Source", exact: true }).click();
  await expect(page.getByLabel("Markdown source")).toHaveValue(
    source.replace(/\r\n/g, "\n"),
  );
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

test("works offline after the application shell is cached", async ({
  page,
  context,
}) => {
  await mockGitHub(page);
  await addRepository(page);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await expect(page.getByRole("button", { name: /README.md/ })).toBeVisible();
  await page.emulateMedia({ colorScheme: "dark" });
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByText("Offline · keep writing")).toBeVisible();
  const root = page.locator("html");
  await expect(root).toHaveCSS("background-color", "rgb(25, 22, 31)");
  await page.getByLabel("Appearance").selectOption("light");
  await page.getByRole("button", { name: /README.md/ }).click();
  await page.getByRole("button", { name: "Source", exact: true }).click();
  await page.getByLabel("Markdown source").fill("# Written offline");
  await expect(page.getByText("Saved on this device")).toBeVisible();
  await page.reload();
  await expect(root).toHaveCSS("background-color", "rgb(250, 250, 249)");
  await expect(page.getByLabel("Appearance")).toHaveValue("light");
  await page.getByRole("button", { name: /README.md/ }).click();
  await expect(
    page.getByRole("textbox", { name: "Note content" }),
  ).toContainText("Written offline");
  await expect(
    page.getByRole("button", { name: /^Sync changes/ }),
  ).toBeDisabled();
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

test("live System changes preserve dialog input and editor selections", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await mockGitHub(page);
  await addRepository(page);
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
  await expect(
    page.getByRole("button", { name: "GitHub account", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: /^Changes/ }).click();
  await expect(page.getByText("1 changed file waiting")).toBeVisible();
  await page.locator("summary").press("Space");
  await expect(page.locator(".diff")).toContainText("Theme edit");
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
      await expectKeyboardFocus(page.getByRole("button", { name: "Bold" }));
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
      await expectKeyboardFocus(row);
      await row.press("Space");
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

test("selected rows visibly disable during a request in both palettes", async ({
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
    await expectContrast(sync);
  }
  const workspace = page.locator(".workspace.active");
  const note = page.getByRole("button", { name: /README.md/ });
  await note.click();
  await page.getByRole("button", { name: "Source", exact: true }).click();
  const modes = page.locator(".segmented button");
  const selectedMode = modes.and(page.locator('[aria-pressed="true"]'));
  const inactiveMode = modes.and(page.locator('[aria-pressed="false"]'));
  await page.getByLabel("Markdown source").fill("# Pending change");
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
    for (const colors of enabled) {
      await page.emulateMedia({ colorScheme: colors.scheme });
      await expect(workspace).not.toHaveCSS(
        "background-color",
        colors.workspace,
      );
      await expect(note).not.toHaveCSS("background-color", colors.note);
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
});
