import { describe, expect, it } from "vitest";
import {
  isRelativeLink,
  noteLinkHref,
  resolveNoteLink,
  rewriteMovedLinks,
} from "../src/links";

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

describe("rewriting a moved note's links", () => {
  it("keeps the issue's link and image pointing at the same files", () =>
    expect(
      rewriteMovedLinks(
        "[Résumé](R%C3%A9sum%C3%A9%20%C3%86ble%20%231.md)\n\n![|200](images/Pasted%20image.png)\n",
        from,
        "Sibling note.md",
      ),
    ).toBe(
      "[Résumé](nested/R%C3%A9sum%C3%A9%20%C3%86ble%20%231.md)\n\n![|200](nested/images/Pasted%20image.png)\n",
    ));
  it.each([
    ["up to a parent", "a/b/n.md", "a/n.md", "Other.md", "b/Other.md"],
    ["up to a parent", "a/b/n.md", "a/n.md", "../Top.md", "Top.md"],
    ["down into a subfolder", "a/n.md", "a/b/n.md", "Other.md", "../Other.md"],
    ["down into a subfolder", "a/n.md", "a/b/n.md", "b/Deep.md", "Deep.md"],
    ["across", "a/b/n.md", "c/d/n.md", "Other.md", "../../a/b/Other.md"],
    ["across", "a/b/n.md", "a/c/n.md", "./Other.md", "../b/Other.md"],
    ["across", "a/b/n.md", "c/n.md", "../Top.md", "../a/Top.md"],
    ["from the root", "n.md", "a/b/n.md", "Other.md", "../../Other.md"],
    ["from the root", "n.md", "a/b/n.md", "a/Sub.md", "../Sub.md"],
    ["from the root", "n.md", "a/b/n.md", "a/b/Deep.md", "Deep.md"],
    ["to the root", "a/b/n.md", "n.md", "Other.md", "a/b/Other.md"],
    ["to the root", "a/b/n.md", "n.md", "../../Top.md", "Top.md"],
    ["to the root", "a/n.md", "n.md", "../c/Other.md", "c/Other.md"],
  ])("moves %s: %s to %s rewrites %s as %s", (_, old, to, href, rewritten) => {
    expect(rewriteMovedLinks(`See [it](${href}).`, old, to)).toBe(
      `See [it](${rewritten}).`,
    );
    expect(resolveNoteLink(to, rewritten)).toBe(resolveNoteLink(old, href));
  });
  it("keeps a fragment exactly as written", () =>
    expect(
      rewriteMovedLinks(
        "[a](Other.md#Some%20heading) [b](Other.md#x#y) [c](Other.md#)",
        from,
        "Sibling note.md",
      ),
    ).toBe(
      "[a](nested/Other.md#Some%20heading) [b](nested/Other.md#x#y) [c](nested/Other.md#)",
    ));
  it("points self-links at the new path", () => {
    expect(rewriteMovedLinks("[me](a.md)", "nested/a.md", "b.md")).toBe(
      "[me](b.md)",
    );
    expect(rewriteMovedLinks("[me](./a.md#top)", "nested/a.md", "b.md")).toBe(
      "[me](b.md#top)",
    );
    expect(
      rewriteMovedLinks("[me](../nested/a.md)", "nested/a.md", "other/a.md"),
    ).toBe("[me](a.md)");
    expect(rewriteMovedLinks("[me](a.md)", "nested/a.md", "other/a.md")).toBe(
      "[me](a.md)",
    );
  });
  it("keeps image alt text, width suffixes and titles", () =>
    expect(
      rewriteMovedLinks(
        "![Photo|200](images/p.png) ![A *b*](images/p.png \"A title\") ![x](images/p.png 't') [l](Other.md (paren title))",
        from,
        "Sibling note.md",
      ),
    ).toBe(
      "![Photo|200](nested/images/p.png) ![A *b*](nested/images/p.png \"A title\") ![x](nested/images/p.png 't') [l](nested/Other.md (paren title))",
    ));
  it("encodes names like the link dialog", () =>
    expect(
      rewriteMovedLinks(
        "[a](R%C3%A9sum%C3%A9%20(draft)%20%231.md) [b](<My note.md>) ![c](<images/Pasted (1).png>)",
        from,
        "Sibling note.md",
      ),
    ).toBe(
      "[a](nested/R%C3%A9sum%C3%A9%20%28draft%29%20%231.md) [b](<nested/My%20note.md>) ![c](<nested/images/Pasted%20%281%29.png>)",
    ));
  it("handles a link around an image", () =>
    expect(
      rewriteMovedLinks(
        "[![alt|50](images/p.png)](Other.md)",
        from,
        "Sibling note.md",
      ),
    ).toBe("[![alt|50](nested/images/p.png)](nested/Other.md)"));
  it("keeps a destination that already resolves from the new folder", () => {
    const text = "[t](../Top.md) ![i](../images/p.png) [s](../a/n.md)";
    expect(rewriteMovedLinks(text, "a/n.md", "b/n.md")).toBe(
      "[t](../Top.md) ![i](../images/p.png) [s](n.md)",
    );
  });
  it.each([
    "[web](https://example.com/Other.md)",
    "[mail](mailto:a@example.com)",
    "[root](/Other.md)",
    "[heading](#Heading)",
    "[query](Other.md?x=1)",
    "[outside](../../outside.md)",
    "[malformed](%E0%A4%A.md)",
    "[hidden](.hidden/x.md)",
    "[empty]()",
    "[escaped](Other\\(1\\).md)",
    "![fragment](images/p.png#x)",
    "![query](images/p.png?x)",
    "[text][ref]\n\n[ref]: Other.md",
    "[collapsed][] and [shortcut]",
    "<https://example.com/Other.md>",
    '<a href="Other.md">x</a> <img src="images/p.png">',
    '<img alt="[x](Other.md)">',
    "[[Other]] and [[Other|alias]]",
    "\\[not](Other.md) and [not\\](Other.md)",
    "```\n[x](Other.md)\n```",
    "~~~ md\n![x](images/p.png)\n~~~",
    "   ````\n[x](Other.md)\n```\n[y](Other.md)\n````",
    "```\n[unclosed](Other.md)\n\n[x](Other.md)",
    "    [indented](Other.md)",
    "Text\n\n    [indented](Other.md)\n\n    [still code](Other.md)",
    "\t[tab](Other.md)",
    "# Heading\n    [code](Other.md)",
    "`[x](Other.md)` and ``a ` [y](Other.md)``",
    "`multi\nline [x](Other.md)`",
  ])("leaves %j unchanged", (text) =>
    expect(rewriteMovedLinks(text, from, "Sibling note.md")).toBe(text),
  );
  it("rewrites the prose around code and keeps the code", () =>
    expect(
      rewriteMovedLinks(
        "[a](Other.md) `[b](Other.md)`\n\n```js\n[c](Other.md)\n```\n[d](Other.md)\n    [e](Other.md)\n\n``` x ` y\n[f](Other.md)",
        from,
        "Sibling note.md",
      ),
    ).toBe(
      "[a](nested/Other.md) `[b](Other.md)`\n\n```js\n[c](Other.md)\n```\n[d](nested/Other.md)\n    [e](nested/Other.md)\n\n``` x ` y\n[f](nested/Other.md)",
    ));
  it("does not treat a link inside link text as the outer link", () =>
    expect(
      rewriteMovedLinks("[a [b](B.md)](C.md)", from, "Sibling note.md"),
    ).toBe("[a [b](nested/B.md)](C.md)"));
  it("keeps CRLF line endings", () =>
    expect(
      rewriteMovedLinks(
        "# T\r\n\r\n[a](Other.md)\r\n![b](images/p.png)\r\n\r\n```\r\n[c](Other.md)\r\n```\r\n",
        from,
        "Sibling note.md",
      ),
    ).toBe(
      "# T\r\n\r\n[a](nested/Other.md)\r\n![b](nested/images/p.png)\r\n\r\n```\r\n[c](Other.md)\r\n```\r\n",
    ));
  it("rewrites a link whose text spans lines", () =>
    expect(
      rewriteMovedLinks("[two\nlines](\nOther.md\n)", from, "Sibling note.md"),
    ).toBe("[two\nlines](\nnested/Other.md\n)"));
});
