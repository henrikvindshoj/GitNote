import {
  changes,
  isMarkdown,
  pendingDeletions,
  visiblePath,
  type RemoteSnapshot,
  type Repository,
  type RepositoryFullName,
  type TreeEntry,
  type Workspace,
} from "./model";
import { pendingImages } from "./images";
const API = "https://api.github.com";
const errorGuidance: Partial<Record<number, string>> = {
  401: "GitHub rejected the token. Check that it is valid.",
  403: "Check token permissions, branch rules, or API rate limits.",
  404: "Check the repository address, branch, and token access.",
  422: "GitHub could not apply the request. Check the branch and repository rules.",
};
const segment = encodeURIComponent;
const differentRepository =
  "GitHub returned a different repository than expected. Your edits are safe locally. Export them before adding a fresh copy.";
export const validEmail = (email: string) =>
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

// Chunk the conversion so a large image cannot overflow the call stack.
function base64(bytes: Uint8Array) {
  let binary = "";
  for (let start = 0; start < bytes.length; start += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
  return btoa(binary);
}

type GitBlob = { content: string; encoding: string };
// GitHub wraps base64 blob content across lines.
function blobBytes(blob: GitBlob, name: string) {
  if (blob.encoding !== "base64")
    throw new Error(`Unsupported encoding for ${name}.`);
  return Uint8Array.from(atob(blob.content.replace(/\s/g, "")), (char) =>
    char.charCodeAt(0),
  );
}

export class GitHubRequestError extends Error {
  constructor(readonly status: number) {
    const guidance = errorGuidance[status];
    super(`GitHub ${status}.${guidance ? ` ${guidance}` : ""}`);
  }
}

export class RepositoryIdentityError extends Error {
  constructor() {
    super(
      "GitHub returned a different repository than expected. Close and reopen Add a repository. Enter the intended repository’s current owner/repository address, then enter its token if needed.",
    );
  }
}

export class RemoteBranchChangedError extends Error {
  constructor() {
    super(
      "The remote branch has changed. Your edits are safe locally. Use Update from GitHub to bring in the newer commits, then sync again.",
    );
  }
}

export class GitHubClient {
  constructor(
    private token = "",
    private transport: typeof fetch = (...args) => globalThis.fetch(...args),
  ) {}
  private async request<T>(
    path: string,
    method = "GET",
    body?: unknown,
    redirect: "error" | "manual" = "error",
  ): Promise<T> {
    const response = await this.transport(`${API}${path}`, {
      method,
      headers: {
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      cache: "no-store",
      redirect,
      signal: AbortSignal.timeout(60_000),
    }).catch(() => {
      throw new Error(
        "Could not complete the GitHub request. Check your connection, repository address, and token.",
      );
    });
    if (response.type === "opaqueredirect")
      throw new Error(
        "GitHub redirected this repository address. Confirm the repository’s current address on GitHub, then enter it in Add a repository.",
      );
    if (!response.ok) throw new GitHubRequestError(response.status);
    return response.json().catch(() => {
      throw new Error("GitHub returned an invalid response.");
    }) as Promise<T>;
  }
  private repositoryByName(fullName: RepositoryFullName) {
    const path = `/repos/${fullName.split("/").map(segment).join("/")}`;
    // Let an unpinned address report a redirect without requesting its destination.
    return this.request<Repository>(path, "GET", undefined, "manual");
  }
  private repositoryById(id: string) {
    return this.request<Repository>(`/repositories/${segment(id)}`);
  }
  async download(
    fullName: RepositoryFullName,
    expectedId?: number,
    onRepositoryResolved?: (repository: Repository) => void | Promise<void>,
  ): Promise<Workspace> {
    const repository =
      expectedId === undefined
        ? await this.repositoryByName(fullName)
        : await this.repositoryById(String(expectedId));
    if (expectedId !== undefined && repository.id !== expectedId)
      throw new RepositoryIdentityError();
    await onRepositoryResolved?.(repository);
    const path = `/repositories/${segment(String(repository.id))}`;
    const ref = await this.request<{ object: { sha: string } }>(
      `${path}/git/ref/heads/${segment(repository.default_branch)}`,
    );
    const remote = await this.readSnapshot(path, ref.object.sha);
    return {
      id: String(repository.id),
      fullName: repository.full_name,
      branch: repository.default_branch,
      head: remote.head,
      tree: remote.tree,
      entries: remote.entries,
      notes: Array.from(remote.markdown, ([path, content]) => ({
        path,
        content,
        base: content,
      })),
      directories: remote.directories,
      updatedAt: new Date().toISOString(),
    };
  }
  // Shared by download and fetchUpdate so both apply the same tree checks, filters and limits.
  private async readSnapshot(
    path: string,
    head: string,
  ): Promise<RemoteSnapshot> {
    const commit = await this.request<{ tree: { sha: string } }>(
      `${path}/git/commits/${head}`,
    );
    const tree = await this.request<{ tree: TreeEntry[]; truncated: boolean }>(
      `${path}/git/trees/${commit.tree.sha}?recursive=1`,
    );
    if (tree.truncated)
      throw new Error(
        "This repository is too large to download completely. Use a smaller notes repository.",
      );
    const markdown = tree.tree.filter(
      (e) =>
        e.type === "blob" &&
        (e.mode === "100644" || e.mode === "100755") &&
        isMarkdown(e.path) &&
        visiblePath(e.path),
    );
    if (
      markdown.length > 1000 ||
      markdown.reduce((sum, e) => sum + (e.size ?? 0), 0) > 20_000_000
    ) {
      throw new Error(
        "This web MVP supports up to 1,000 notes and 20 MB of Markdown per repository.",
      );
    }
    const contents = new Map<string, string>();
    // Limit concurrent requests to avoid flooding GitHub for larger notebooks.
    for (let start = 0; start < markdown.length; start += 5) {
      for (const [file, content] of await Promise.all(
        markdown.slice(start, start + 5).map(async (entry) => {
          const bytes = blobBytes(
            await this.request<GitBlob>(`${path}/git/blobs/${entry.sha}`),
            entry.path,
          );
          const content = new TextDecoder("utf-8", {
            fatal: true,
            ignoreBOM: true,
          }).decode(bytes);
          return [entry.path, content] as const;
        }),
      ))
        contents.set(file, content);
    }
    return {
      head,
      tree: commit.tree.sha,
      entries: tree.tree,
      directories: tree.tree
        .filter((e) => e.type === "tree" && visiblePath(e.path))
        .map((e) => e.path),
      markdown: contents,
    };
  }
  // Reads the stored branch of the verified repository ID; null means GitHub still has the stored head.
  async fetchUpdate(
    workspace: Workspace,
    onRepositoryResolved?: (repository: Repository) => Promise<void>,
  ): Promise<RemoteSnapshot | null> {
    const repository = await this.repositoryById(workspace.id);
    if (String(repository.id) !== workspace.id)
      throw new Error(differentRepository);
    await onRepositoryResolved?.(repository);
    const path = `/repositories/${segment(workspace.id)}`;
    const ref = await this.request<{ object: { sha: string } }>(
      `${path}/git/ref/heads/${segment(workspace.branch)}`,
    );
    if (ref.object.sha === workspace.head) return null;
    return this.readSnapshot(path, ref.object.sha);
  }
  // Bound to the repository ID and a blob SHA from the stored tree, so a note's text cannot choose what is fetched.
  async downloadBlob(repositoryId: string, sha: string): Promise<Uint8Array> {
    return blobBytes(
      await this.request<GitBlob>(
        `/repositories/${segment(repositoryId)}/git/blobs/${segment(sha)}`,
      ),
      sha,
    );
  }
  async sync(
    workspace: Workspace,
    message: string,
    name: string,
    email: string,
    onRepositoryResolved?: (repository: Repository) => Promise<void>,
  ): Promise<Workspace> {
    if (!this.token)
      throw new Error(
        "Set a repository token in Repository settings before syncing.",
      );
    if (!message.trim() || !name.trim() || !validEmail(email))
      throw new Error("Enter a commit message, author name, and valid email.");
    const changed = changes(workspace);
    const images = pendingImages(workspace);
    const deletions = pendingDeletions(workspace);
    if (!changed.length && !images.length && !deletions.length)
      return workspace;
    const repository = await this.repositoryById(workspace.id);
    if (String(repository.id) !== workspace.id)
      throw new Error(differentRepository);
    await onRepositoryResolved?.(repository);
    // Keep Git operations bound to the verified ID if the name changes mid-sync.
    const path = `/repositories/${segment(workspace.id)}`;
    const refPath = `${path}/git/refs/heads/${segment(workspace.branch)}`;
    const current = await this.request<{ object: { sha: string } }>(
      `${path}/git/ref/heads/${segment(workspace.branch)}`,
    );
    if (current.object.sha !== workspace.head)
      throw new RemoteBranchChangedError();
    const blobs: TreeEntry[] = [];
    for (const image of images) {
      const blob = await this.request<{ sha: string }>(
        `${path}/git/blobs`,
        "POST",
        { content: base64(image.bytes), encoding: "base64" },
      );
      blobs.push({
        path: image.path,
        mode: "100644",
        type: "blob",
        sha: blob.sha,
      });
    }
    const mode = (file: string) =>
      workspace.entries.find((entry) => entry.path === file)?.mode ?? "100644";
    const tree = await this.request<{ sha: string }>(
      `${path}/git/trees`,
      "POST",
      {
        base_tree: workspace.tree,
        tree: [
          ...changed.map((note) => ({
            path: note.path,
            mode: mode(note.path),
            type: "blob",
            content: note.content,
          })),
          ...blobs,
          // A null SHA removes the path from the base tree.
          ...deletions.map((deletion) => ({
            path: deletion.path,
            mode: mode(deletion.path),
            type: "blob",
            sha: null,
          })),
        ],
      },
    );
    const commit = await this.request<{ sha: string }>(
      `${path}/git/commits`,
      "POST",
      {
        message: message.trim(),
        tree: tree.sha,
        parents: [workspace.head],
        author: { name: name.trim(), email: email.trim() },
      },
    );
    // GitHub rejects a non-fast-forward update if another writer wins the race.
    await this.request(refPath, "PATCH", { sha: commit.sha, force: false });
    return {
      ...workspace,
      fullName: repository.full_name,
      head: commit.sha,
      tree: tree.sha,
      entries: workspace.entries.filter(
        (entry) => !deletions.some((deletion) => deletion.path === entry.path),
      ),
      notes: workspace.notes.map((note) => ({ ...note, base: note.content })),
      ...(workspace.deletions && { deletions: [] }),
      ...(workspace.images && {
        images: workspace.images.map((image) => ({ ...image, synced: true })),
      }),
      updatedAt: new Date().toISOString(),
    };
  }
}
