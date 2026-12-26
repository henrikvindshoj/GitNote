import { describe, expect, it, vi } from "vitest";
import { GitHubClient, RemoteBranchChangedError } from "../src/github";
import { storeRepositoryImage } from "../src/images";
import {
  changes,
  moveNote,
  pendingDeletions,
  repositoryAddress,
  type Workspace,
} from "../src/model";
const workspace: Workspace = {
  id: "1",
  fullName: "writer/notes",
  branch: "notes/main",
  head: "old",
  tree: "base",
  entries: [],
  directories: [],
  notes: [{ path: "hello.md", content: "# Changed 🌱", base: "# Hello" }],
  updatedAt: "",
};
const repository = { id: 1, full_name: "writer/notes" };
function transport(responses: unknown[]) {
  return vi.fn<typeof fetch>(
    async () =>
      new Response(JSON.stringify(responses.shift()), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
  );
}
const png = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 255, 128, 7,
]);
const image = {
  path: "images/Pasted image 20231119174824.png",
  type: "image/png" as const,
  bytes: png,
  synced: false,
};
describe("GitHub integration", () => {
  it("uploads pending images as blobs and commits them with the notes", async () => {
    const fetch = transport([
      repository,
      { object: { sha: "old" } },
      { sha: "imageblob" },
      { sha: "newtree" },
      { sha: "newcommit" },
      {},
    ]);
    const result = await new GitHubClient("token", fetch).sync(
      { ...workspace, images: [image] },
      "Update",
      "Writer",
      "writer@example.com",
    );
    expect(
      fetch.mock.calls.map(([url, request]) => [url, request?.method]),
    ).toEqual([
      ["https://api.github.com/repositories/1", "GET"],
      [
        "https://api.github.com/repositories/1/git/ref/heads/notes%2Fmain",
        "GET",
      ],
      ["https://api.github.com/repositories/1/git/blobs", "POST"],
      ["https://api.github.com/repositories/1/git/trees", "POST"],
      ["https://api.github.com/repositories/1/git/commits", "POST"],
      [
        "https://api.github.com/repositories/1/git/refs/heads/notes%2Fmain",
        "PATCH",
      ],
    ]);
    const blob = JSON.parse(fetch.mock.calls[2][1]!.body as string);
    expect(blob.encoding).toBe("base64");
    expect(Object.keys(blob).sort()).toEqual(["content", "encoding"]);
    expect(Uint8Array.from(Buffer.from(blob.content, "base64"))).toEqual(png);
    expect(JSON.parse(fetch.mock.calls[3][1]!.body as string)).toEqual({
      base_tree: "base",
      tree: [
        {
          path: "hello.md",
          mode: "100644",
          type: "blob",
          content: "# Changed 🌱",
        },
        {
          path: "images/Pasted image 20231119174824.png",
          mode: "100644",
          type: "blob",
          sha: "imageblob",
        },
      ],
    });
    expect(result.images).toEqual([{ ...image, synced: true }]);
    expect(result.notes[0].base).toBe("# Changed 🌱");
  });
  it("syncs a pending image without note changes and encodes large images", async () => {
    const large = new Uint8Array(5 * 1024 * 1024);
    large.set(png);
    large[large.length - 1] = 42;
    const fetch = transport([
      repository,
      { object: { sha: "old" } },
      { sha: "imageblob" },
      { sha: "newtree" },
      { sha: "newcommit" },
      {},
    ]);
    const result = await new GitHubClient("token", fetch).sync(
      {
        ...workspace,
        notes: [{ path: "hello.md", content: "# Hello", base: "# Hello" }],
        images: [
          { ...image, path: "old.png", synced: true },
          { ...image, bytes: large },
        ],
      },
      "Update",
      "Writer",
      "writer@example.com",
    );
    const blob = JSON.parse(fetch.mock.calls[2][1]!.body as string);
    expect(Buffer.from(blob.content, "base64").equals(Buffer.from(large))).toBe(
      true,
    );
    expect(JSON.parse(fetch.mock.calls[3][1]!.body as string).tree).toEqual([
      {
        path: "images/Pasted image 20231119174824.png",
        mode: "100644",
        type: "blob",
        sha: "imageblob",
      },
    ]);
    expect(result.images?.every((i) => i.synced)).toBe(true);
    expect(result.head).toBe("newcommit");
  });
  it("makes no request when nothing changed and syncs a legacy workspace as before", async () => {
    const idle = transport([]);
    const clean = {
      ...workspace,
      notes: [{ path: "hello.md", content: "# Hello", base: "# Hello" }],
      images: [{ ...image, synced: true }],
    };
    expect(
      await new GitHubClient("token", idle).sync(
        clean,
        "Update",
        "Writer",
        "writer@example.com",
      ),
    ).toBe(clean);
    expect(idle).not.toHaveBeenCalled();
    const fetch = transport([
      repository,
      { object: { sha: "old" } },
      { sha: "newtree" },
      { sha: "newcommit" },
      {},
    ]);
    const result = await new GitHubClient("token", fetch).sync(
      workspace,
      "Update",
      "Writer",
      "writer@example.com",
    );
    expect(fetch).toHaveBeenCalledTimes(5);
    expect("images" in result).toBe(false);
    expect("deletions" in result).toBe(false);
  });
  it("commits all changes over the base tree, then updates the branch without force", async () => {
    const fetch = transport([
      repository,
      { object: { sha: "old" } },
      { sha: "newtree" },
      { sha: "newcommit" },
      {},
    ]);
    const result = await new GitHubClient("token", fetch).sync(
      workspace,
      " Update notes ",
      "Writer",
      "writer@example.com",
    );
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      "https://api.github.com/repositories/1",
      "https://api.github.com/repositories/1/git/ref/heads/notes%2Fmain",
      "https://api.github.com/repositories/1/git/trees",
      "https://api.github.com/repositories/1/git/commits",
      "https://api.github.com/repositories/1/git/refs/heads/notes%2Fmain",
    ]);
    for (const [, request] of fetch.mock.calls) {
      expect(request).toMatchObject({
        cache: "no-store",
        redirect: "error",
        headers: { Authorization: "Bearer token" },
      });
    }
    expect(JSON.parse(fetch.mock.calls[2][1]!.body as string)).toEqual({
      base_tree: "base",
      tree: [
        {
          path: "hello.md",
          mode: "100644",
          type: "blob",
          content: "# Changed 🌱",
        },
      ],
    });
    expect(JSON.parse(fetch.mock.calls[3][1]!.body as string)).toMatchObject({
      parents: ["old"],
      message: "Update notes",
      tree: "newtree",
    });
    expect(JSON.parse(fetch.mock.calls[4][1]!.body as string)).toEqual({
      sha: "newcommit",
      force: false,
    });
    expect(result.notes[0].base).toBe("# Changed 🌱");
    expect(result.head).toBe("newcommit");
    expect(workspace.notes[0].base).toBe("# Hello");
  });
  it("removes pending deletions in the same tree as edited notes", async () => {
    const deleting: Workspace = {
      ...workspace,
      entries: [
        { path: "hello.md", mode: "100644", type: "blob", sha: "blob1" },
        { path: "old.md", mode: "100755", type: "blob", sha: "blob2" },
        { path: "keep.md", mode: "100644", type: "blob", sha: "blob3" },
      ],
      deletions: [
        { path: "old.md", base: "# Old" },
        { path: "synced.md", base: "# Synced" },
      ],
    };
    const fetch = transport([
      repository,
      { object: { sha: "old" } },
      { sha: "newtree" },
      { sha: "newcommit" },
      {},
    ]);
    const result = await new GitHubClient("token", fetch).sync(
      deleting,
      "Update",
      "Writer",
      "writer@example.com",
    );
    expect(JSON.parse(fetch.mock.calls[2][1]!.body as string)).toEqual({
      base_tree: "base",
      tree: [
        {
          path: "hello.md",
          mode: "100644",
          type: "blob",
          content: "# Changed 🌱",
        },
        { path: "old.md", mode: "100755", type: "blob", sha: null },
        { path: "synced.md", mode: "100644", type: "blob", sha: null },
      ],
    });
    expect(JSON.parse(fetch.mock.calls[4][1]!.body as string)).toEqual({
      sha: "newcommit",
      force: false,
    });
    expect(result.deletions).toEqual([]);
    expect(result.entries.map((entry) => entry.path)).toEqual([
      "hello.md",
      "keep.md",
    ]);
    expect(result.notes).toEqual([
      { path: "hello.md", content: "# Changed 🌱", base: "# Changed 🌱" },
    ]);
    expect(deleting.deletions).toHaveLength(2);
  });
  it("commits a moved note and its old path in one tree", async () => {
    const synced: Workspace = {
      ...workspace,
      entries: [
        { path: "hello.md", mode: "100644", type: "blob", sha: "blob1" },
      ],
    };
    const moved = moveNote(synced, "hello.md", "archive/hello");
    const fetch = transport([
      repository,
      { object: { sha: "old" } },
      { sha: "newtree" },
      { sha: "newcommit" },
      {},
    ]);
    const result = await new GitHubClient("token", fetch).sync(
      moved,
      "Move",
      "Writer",
      "writer@example.com",
    );
    expect(fetch).toHaveBeenCalledTimes(5);
    expect(String(fetch.mock.calls[2][0])).toContain("/git/trees");
    expect(JSON.parse(fetch.mock.calls[2][1]!.body as string)).toEqual({
      base_tree: "base",
      tree: [
        {
          path: "archive/hello.md",
          mode: "100644",
          type: "blob",
          content: "# Changed 🌱",
        },
        { path: "hello.md", mode: "100644", type: "blob", sha: null },
      ],
    });
    expect(String(fetch.mock.calls[3][0])).toContain("/git/commits");
    expect(String(fetch.mock.calls[4][0])).toContain("/git/refs/");
    expect(changes(result)).toEqual([]);
    expect(pendingDeletions(result)).toEqual([]);
    expect(result.notes).toEqual([
      {
        path: "archive/hello.md",
        content: "# Changed 🌱",
        base: "# Changed 🌱",
      },
    ]);
  });
  it("syncs a deletion without other changes", async () => {
    const deleting: Workspace = {
      ...workspace,
      entries: [
        { path: "hello.md", mode: "100644", type: "blob", sha: "blob1" },
      ],
      notes: [],
      deletions: [{ path: "hello.md", base: "# Hello" }],
    };
    const fetch = transport([
      repository,
      { object: { sha: "old" } },
      { sha: "newtree" },
      { sha: "newcommit" },
      {},
    ]);
    const result = await new GitHubClient("token", fetch).sync(
      deleting,
      "Delete hello",
      "Writer",
      "writer@example.com",
    );
    expect(fetch).toHaveBeenCalledTimes(5);
    const tree = JSON.parse(fetch.mock.calls[2][1]!.body as string);
    expect(tree.tree).toEqual([
      { path: "hello.md", mode: "100644", type: "blob", sha: null },
    ]);
    expect("content" in tree.tree[0]).toBe(false);
    expect(result.deletions).toEqual([]);
    expect(result.entries).toEqual([]);
    expect(result.head).toBe("newcommit");
  });
  it("keeps a deletion pending when the ref update is rejected", async () => {
    const deleting: Workspace = {
      ...workspace,
      deletions: [{ path: "old.md", base: "# Old" }],
    };
    const fetch = transport([]);
    fetch
      .mockResolvedValueOnce(Response.json(repository))
      .mockResolvedValueOnce(Response.json({ object: { sha: "old" } }))
      .mockResolvedValueOnce(Response.json({ sha: "tree" }))
      .mockResolvedValueOnce(Response.json({ sha: "commit" }))
      .mockResolvedValueOnce(
        Response.json(
          { message: "Update is not a fast forward" },
          { status: 422 },
        ),
      );
    await expect(
      new GitHubClient("token", fetch).sync(
        deleting,
        "Update",
        "Writer",
        "writer@example.com",
      ),
    ).rejects.toThrow("422");
    expect(fetch).toHaveBeenCalledTimes(5);
    expect(deleting.deletions).toEqual([{ path: "old.md", base: "# Old" }]);
    expect(deleting.notes[0].base).toBe("# Hello");
  });
  it("syncs a renamed copy by ID with the selected token", async () => {
    const fullName = "writer/new-notes";
    const fetch = transport([
      { ...repository, full_name: fullName },
      { object: { sha: workspace.head } },
      { sha: "tree" },
      { sha: "commit" },
      {},
    ]);
    const result = await new GitHubClient("repository-token", fetch).sync(
      workspace,
      "Update",
      "Writer",
      "writer@example.com",
    );
    expect(result).toMatchObject({
      id: workspace.id,
      fullName,
      head: "commit",
    });
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      "https://api.github.com/repositories/1",
      "https://api.github.com/repositories/1/git/ref/heads/notes%2Fmain",
      "https://api.github.com/repositories/1/git/trees",
      "https://api.github.com/repositories/1/git/commits",
      "https://api.github.com/repositories/1/git/refs/heads/notes%2Fmain",
    ]);
    for (const [, request] of fetch.mock.calls)
      expect(request?.redirect).toBe("error");
    for (const [, request] of fetch.mock.calls)
      expect(request?.headers).toHaveProperty(
        "Authorization",
        "Bearer repository-token",
      );
  });
  it("writes only to the verified ID when the repository name is reused mid-sync", async () => {
    let namedRepositoryId = repository.id;
    const destinations: number[] = [];
    const fetch = vi.fn<typeof globalThis.fetch>(async (url, request) => {
      const path = new URL(String(url)).pathname;
      if (path === "/repositories/1") {
        namedRepositoryId = 2;
        return Response.json(repository);
      }
      const id = path.startsWith("/repos/writer/notes")
        ? namedRepositoryId
        : Number(path.split("/")[2]);
      if (request?.method !== "GET") destinations.push(id);
      if (path.endsWith("/git/ref/heads/notes%2Fmain"))
        return Response.json({ object: { sha: workspace.head } });
      if (path.endsWith("/git/trees")) return Response.json({ sha: "tree" });
      return Response.json({ sha: "commit" });
    });
    const result = await new GitHubClient("token", fetch).sync(
      workspace,
      "Update",
      "Writer",
      "writer@example.com",
    );
    expect(destinations).toEqual([1, 1, 1]);
    expect(
      fetch.mock.calls.every(([url]) =>
        String(url).startsWith("https://api.github.com/repositories/1"),
      ),
    ).toBe(true);
    expect(result.head).toBe("commit");
  });
  it("awaits verified repository handling before a failing sync reads Git data", async () => {
    const repository = {
      id: 1,
      full_name: "writer/renamed",
      default_branch: "main",
    };
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockImplementationOnce(async () => Response.json(repository))
      .mockImplementationOnce(async () => Response.json({}, { status: 404 }));
    const onResolved = vi.fn(async () => {
      await Promise.resolve();
      expect(fetch).toHaveBeenCalledTimes(1);
    });
    await expect(
      new GitHubClient("token", fetch).sync(
        workspace,
        "Update",
        "Writer",
        "writer@example.com",
        onResolved,
      ),
    ).rejects.toThrow("GitHub 404");
    expect(onResolved).toHaveBeenCalledExactlyOnceWith(repository);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it("refuses to write when the repository ID has changed", async () => {
    const fetch = transport([{ id: 2 }, { object: { sha: workspace.head } }]);
    await expect(
      new GitHubClient("token", fetch).sync(
        workspace,
        "Update",
        "Writer",
        "writer@example.com",
      ),
    ).rejects.toThrow("GitHub returned a different repository than expected");
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      "https://api.github.com/repositories/1",
      expect.objectContaining({ redirect: "error" }),
    );
    expect(workspace.notes[0].base).toBe("# Hello");
  });
  it("refuses to write if the remote has advanced", async () => {
    const fetch = transport([repository, { object: { sha: "other" } }]);
    const sync = new GitHubClient("token", fetch).sync(
      workspace,
      "Update",
      "Writer",
      "writer@example.com",
    );
    await expect(sync).rejects.toBeInstanceOf(RemoteBranchChangedError);
    await expect(sync).rejects.toThrow(
      /^The remote branch has changed\. Your edits are safe locally\. Use Update from GitHub .*sync again\.$/,
    );
    await expect(sync).rejects.not.toThrow(
      /export|outside git-note|fresh copy/i,
    );
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it("does not mark edits clean when a racing update is rejected", async () => {
    const fetch = transport([]);
    fetch
      .mockResolvedValueOnce(Response.json(repository))
      .mockImplementationOnce(
        async () => new Response(JSON.stringify({ object: { sha: "old" } })),
      )
      .mockImplementationOnce(
        async () => new Response(JSON.stringify({ sha: "tree" })),
      )
      .mockImplementationOnce(
        async () => new Response(JSON.stringify({ sha: "commit" })),
      )
      .mockImplementationOnce(
        async () =>
          new Response(
            JSON.stringify({ message: "Update is not a fast forward" }),
            { status: 422 },
          ),
      );
    await expect(
      new GitHubClient("token", fetch).sync(
        workspace,
        "Update",
        "Writer",
        "writer@example.com",
      ),
    ).rejects.toThrow("422");
    expect(workspace.head).toBe("old");
    expect(workspace.notes[0].base).toBe("# Hello");
  });
  it("rejects a repository redirect without resolving an unpinned address", async () => {
    const redirect = new Response(null, { status: 301 });
    Object.defineProperty(redirect, "type", { value: "opaqueredirect" });
    const fetch = transport([]).mockResolvedValueOnce(redirect);
    const onResolved = vi.fn();
    await expect(
      new GitHubClient("token", fetch).download(
        repositoryAddress("writer/old-notes"),
        undefined,
        onResolved,
      ),
    ).rejects.toThrow("Confirm the repository’s current address on GitHub");
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      "https://api.github.com/repos/writer/old-notes",
      expect.objectContaining({ redirect: "manual" }),
    );
    expect(onResolved).not.toHaveBeenCalled();
  });
  it("downloads a renamed repository by ID with the selected token", async () => {
    const fetch = transport([
      { ...repository, full_name: "writer/new-notes", default_branch: "main" },
      { object: { sha: "head" } },
      { tree: { sha: "tree" } },
      { truncated: false, tree: [] },
    ]);
    const result = await new GitHubClient("token", fetch).download(
      repositoryAddress("writer/old-notes"),
      repository.id,
    );
    expect(result.fullName).toBe("writer/new-notes");
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      "https://api.github.com/repositories/1",
      "https://api.github.com/repositories/1/git/ref/heads/main",
      "https://api.github.com/repositories/1/git/commits/head",
      "https://api.github.com/repositories/1/git/trees/tree?recursive=1",
    ]);
    for (const [, request] of fetch.mock.calls) {
      expect(request?.redirect).toBe("error");
      expect(request?.headers).toHaveProperty("Authorization", "Bearer token");
    }
  });
  it("rejects metadata with an unexpected ID before reading any Git content", async () => {
    const fetch = transport([{ ...repository, id: 2 }]);
    const onResolved = vi.fn();
    await expect(
      new GitHubClient("token", fetch).download(
        repositoryAddress(repository.full_name),
        1,
        onResolved,
      ),
    ).rejects.toThrow(
      /Close and reopen Add a repository.*current owner\/repository address.*token/,
    );
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      "https://api.github.com/repositories/1",
      expect.objectContaining({ redirect: "error" }),
    );
    expect(onResolved).not.toHaveBeenCalled();
  });
  it("awaits the resolved repository callback before starting Git content reads", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(
        Response.json({ ...repository, default_branch: "main" }),
      )
      .mockResolvedValueOnce(Response.json({}, { status: 404 }));
    const onResolved = vi.fn(async () => {
      await Promise.resolve();
      expect(fetch).toHaveBeenCalledTimes(1);
    });
    await expect(
      new GitHubClient("token", fetch).download(
        repositoryAddress(repository.full_name),
        undefined,
        onResolved,
      ),
    ).rejects.toThrow("GitHub 404");
    expect(onResolved).toHaveBeenCalledExactlyOnceWith({
      ...repository,
      default_branch: "main",
    });
  });
  it("uses the parsed repository name exactly for authenticated downloads", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      Response.json({}, { status: 404 }),
    );
    const fullName = repositoryAddress(
      "https://github.com/writer/notes.git.git",
    );
    expect(fullName).toBe("writer/notes.git");
    await expect(
      new GitHubClient("repository-token", fetch).download(fullName),
    ).rejects.toThrow("GitHub 404");
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      "https://api.github.com/repos/writer/notes.git",
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: "Bearer repository-token",
        }),
      }),
    );
  });
  it("requires authentication and valid author data before writing", async () => {
    const fetch = transport([]);
    await expect(
      new GitHubClient("", fetch).sync(
        workspace,
        "Update",
        "Writer",
        "writer@example.com",
      ),
    ).rejects.toThrow(
      "Set a repository token in Repository settings before syncing.",
    );
    await expect(
      new GitHubClient("token", fetch).sync(workspace, "", "Writer", "bad"),
    ).rejects.toThrow("valid");
    expect(fetch).not.toHaveBeenCalled();
  });
  it("downloads Markdown as UTF-8, preserving originals and excluding hidden files and symlinks", async () => {
    const original = "# Héllo 🌱\r\n";
    const fetch = transport([
      { id: 1, full_name: "writer/notes", default_branch: "main" },
      { object: { sha: "head" } },
      { tree: { sha: "tree" } },
      {
        truncated: false,
        tree: [
          { path: "README.md", type: "blob", mode: "100644", sha: "b1" },
          { path: ".hidden/a.md", type: "blob", mode: "100644", sha: "b2" },
          { path: "link.md", type: "blob", mode: "120000", sha: "b3" },
          { path: "image.png", type: "blob", mode: "100644", sha: "b4" },
        ],
      },
      { encoding: "base64", content: Buffer.from(original).toString("base64") },
    ]);
    const result = await new GitHubClient("", fetch).download(
      repositoryAddress("writer/notes"),
    );
    expect(result.notes).toEqual([
      { path: "README.md", content: original, base: original },
    ]);
    expect(result.entries).toHaveLength(4);
    expect(fetch).toHaveBeenCalledTimes(5);
    expect(fetch.mock.calls[0][1]!.headers).not.toHaveProperty("Authorization");
  });
  it("downloads a blob by SHA from the repository ID, with the token only when one is saved", async () => {
    const bytes = Uint8Array.from({ length: 200 }, (_, i) => (i * 7) % 256);
    const content = Buffer.from(bytes)
      .toString("base64")
      .replace(/.{60}/g, "$&\n");
    expect(content).toContain("\n");
    const fetch = transport([
      { encoding: "base64", content },
      { encoding: "base64", content },
    ]);
    expect(
      await new GitHubClient("token", fetch).downloadBlob("1", "photo1"),
    ).toEqual(bytes);
    expect(
      await new GitHubClient("", fetch).downloadBlob("1", "photo1"),
    ).toEqual(bytes);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      "https://api.github.com/repositories/1/git/blobs/photo1",
      "https://api.github.com/repositories/1/git/blobs/photo1",
    ]);
    expect(fetch.mock.calls[0][1]!.method).toBe("GET");
    expect(fetch.mock.calls[0][1]!.headers).toHaveProperty(
      "Authorization",
      "Bearer token",
    );
    expect(fetch.mock.calls[1][1]!.headers).not.toHaveProperty("Authorization");
  });
  it("rejects a blob that GitHub refuses or does not send as base64", async () => {
    const missing = vi.fn<typeof globalThis.fetch>(async () =>
      Response.json({ message: "Not Found" }, { status: 404 }),
    );
    await expect(
      new GitHubClient("", missing).downloadBlob("1", "photo1"),
    ).rejects.toThrow("GitHub 404.");
    const utf8 = transport([{ encoding: "utf-8", content: "PNG" }]);
    await expect(
      new GitHubClient("", utf8).downloadBlob("1", "photo1"),
    ).rejects.toThrow("Unsupported encoding");
  });
  it("never uploads a stored repository image", async () => {
    const idle = transport([]);
    const clean = storeRepositoryImage(
      {
        ...workspace,
        notes: [{ path: "hello.md", content: "# Hello", base: "# Hello" }],
      },
      "photo.png",
      png,
    );
    expect(
      await new GitHubClient("token", idle).sync(
        clean,
        "Update",
        "Writer",
        "writer@example.com",
      ),
    ).toBe(clean);
    expect(idle).not.toHaveBeenCalled();
  });
  it("rejects incomplete Git trees before storing any notes", async () => {
    const fetch = transport([
      { id: 1, full_name: "writer/notes", default_branch: "main" },
      { object: { sha: "head" } },
      { tree: { sha: "tree" } },
      { truncated: true, tree: [] },
    ]);
    await expect(
      new GitHubClient("", fetch).download(repositoryAddress("writer/notes")),
    ).rejects.toThrow("too large");
  });
  it.each([401, 403, 404])(
    "reports GitHub %s without exposing the response body",
    async (status) => {
      const token = "test-repository-token";
      const fetch = vi.fn<typeof globalThis.fetch>(async () =>
        Response.json({ message: `Rejected ${token}` }, { status }),
      );
      await expect(
        new GitHubClient(token, fetch).download(
          repositoryAddress("writer/notes"),
        ),
      ).rejects.toThrow(new RegExp(`^GitHub ${status}\\. (?!.*${token})`));
      expect(fetch).toHaveBeenCalledTimes(1);
    },
  );
});

