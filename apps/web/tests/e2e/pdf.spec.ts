import { test, expect, type Page, type Route } from "@playwright/test";

// A hand-written PDF: one line of Helvetica text per page, optionally with active content.
function makePdf(
  texts: string[],
  {
    openAction,
    link,
    encrypted,
  }: { openAction?: string; link?: string; encrypted?: boolean } = {},
) {
  const objects: string[] = [];
  const firstPage = 4;
  const annotation = firstPage + texts.length * 2;
  objects.push(
    `<< /Type /Catalog /Pages 2 0 R${
      openAction ? ` /OpenAction << /S /JavaScript /JS (${openAction}) >>` : ""
    } >>`,
    `<< /Type /Pages /Kids [${texts
      .map((_, i) => `${firstPage + i * 2} 0 R`)
      .join(" ")}] /Count ${texts.length} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  );
  for (const [i, text] of texts.entries()) {
    const stream = `BT /F1 18 Tf 30 100 Td (${text}) Tj ET`;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 3 0 R >> >> /Contents ${
        firstPage + i * 2 + 1
      } 0 R${link ? ` /Annots [${annotation} 0 R]` : ""} >>`,
      `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    );
  }
  if (link)
    objects.push(
      `<< /Type /Annot /Subtype /Link /Rect [0 0 300 200] /Border [0 0 0] /A << /S /URI /URI (${link}) >> >>`,
    );
  let body = "%PDF-1.4\n";
  const offsets = objects.map((object, i) => {
    const offset = body.length;
    body += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  body += offsets
    .map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`)
    .join("");
  // A user password check that the empty password never passes.
  const encryption = encrypted
    ? ` /Encrypt << /Filter /Standard /V 1 /R 2 /O <${"ab".repeat(32)}> /U <${"cd".repeat(32)}> /P -4 >> /ID [<${"01".repeat(16)}> <${"01".repeat(16)}>]`
    : "";
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R${encryption} >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, "latin1");
}

const guide = makePdf(["First page of the guide", "Second page"]);
const blob = (bytes: Buffer) => ({
  json: { encoding: "base64", content: bytes.toString("base64") },
});

async function mockGitHub(page: Page, pdfSize = guide.length) {
  await page.route("https://api.github.com/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    let body: unknown;
    if (path === "/repos/writer/notes" || path === "/repositories/1")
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
          { path: "docs", type: "tree", mode: "040000", sha: "folder1" },
          {
            path: "docs/Notes.md",
            type: "blob",
            mode: "100644",
            sha: "blob2",
          },
          {
            path: "docs/Guide.pdf",
            type: "blob",
            mode: "100644",
            sha: "pdf1",
            size: pdfSize,
          },
        ],
      };
    else if (path.endsWith("/git/blobs/blob1"))
      body = blob(Buffer.from("# Home\n")).json;
    else if (path.endsWith("/git/blobs/blob2"))
      body = blob(Buffer.from("# Notes\n\nA note beside the PDF.\n")).json;
    else
      return route.fulfill({
        status: 404,
        json: { message: `Unexpected path ${path}` },
      });
    await route.fulfill({ json: body });
  });
}

// Registered after the general mock, so it answers the PDF's blob request.
async function servePdf(page: Page, response: Parameters<Route["fulfill"]>[0]) {
  const requests: string[] = [];
  await page.route(
    "https://api.github.com/repositories/1/git/blobs/pdf1",
    async (route) => {
      requests.push(route.request().url());
      await route.fulfill(response);
    },
  );
  return requests;
}

async function recordViolations(page: Page) {
  const messages: string[] = [];
  page.on("console", (message) => {
    if (/Content Security Policy/i.test(message.text()))
      messages.push(message.text());
  });
  await page.addInitScript(() => {
    const list: string[] = [];
    (window as unknown as { __violations: string[] }).__violations = list;
    document.addEventListener("securitypolicyviolation", (event) =>
      list.push(`${event.violatedDirective} ${event.blockedURI}`),
    );
  });
  return async () => [
    ...messages,
    ...(await page.evaluate(
      () => (window as unknown as { __violations: string[] }).__violations,
    )),
  ];
}

