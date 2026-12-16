import { describe, expect, it } from "vitest";
import {
  describePdf,
  hasPdfSignature,
  isPdf,
  maxPdfBytes,
  pdfWithinLimit,
  viewablePdfs,
} from "../src/pdf";
import type { TreeEntry, Workspace } from "../src/model";

const ascii = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));
const blob = (path: string, mode = "100644"): TreeEntry => ({
  path,
  mode,
  type: "blob",
  sha: `sha-${path}`,
});
const workspace = (entries: TreeEntry[]): Workspace => ({
  id: "1",
  fullName: "writer/notes",
  branch: "main",
  head: "head1",
  tree: "tree1",
  entries,
  notes: [],
  directories: [],
  updatedAt: "2026-01-01T00:00:00Z",
});

describe("PDF detection", () => {
  it.each(["guide.pdf", "docs/Guide.PDF", "a/b/c.Pdf"])("matches %s", (path) =>
    expect(isPdf(path)).toBe(true),
  );
  it.each(["guide.pdfx", "note.md", "README", "pdf"])(
    "does not match %s",
    (path) => expect(isPdf(path)).toBe(false),
  );
});

describe("viewable PDF entries", () => {
  it("lists only visible regular PDF files", () => {
    const entries = [
      blob("Guide.pdf"),
      blob("docs/Script.pdf", "100755"),
      blob(".hidden/a.pdf"),
      blob("docs/.x.pdf"),
      blob("link.pdf", "120000"),
      { path: "folder.pdf", mode: "040000", type: "tree", sha: "t" },
      { path: "module.pdf", mode: "160000", type: "commit", sha: "c" },
      blob("notes.md"),
    ];
    expect(viewablePdfs(workspace(entries)).map((e) => e.path)).toEqual([
      "Guide.pdf",
      "docs/Script.pdf",
    ]);
  });
});

describe("PDF size limit", () => {
  it("allows exactly 25 MB and refuses one byte more", () => {
    expect(maxPdfBytes).toBe(25 * 1024 * 1024);
    expect(pdfWithinLimit({ ...blob("a.pdf"), size: maxPdfBytes })).toBe(true);
    expect(pdfWithinLimit({ ...blob("a.pdf"), size: maxPdfBytes + 1 })).toBe(
      false,
    );
  });
  it("describes the size in the file list", () => {
    expect(describePdf({ ...blob("a.pdf"), size: 1.2 * 1024 * 1024 })).toBe(
      "PDF · 1.2 MB",
    );
    expect(describePdf({ ...blob("a.pdf"), size: 2048 })).toBe("PDF · 2 KB");
    expect(describePdf(blob("a.pdf"))).toBe("PDF");
  });
});

describe("PDF signature", () => {
  it("accepts bytes that start with %PDF-", () =>
    expect(hasPdfSignature(ascii("%PDF-1.7\n%âãÏÓ"))).toBe(true));
  it.each([
    ["empty input", new Uint8Array()],
    ["%PDF without the dash", ascii("%PDF1.7")],
    ["HTML", ascii("<html><body>%PDF-</body></html>")],
    ["PNG", Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])],
  ])("refuses %s", (_, bytes) => expect(hasPdfSignature(bytes)).toBe(false));
});
