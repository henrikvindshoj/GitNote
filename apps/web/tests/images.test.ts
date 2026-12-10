import { describe, expect, it } from "vitest";
import {
  addImage,
  describeImage,
  imageType,
  imageWidth,
  pastedImageName,
  pendingImages,
  resolveImagePath,
} from "../src/images";
import { safePath, type Workspace } from "../src/model";

const png = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13,
]);
const ascii = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));
const date = new Date(2023, 10, 19, 17, 48, 24);
const workspace: Workspace = {
  id: "1",
  fullName: "writer/notes",
  branch: "main",
  head: "head1",
  tree: "tree1",
  entries: [
    { path: "README.md", mode: "100644", type: "blob", sha: "blob1" },
    { path: "ideas", mode: "040000", type: "tree", sha: "tree2" },
    { path: "ideas/note.md", mode: "100644", type: "blob", sha: "blob2" },
  ],
  notes: [
    { path: "README.md", content: "", base: "" },
    { path: "ideas/note.md", content: "", base: "" },
  ],
  directories: ["ideas"],
  updatedAt: "2026-01-01T00:00:00Z",
};

describe("image type detection", () => {
  it.each([
    [png, "image/png", "png"],
    [Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]), "image/jpeg", "jpg"],
    [ascii("GIF87a..."), "image/gif", "gif"],
    [ascii("GIF89a..."), "image/gif", "gif"],
    [ascii("RIFF\0\0\0\0WEBPVP8 "), "image/webp", "webp"],
  ])("detects %s as %s", (bytes, type, ext) =>
    expect(imageType(bytes)).toEqual({ type, ext }),
  );
  it.each([
    ascii('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
    Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]),
    ascii("RIFF\0\0\0\0WAVE"),
    new Uint8Array(),
  ])("rejects other bytes %#", (bytes) => expect(imageType(bytes)).toBeNull());
});

describe("pasted images", () => {
  it("names images by local time", () =>
    expect(pastedImageName(date, "png")).toBe(
      "Pasted image 20231119174824.png",
    ));
  it("stores the image beside the note and returns an encoded reference", () => {
    const { workspace: next, reference } = addImage(
      workspace,
      "ideas/note.md",
      png,
      date,
    );
    expect(reference).toBe("images/Pasted%20image%2020231119174824.png");
    expect(next.images).toEqual([
      {
        path: "ideas/images/Pasted image 20231119174824.png",
        type: "image/png",
        bytes: png,
        synced: false,
      },
    ]);
    expect(next.directories).toEqual(["ideas", "ideas/images"]);
    expect(workspace.images).toBeUndefined();
    expect(pendingImages(next)).toHaveLength(1);
    expect(pendingImages(workspace)).toEqual([]);
  });
  it("uses a top-level images folder for a top-level note", () => {
    const { workspace: next } = addImage(workspace, "README.md", png, date);
    expect(next.images?.[0].path).toBe(
      "images/Pasted image 20231119174824.png",
    );
    expect(next.directories).toEqual(["ideas", "images"]);
  });
  it("adds a suffix instead of overwriting a stored image or remote file", () => {
    const first = addImage(workspace, "ideas/note.md", png, date).workspace;
    const second = addImage(first, "ideas/note.md", png, date);
    expect(second.reference).toBe(
      "images/Pasted%20image%2020231119174824%201.png",
    );
    expect(second.workspace.images?.map((i) => i.path)).toEqual([
      "ideas/images/Pasted image 20231119174824.png",
      "ideas/images/Pasted image 20231119174824 1.png",
    ]);
    expect(
      addImage(second.workspace, "ideas/note.md", png, date).reference,
    ).toBe("images/Pasted%20image%2020231119174824%202.png");
    const remote = {
      ...workspace,
      entries: [
        ...workspace.entries,
        {
          path: "ideas/images/Pasted image 20231119174824.png",
          mode: "100644",
          type: "blob",
          sha: "image1",
        },
      ],
    };
    expect(addImage(remote, "ideas/note.md", png, date).reference).toBe(
      "images/Pasted%20image%2020231119174824%201.png",
    );
  });
  it("refuses unsupported, oversized, and blocked images", () => {
    expect(() =>
      addImage(workspace, "README.md", ascii("<svg></svg>"), date),
    ).toThrow("Only PNG, JPEG, GIF and WebP images can be pasted.");
    const large = new Uint8Array(5 * 1024 * 1024 + 1);
    large.set(png);
    expect(() => addImage(workspace, "README.md", large, date)).toThrow(
      "Images must be 5 MB or smaller.",
    );
    expect(
      addImage(workspace, "README.md", large.subarray(0, -1), date).reference,
    ).toBe("images/Pasted%20image%2020231119174824.png");
    const blocked = {
      ...workspace,
      entries: [
        ...workspace.entries,
        { path: "ideas/images", mode: "100644", type: "blob", sha: "file" },
      ],
    };
    expect(() => addImage(blocked, "ideas/note.md", png, date)).toThrow(
      "images",
    );
  });
  it("produces paths that pass the path rules", () => {
    const { workspace: next } = addImage(workspace, "ideas/note.md", png, date);
    const path = next.images![0].path;
    expect(safePath(path)).toBe(path);
  });
  it("describes an image by type and size", () => {
    expect(
      describeImage({
        path: "a.png",
        type: "image/png",
        bytes: new Uint8Array(12 * 1024),
        synced: false,
      }),
    ).toBe("PNG image · 12 KB");
    expect(
      describeImage({
        path: "a.jpg",
        type: "image/jpeg",
        bytes: new Uint8Array(3 * 1024 * 1024),
        synced: false,
      }),
    ).toBe("JPEG image · 3.0 MB");
  });
});

describe("image path resolution", () => {
  it.each([
    ["images/Pasted%20image%201.png", "ideas/images/Pasted image 1.png"],
    ["../images/a.png", "images/a.png"],
    ["./images/a.png", "ideas/images/a.png"],
    ["../../a.png", null],
    ["https://x.invalid/a.png", null],
    ["data:image/png;base64,AA", null],
    ["javascript:alert(1)", null],
    ["/a.png", null],
    ["//x.invalid/a.png", null],
    ["images/.hidden.png", null],
    ["images/%E0%A4%A.png", null],
    ["images/a.png?x=1", null],
    ["images/a.png#x", null],
    ["images\\a.png", null],
    ["images/a%2F..%2F..%2Fb.png", null],
    ["images//a.png", null],
    ["", null],
  ])("resolves %s from ideas/note.md", (src, path) =>
    expect(resolveImagePath("ideas/note.md", src)).toBe(path),
  );
  it("resolves from a top-level note", () => {
    expect(resolveImagePath("README.md", "images/a.png")).toBe("images/a.png");
    expect(resolveImagePath("README.md", "../a.png")).toBeNull();
  });
});

describe("image width", () => {
  it.each([
    ["|800", "", 800],
    ["A diagram|300", "A diagram", 300],
    ["a|b|300", "a|b", 300],
    ["|0800", "", 800],
  ])("reads the width suffix in %s", (alt, rest, width) =>
    expect(imageWidth(alt)).toEqual({ alt: rest, width }),
  );
  it.each([
    "|0",
    "|abc",
    "|80%",
    "|800x600",
    "a|b",
    "|800 ",
    "800",
    "|",
    "",
    "|99999999999999999999",
  ])("keeps %j as plain alt text", (alt) =>
    expect(imageWidth(alt)).toEqual({ alt, width: null }),
  );
});