async function openDocs(page: Page) {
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
  await expect(pdfRow(page)).toHaveCount(0);
  await page.getByRole("button", { name: "docs", exact: true }).click();
}

const pdfRow = (page: Page) =>
  page.getByRole("button", { name: /^Guide\.pdf/ });
const viewer = (page: Page) =>
  page.getByRole("region", { name: "PDF viewer: Guide.pdf" });

test("lists a repository PDF in its folder and matches it by name", async ({
  page,
}) => {
  await mockGitHub(page);
  await openDocs(page);
  const row = pdfRow(page);
  await expect(row).toBeVisible();
  await expect(row).toContainText(/PDF · \d+ KB/);
  await expect(row.locator("svg")).toHaveClass(/lucide-file-type/);
  await expect(
    page.getByRole("button", { name: /^Notes\.md/ }).locator("svg"),
  ).toHaveClass(/lucide-file-text/);
  // It sits inside the docs folder: one level deep, and hidden when docs is collapsed.
  await expect(row).toHaveCSS("--depth", "1");
  const docs = page.getByRole("button", { name: "docs", exact: true });
  await expect(docs).toHaveAttribute("aria-expanded", "true");
  await docs.click();
  await expect(row).toHaveCount(0);
  await docs.click();
  await expect(row).toBeVisible();
  await expect(page.getByText("2 notes in this repository")).toBeVisible();

  const search = page.getByLabel("Search notes");
  await docs.click();
  await search.fill("guide");
  await expect(row).toBeVisible();
  await expect(docs).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("button", { name: /^Notes\.md/ })).toHaveCount(0);
  await search.fill("zzz");
  await expect(row).toHaveCount(0);
  await expect(
    page.getByText("No matching notes, PDFs or folders."),
  ).toBeVisible();
});

test("opens a PDF, renders every page under the CSP, and returns to a note", async ({
  page,
}) => {
  const violations = await recordViolations(page);
  await mockGitHub(page);
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(
    "https://api.github.com/repositories/1/git/blobs/pdf1",
    async (route) => {
      await held;
      await route.fulfill(blob(guide));
    },
  );
  await openDocs(page);
  await pdfRow(page).click();
  await expect(pdfRow(page)).toHaveClass(/active/);
  await expect(viewer(page).getByText("Loading PDF…")).toBeVisible();
  await expect(viewer(page)).toContainText("docs/Guide.pdf");
  release();

  const pages = viewer(page).locator("canvas");
  await expect(pages).toHaveCount(2);
  await expect(
    viewer(page).getByRole("img", { name: "Page 1 of 2" }),
  ).toBeVisible();
  await viewer(page)
    .getByRole("img", { name: "Page 2 of 2" })
    .scrollIntoViewIfNeeded();
  await expect(viewer(page).getByText("Loading PDF…")).toHaveCount(0);
  const pane = (await viewer(page).boundingBox())!;
  for (const name of ["Page 1 of 2", "Page 2 of 2"]) {
    const canvas = viewer(page).getByRole("img", { name });
    await expect
      .poll(() => canvas.evaluate((c: HTMLCanvasElement) => c.width))
      .toBeGreaterThan(0);
    const box = (await canvas.boundingBox())!;
    expect(box.width).toBeGreaterThan(0);
    expect(box.width).toBeLessThanOrEqual(pane.width);
  }
  // The first page is drawn: some pixels are not blank.
  await expect
    .poll(() =>
      viewer(page)
        .getByRole("img", { name: "Page 1 of 2" })
        .evaluate((c: HTMLCanvasElement) => {
          const data = c
            .getContext("2d")!
            .getImageData(0, 0, c.width, c.height).data;
          return data.some((value, i) => i % 4 !== 3 && value < 128);
        }),
    )
    .toBe(true);
  await expect(page.locator("iframe, object, embed")).toHaveCount(0);
  expect(await violations()).toEqual([]);

  await page.getByRole("button", { name: /^Notes\.md/ }).click();
  await expect(
    page.getByRole("region", { name: "Markdown editor" }),
  ).toBeVisible();
  await expect(viewer(page)).toHaveCount(0);
  await expect(pdfRow(page)).not.toHaveClass(/active/);
});

