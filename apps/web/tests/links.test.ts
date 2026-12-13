import { describe, expect, it } from "vitest";
import { isRelativeLink, noteLinkHref, resolveNoteLink } from "../src/links";

const from = "nested/Sibling note.md";

describe("relative links", () => {
  it.each([
    ["Other.md", true],
    ["../Other.md", true],
    ["%23x.md", true],
    ["", false],
    ["#heading", false],
    ["/x.md", false],
    ["//host/x.md", false],
    ["https://example.com", false],
    ["mailto:a@example.com", false],
    ["javascript:alert(1)", false],
  ])("%s is relative: %s", (href, relative) =>
    expect(isRelativeLink(href)).toBe(relative),
  );
});

describe("note link resolution", () => {
  it("resolves an encoded Unicode sibling", () =>
    expect(
      resolveNoteLink(from, "R%C3%A9sum%C3%A9%20%C3%86ble%20%231.md"),
    ).toBe("nested/Résumé Æble #1.md"));
  it.each([
    ["Other.md", "nested/Other.md"],
    ["%23tag.md", "nested/#tag.md"],
    ["./Other.md", "nested/Other.md"],
    ["../Top.md", "Top.md"],
    ["../other/Deep%20note.md", "other/Deep note.md"],
    ["Other.md#Heading", "nested/Other.md"],
    ["../../outside.md", null],
    ["Other.md?x=1", null],
    ["a\\b.md", null],
    ["%E0%A4%A.md", null],
    ["a%2F..%2F..%2Fb.md", null],
    [".hidden/x.md", null],
    ["javascript:alert(1)", null],
    ["data:text/html,x", null],
    ["file:///etc/passwd", null],
    ["https://example.com/x.md", null],
    ["/x.md", null],
    ["//host/x.md", null],
    ["", null],
    ["#Heading", null],
  ])("resolves %s from nested/Sibling note.md", (href, path) =>
    expect(resolveNoteLink(from, href)).toBe(path),
  );
  it("does not climb above the root from a top-level note", () => {
    expect(resolveNoteLink("README.md", "Other.md")).toBe("Other.md");
    expect(resolveNoteLink("README.md", "../Other.md")).toBeNull();
  });
});

describe("note link destinations", () => {
  const none = () => false;
  it.each([
    [
      "Résumé Æble #1.md",
      "R%C3%A9sum%C3%A9%20%C3%86ble%20%231.md",
      "nested/Résumé Æble #1.md",
    ],
    ["  Other note.md  ", "Other%20note.md", "nested/Other note.md"],
    ["Plan (draft).md", "Plan%20%28draft%29.md", "nested/Plan (draft).md"],
    ["../Top note.markdown", "../Top%20note.markdown", "Top note.markdown"],
    ["./sub/Ø.md", "./sub/%C3%98.md", "nested/sub/Ø.md"],
  ])("saves %s as %s", (input, href, path) => {
    expect(noteLinkHref(from, input, none)).toBe(href);
    expect(resolveNoteLink(from, href)).toBe(path);
  });
  it.each([
    "",
    "   ",
    "javascript:alert(1)",
    "data:text/html,x",
    "file:///etc/passwd",
    "https://example.com",
    "/root.md",
    "//host/x.md",
    "a\\b.md",
    "../../outside.md",
    ".hidden/x.md",
    "photo.png",
    "Other",
    "a//b.md",
  ])("rejects %j", (input) =>
    expect(noteLinkHref(from, input, none)).toBeNull(),
  );
  it.each([
    [
      "R%C3%A9sum%C3%A9%20%C3%86ble%20%231.md",
      "R%C3%A9sum%C3%A9%20%C3%86ble%20%231.md",
      "nested/Résumé Æble #1.md",
    ],
    ["Plan%20A.md", "Plan%20A.md", "nested/Plan A.md"],
    ["100%.md", "100%25.md", "nested/100%.md"],
    ["50%ZZ.md", "50%25ZZ.md", "nested/50%ZZ.md"],
    [
      "R%C3%A9sum%C3%A9 Æble (1).md",
      "R%C3%A9sum%C3%A9%20%C3%86ble%20%281%29.md",
      "nested/Résumé Æble (1).md",
    ],
    ["%41 #1.md", "%41%20%231.md", "nested/A #1.md"],
    ["r%c3%a9.md", "r%c3%a9.md", "nested/ré.md"],
    ["../Top%20note.md", "../Top%20note.md", "Top note.md"],
  ])("keeps pasted %s as %s", (input, href, path) => {
    expect(noteLinkHref(from, input, none)).toBe(href);
    expect(resolveNoteLink(from, href)).toBe(path);
  });
  it("keeps a pasted path when the decoded note exists", () => {
    const href = "R%C3%A9sum%C3%A9%20%C3%86ble%20%231.md";
    const hasNote = (path: string) => path === "nested/Résumé Æble #1.md";
    expect(noteLinkHref(from, href, hasNote)).toBe(href);
  });
  it("prefers a note with exactly the typed name", () => {
    const hasNote = (path: string) => path === "nested/Plan%20A.md";
    const href = noteLinkHref(from, "Plan%20A.md", hasNote);
    expect(href).toBe("Plan%2520A.md");
    expect(resolveNoteLink(from, href!)).toBe("nested/Plan%20A.md");
  });
  it.each([
    "%2E%2E/%2E%2E/outside.md",
    "a%2F..%2F..%2Fb.md",
    "a%5Cb.md",
    "%2Ehidden/x.md",
    "photo%2Epng",
    "%FF.md",
    "javascript%3Aalert(1).md",
  ])("rejects pasted %j", (input) =>
    expect(noteLinkHref(from, input, none)).toBeNull(),
  );
});