describe("fetching an update", () => {
  const markdown = (text: string) => ({
    encoding: "base64",
    content: Buffer.from(text).toString("base64"),
  });
  it("stops after the ref request when the branch has not moved", async () => {
    const fetch = transport([repository, { object: { sha: "old" } }]);
    const onResolved = vi.fn(async () => {});
    expect(
      await new GitHubClient("token", fetch).fetchUpdate(workspace, onResolved),
    ).toBeNull();
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      "https://api.github.com/repositories/1",
      "https://api.github.com/repositories/1/git/ref/heads/notes%2Fmain",
    ]);
    expect(onResolved).toHaveBeenCalledExactlyOnceWith(repository);
  });
  it("reads the stored branch of the repository ID and returns the Markdown contents", async () => {
    const entries = [
      { path: "docs", type: "tree", mode: "040000", sha: "t1" },
      { path: "docs/a.md", type: "blob", mode: "100644", sha: "b1", size: 3 },
      { path: ".hidden/b.md", type: "blob", mode: "100644", sha: "b2" },
      { path: "link.md", type: "blob", mode: "120000", sha: "b3" },
      { path: "photo.png", type: "blob", mode: "100644", sha: "b4" },
    ];
    const fetch = transport([
      { ...repository, full_name: "writer/renamed", default_branch: "main" },
      { object: { sha: "new" } },
      { tree: { sha: "newtree" } },
      { truncated: false, tree: entries },
      markdown("# Héllo 🌱\r\n"),
    ]);
    const result = await new GitHubClient("token", fetch).fetchUpdate(
      workspace,
    );
    expect(result).toEqual({
      head: "new",
      tree: "newtree",
      entries,
      directories: ["docs"],
      markdown: new Map([["docs/a.md", "# Héllo 🌱\r\n"]]),
    });
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      "https://api.github.com/repositories/1",
      "https://api.github.com/repositories/1/git/ref/heads/notes%2Fmain",
      "https://api.github.com/repositories/1/git/commits/new",
      "https://api.github.com/repositories/1/git/trees/newtree?recursive=1",
      "https://api.github.com/repositories/1/git/blobs/b1",
    ]);
    for (const [, request] of fetch.mock.calls) {
      expect(request?.method).toBe("GET");
      expect(request?.redirect).toBe("error");
      expect(request?.headers).toHaveProperty("Authorization", "Bearer token");
    }
  });
  it("works without a token", async () => {
    const fetch = transport([repository, { object: { sha: "old" } }]);
    expect(await new GitHubClient("", fetch).fetchUpdate(workspace)).toBeNull();
    for (const [, request] of fetch.mock.calls)
      expect(request?.headers).not.toHaveProperty("Authorization");
  });
  it("refuses a different repository ID before reading the branch", async () => {
    const fetch = transport([{ ...repository, id: 2 }]);
    const onResolved = vi.fn(async () => {});
    await expect(
      new GitHubClient("token", fetch).fetchUpdate(workspace, onResolved),
    ).rejects.toThrow("GitHub returned a different repository than expected");
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(onResolved).not.toHaveBeenCalled();
  });
  it.each([
    ["a truncated tree", { truncated: true, tree: [] }, "too large"],
    [
      "more than 1,000 notes",
      {
        truncated: false,
        tree: Array.from({ length: 1001 }, (_, i) => ({
          path: `n${i}.md`,
          type: "blob",
          mode: "100644",
          sha: `b${i}`,
        })),
      },
      "up to 1,000 notes and 20 MB",
    ],
    [
      "more than 20 MB of Markdown",
      {
        truncated: false,
        tree: [
          {
            path: "big.md",
            type: "blob",
            mode: "100644",
            sha: "b1",
            size: 20_000_001,
          },
        ],
      },
      "up to 1,000 notes and 20 MB",
    ],
  ])("refuses %s like the first download", async (_, tree, message) => {
    const fetch = transport([
      repository,
      { object: { sha: "new" } },
      { tree: { sha: "newtree" } },
      tree,
    ]);
    await expect(
      new GitHubClient("", fetch).fetchUpdate(workspace),
    ).rejects.toThrow(message);
    expect(fetch).toHaveBeenCalledTimes(4);
  });
  it("refuses Markdown that is not valid UTF-8", async () => {
    const fetch = transport([
      repository,
      { object: { sha: "new" } },
      { tree: { sha: "newtree" } },
      {
        truncated: false,
        tree: [{ path: "a.md", type: "blob", mode: "100644", sha: "b1" }],
      },
      {
        encoding: "base64",
        content: Buffer.from([0xff, 0xfe]).toString("base64"),
      },
    ]);
    await expect(
      new GitHubClient("", fetch).fetchUpdate(workspace),
    ).rejects.toThrow();
  });
});
