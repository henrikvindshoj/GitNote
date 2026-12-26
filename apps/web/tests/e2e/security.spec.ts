import { test, expect } from "@playwright/test";

const payloads = [
  '<img src="https://attacker.invalid/pixel" onerror="window.__securityXSS=1">',
  '<svg onload="window.__securityXSS=1"></svg>',
  "[click](javascript:window.__securityXSS=1)",
  "[click](data:text/html,<script>window.__securityXSS=1</script>)",
  "![tracking](https://attacker.invalid/pixel)",
  "[click](java&#x73;cript:alert(1))",
  '<iframe srcdoc="<script>window.__securityXSS=1</script>"></iframe>',
];

for (const [index, content] of payloads.entries()) {
  test(`untrusted Markdown payload ${index + 1} stays inert`, async ({
    page,
  }) => {
    const external: string[] = [];
    await page.route("https://attacker.invalid/**", async (route) => {
      external.push(route.request().url());
      await route.abort();
    });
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
          id: "security-fixture",
          fullName: "test/security",
          branch: "main",
          head: "fixture",
          tree: "fixture",
          entries: [],
          notes: [{ path: "payload.md", content, base: content }],
          directories: [],
          updatedAt: new Date().toISOString(),
        });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    }, content);
    await page.reload();
    await page.getByRole("button", { name: /payload.md/ }).click();
    await expect(page.locator(".editor-pane")).toBeVisible();
    expect(
      await page.evaluate(
        () => (window as unknown as Record<string, unknown>).__securityXSS,
      ),
    ).toBeUndefined();
    await expect(
      page.locator(
        ".editor-pane img:not(.ProseMirror-separator), .editor-pane iframe, .editor-pane script",
      ),
    ).toHaveCount(0);
    const hrefs = await page
      .locator(".tiptap a")
      .evaluateAll((nodes) =>
        nodes.map((node) => node.getAttribute("href") || ""),
      );
    expect(
      hrefs.some((href) => /^(javascript|data|vbscript):/i.test(href)),
    ).toBe(false);
    expect(external).toEqual([]);
  });
}

test("a relative image with no stored file loads nothing", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (request) => requests.push(request.url()));
  await page.goto("/");
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("git-note-web", 1);
      request.onupgradeneeded = () =>
        request.result.createObjectStore("workspaces", { keyPath: "id" });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("workspaces", "readwrite");
      const content = "![x](images/a.png)\n";
      tx.objectStore("workspaces").put({
        id: "security-fixture",
        fullName: "test/security",
        branch: "main",
        head: "fixture",
        tree: "fixture",
        entries: [],
        notes: [{ path: "payload.md", content, base: content }],
        directories: [],
        updatedAt: new Date().toISOString(),
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  });
  await page.reload();
  await page.getByRole("button", { name: /payload.md/ }).click();
  await expect(page.locator(".tiptap .image-placeholder")).toHaveText("x");
  await expect(
    page.locator(".editor-pane img:not(.ProseMirror-separator)"),
  ).toHaveCount(0);
  await page.waitForLoadState("networkidle");
  expect(requests.filter((url) => url.includes("/images/"))).toEqual([]);
});

test("a relative note link never navigates the browser", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("git-note-web", 1);
      request.onupgradeneeded = () =>
        request.result.createObjectStore("workspaces", { keyPath: "id" });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("workspaces", "readwrite");
      const content =
        "[sibling](Other%20note.md) [up](../../escape.md) [root](/root.md)\n";
      tx.objectStore("workspaces").put({
        id: "security-fixture",
        fullName: "test/security",
        branch: "main",
        head: "fixture",
        tree: "fixture",
        entries: [],
        notes: [{ path: "payload.md", content, base: content }],
        directories: [],
        updatedAt: new Date().toISOString(),
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  });
  await page.reload();
  await page.getByRole("button", { name: /payload.md/ }).click();
  await expect(page.locator(".tiptap a")).toHaveCount(3);
  const url = page.url();
  const opened: string[] = [];
  const navigations: string[] = [];
  const requests: string[] = [];
  context.on("page", (other) => opened.push(other.url()));
  page.on("framenavigated", (frame) => navigations.push(frame.url()));
  page.on("request", (request) => requests.push(request.url()));
  const clickLinks = async () => {
    for (const name of ["sibling", "up", "root"]) {
      const link = page.locator(".tiptap a", { hasText: name });
      await link.click();
      await link.click({ button: "middle" });
      await link.click({ modifiers: ["ControlOrMeta"] });
      await link.click({ modifiers: ["Shift"] });
    }
  };
  await clickLinks();
  await page.locator(".tiptap a", { hasText: "up" }).click();
  await page.getByRole("button", { name: "Open linked note" }).click();
  await expect(page.getByRole("alert")).toContainText(
    "That note could not be found in this working copy.",
  );
  // A read-only editor leaves links to the browser, as while the app is busy.
  await page
    .locator(".tiptap")
    .evaluate((dom) =>
      (
        dom as unknown as { editor: { setEditable: (on: boolean) => void } }
      ).editor.setEditable(false),
    );
  await expect(page.locator(".tiptap")).toHaveAttribute(
    "contenteditable",
    "false",
  );
  await clickLinks();
  await page.waitForLoadState("networkidle");
  expect(opened).toEqual([]);
  expect(navigations).toEqual([]);
  expect(requests).toEqual([]);
  expect(page.url()).toBe(url);
});

test("production preview enforces headers and blocks executable inline content", async ({
  page,
  request,
}) => {
  const response = await request.get("/");
  const headers = response.headers();
  expect(headers["content-security-policy"]).toContain(
    "frame-ancestors 'none'",
  );
  expect(headers["content-security-policy"]).toContain(
    "connect-src 'self' https://api.github.com",
  );
  expect(headers["x-content-type-options"]).toBe("nosniff");
  expect(headers["referrer-policy"]).toBe("no-referrer");
  await page.goto("/");
  await page.evaluate(() => {
    const script = document.createElement("script");
    script.textContent = "window.__securityInline = true";
    document.body.append(script);
  });
  expect(
    await page.evaluate(
      () => (window as unknown as Record<string, unknown>).__securityInline,
    ),
  ).toBeUndefined();
});