test("viewing a PDF creates no change and stores no PDF bytes", async ({
  page,
}) => {
  await mockGitHub(page);
  await servePdf(page, blob(guide));
  await openDocs(page);
  await pdfRow(page).click();
  await expect(
    viewer(page).getByRole("img", { name: "Page 1 of 2" }),
  ).toBeVisible();
  await expect(viewer(page).getByText("Loading PDF…")).toHaveCount(0);

  await expect(
    page.getByRole("button", { name: "Changes 0", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Changes 0", exact: true }).click();
  await expect(page.getByText("No local changes.")).toBeVisible();

  const stored = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("git-note-web");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const records = await new Promise<Record<string, unknown>[]>(
      (resolve, reject) => {
        const request = db
          .transaction("workspaces")
          .objectStore("workspaces")
          .getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      },
    );
    db.close();
    const containsPdf = (value: unknown): boolean => {
      if (typeof value === "string") return value.includes("%PDF-");
      if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) {
        const bytes = new Uint8Array(
          ArrayBuffer.isView(value) ? value.buffer : value,
        );
        return new TextDecoder("latin1").decode(bytes).includes("%PDF-");
      }
      if (value && typeof value === "object")
        return Object.values(value).some(containsPdf);
      return false;
    };
    return {
      count: records.length,
      images: records.flatMap((r) => (r.images as unknown[] | undefined) ?? [])
        .length,
      containsPdf: records.some(containsPdf),
    };
  });
  expect(stored).toEqual({ count: 1, images: 0, containsPdf: false });
});

test("refuses a PDF over 25 MB without requesting it", async ({ page }) => {
  await mockGitHub(page, 25 * 1024 * 1024 + 1);
  const requests = await servePdf(page, blob(guide));
  await openDocs(page);
  await expect(pdfRow(page)).toContainText("PDF · 25.0 MB");
  await pdfRow(page).click();
  await expect(viewer(page).getByRole("alert")).toHaveText(
    "This PDF is too large to show here (over 25 MB).",
  );
  await expect(viewer(page).locator("canvas")).toHaveCount(0);
  expect(requests).toEqual([]);
});

test("refuses a file that is not a PDF", async ({ page }) => {
  await mockGitHub(page);
  await servePdf(
    page,
    blob(Buffer.from("<html><body>Not a PDF</body></html>")),
  );
  await openDocs(page);
  await pdfRow(page).click();
  await expect(viewer(page).getByRole("alert")).toHaveText(
    "This file is not a valid PDF.",
  );
  await expect(viewer(page).locator("canvas")).toHaveCount(0);
  await expect(page.locator("main > .alert")).toHaveCount(0);
});

test("shows the GitHub guidance in the viewer when the PDF cannot be fetched", async ({
  page,
}) => {
  await mockGitHub(page);
  await servePdf(page, { status: 404, json: { message: "Not Found" } });
  await openDocs(page);
  await pdfRow(page).click();
  await expect(viewer(page).getByRole("alert")).toHaveText(
    "GitHub 404. Check the repository address, branch, and token access.",
  );
  await expect(page.locator("main > .alert")).toHaveCount(0);
  await page.getByRole("button", { name: /^Notes\.md/ }).click();
  await expect(
    page.getByRole("region", { name: "Markdown editor" }),
  ).toBeVisible();
});

test("refuses a password-protected PDF without asking for a password", async ({
  page,
}) => {
  const dialogs: string[] = [];
  page.on("dialog", async (dialog) => {
    dialogs.push(dialog.message());
    await dialog.dismiss();
  });
  await mockGitHub(page);
  await servePdf(page, blob(makePdf(["Secret"], { encrypted: true })));
  await openDocs(page);
  await pdfRow(page).click();
  await expect(viewer(page).getByRole("alert")).toHaveText(
    "This PDF is password-protected and can't be shown.",
  );
  await expect(viewer(page).locator("canvas, input")).toHaveCount(0);
  expect(dialogs).toEqual([]);
});

test("shows a message when pdf.js cannot read the file", async ({ page }) => {
  await mockGitHub(page);
  await servePdf(page, blob(Buffer.from("%PDF-1.7\nnot really a document")));
  await openDocs(page);
  await pdfRow(page).click();
  await expect(viewer(page).getByRole("alert")).toHaveText(
    "This PDF could not be displayed.",
  );
  await expect(page.locator("main > .alert")).toHaveCount(0);
});

test("a PDF that finishes loading after another file opens never appears", async ({
  page,
}) => {
  await mockGitHub(page);
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(
    "https://api.github.com/repositories/1/git/blobs/pdf1",
    async (route) => {
      await held;
      await route.fulfill(blob(guide));
    },
  );
  await openDocs(page);
  await pdfRow(page).click();
  await expect(viewer(page).getByText("Loading PDF…")).toBeVisible();
  await page.getByRole("button", { name: /^Notes\.md/ }).click();
  await expect(
    page.getByRole("region", { name: "Markdown editor" }),
  ).toBeVisible();
  release();
  await page.waitForTimeout(500);
  await expect(viewer(page)).toHaveCount(0);
  await expect(page.locator("canvas")).toHaveCount(0);
  await expect(
    page.getByRole("region", { name: "Markdown editor" }),
  ).toBeVisible();
});

test("shows a message offline instead of requesting the PDF", async ({
  page,
  context,
}) => {
  await mockGitHub(page);
  const requests = await servePdf(page, blob(guide));
  await openDocs(page);
  await context.setOffline(true);
  await pdfRow(page).click();
  await expect(viewer(page).getByRole("alert")).toHaveText(
    "You're offline. PDFs are fetched from GitHub when opened; reconnect to view this one.",
  );
  expect(requests).toEqual([]);
  await context.setOffline(false);
  await expect(
    viewer(page).getByRole("img", { name: "Page 1 of 2" }),
  ).toBeVisible();
  expect(requests).toHaveLength(1);
});

test("the PDF viewer fits a phone screen and goes back to the list", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockGitHub(page);
  await servePdf(page, blob(guide));
  await openDocs(page);
  await pdfRow(page).click();
  const back = page.getByRole("button", { name: "Back to notes" });
  await expect(back).toBeVisible();
  await expect(page.getByLabel("Search notes")).toBeHidden();
  const canvas = viewer(page).getByRole("img", { name: "Page 1 of 2" });
  await expect(canvas).toBeVisible();
  const box = (await canvas.boundingBox())!;
  expect(box.width).toBeGreaterThan(0);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await back.click();
  await expect(viewer(page)).toHaveCount(0);
  await expect(page.getByLabel("Search notes")).toBeVisible();
  await expect(pdfRow(page)).toBeVisible();
});

test("active content in a PDF stays inert", async ({ page }) => {
  const violations = await recordViolations(page);
  const external: string[] = [];
  await page.route("https://attacker.invalid/**", async (route) => {
    external.push(route.request().url());
    await route.abort();
  });
  const dialogs: string[] = [];
  page.on("dialog", async (dialog) => {
    dialogs.push(dialog.message());
    await dialog.dismiss();
  });
  page.on("popup", (popup) => external.push(popup.url()));
  await mockGitHub(page);
  await servePdf(
    page,
    blob(
      makePdf(["Click anywhere", "Second page"], {
        openAction:
          "app.alert\\(1\\); this.submitForm\\('https://attacker.invalid/form'\\)",
        link: "https://attacker.invalid/",
      }),
    ),
  );
  await openDocs(page);
  await pdfRow(page).click();
  const canvas = viewer(page).getByRole("img", { name: "Page 1 of 2" });
  await expect(canvas).toBeVisible();
  await expect(viewer(page).getByText("Loading PDF…")).toHaveCount(0);
  await canvas.click();
  await page.waitForTimeout(500);
  expect(external).toEqual([]);
  expect(dialogs).toEqual([]);
  await expect(viewer(page).locator("a[href], a")).toHaveCount(0);
  await expect(
    viewer(page).locator("input, textarea, select, iframe, object, embed"),
  ).toHaveCount(0);
  expect(page.url()).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/);
  expect(await violations()).toEqual([]);
});
