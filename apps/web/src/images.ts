import {
  parentPath,
  safePath,
  visiblePath,
  type LocalImage,
  type TreeEntry,
  type Workspace,
} from "./model";

export const maxImageBytes = 5 * 1024 * 1024;
const signatures: {
  type: LocalImage["type"];
  ext: string;
  test: (bytes: Uint8Array) => boolean;
}[] = [
  {
    type: "image/png",
    ext: "png",
    test: (b) =>
      startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  },
  {
    type: "image/jpeg",
    ext: "jpg",
    test: (b) => startsWith(b, [0xff, 0xd8, 0xff]),
  },
  {
    type: "image/gif",
    ext: "gif",
    test: (b) => ascii(b, 0, "GIF87a") || ascii(b, 0, "GIF89a"),
  },
  {
    type: "image/webp",
    ext: "webp",
    test: (b) => ascii(b, 0, "RIFF") && ascii(b, 8, "WEBP"),
  },
];
const startsWith = (bytes: Uint8Array, prefix: number[]) =>
  prefix.every((byte, i) => bytes[i] === byte);
const ascii = (bytes: Uint8Array, offset: number, text: string) =>
  startsWith(
    bytes.subarray(offset),
    Array.from(text, (char) => char.charCodeAt(0)),
  );

// The file signature decides the type; clipboard MIME types and names are not trusted.
export function imageType(bytes: Uint8Array) {
  const match = signatures.find(({ test }) => test(bytes));
  return match ? { type: match.type, ext: match.ext } : null;
}

export function pastedImageName(date: Date, ext: string) {
  const pad = (value: number) => String(value).padStart(2, "0");
  const stamp = [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds()),
  ].join("");
  return `Pasted image ${stamp}.${ext}`;
}

export function addImage(
  workspace: Workspace,
  notePath: string,
  bytes: Uint8Array,
  date: Date,
): { workspace: Workspace; reference: string } {
  const detected = imageType(bytes);
  if (!detected)
    throw new Error("Only PNG, JPEG, GIF and WebP images can be pasted.");
  if (bytes.length > maxImageBytes)
    throw new Error("Images must be 5 MB or smaller.");
  const images = workspace.images ?? [];
  const folder = [parentPath(notePath), "images"].filter(Boolean).join("/");
  const files = new Set([
    ...workspace.entries.filter((e) => e.type !== "tree").map((e) => e.path),
    ...workspace.notes.map((n) => n.path),
    ...images.map((i) => i.path),
  ]);
  const used = new Set([
    ...files,
    ...workspace.entries.map((e) => e.path),
    ...workspace.directories,
  ]);
  if (files.has(folder))
    throw new Error(
      "A file named images is in the way. Rename it to paste images here.",
    );
  const base = pastedImageName(date, detected.ext);
  let name = base;
  for (let n = 1; used.has(`${folder}/${name}`); n++)
    name = base.replace(/(\.\w+)$/, ` ${n}$1`);
  const path = safePath(`${folder}/${name}`);
  const parents = folder
    .split("/")
    .map((_, i, parts) => parts.slice(0, i + 1).join("/"));
  return {
    workspace: {
      ...workspace,
      directories: [...new Set([...workspace.directories, ...parents])].sort(),
      images: [...images, { path, type: detected.type, bytes, synced: false }],
    },
    reference: `images/${encodeURIComponent(name)}`,
  };
}

// Only relative paths that stay inside the repository resolve; everything else is never loaded.
export function resolveImagePath(notePath: string, src: string) {
  if (
    !src ||
    /^[a-z][a-z0-9+.-]*:/i.test(src) ||
    src.startsWith("/") ||
    /[?#\\]/.test(src)
  )
    return null;
  const parts = parentPath(notePath).split("/").filter(Boolean);
  for (const segment of src.split("/")) {
    let part: string;
    try {
      part = decodeURIComponent(segment);
    } catch {
      return null;
    }
    if (part.includes("/")) return null;
    if (part === ".") continue;
    if (part === "..") {
      if (!parts.length) return null;
      parts.pop();
    } else parts.push(part);
  }
  const path = parts.join("/");
  try {
    return safePath(path) === path ? path : null;
  } catch {
    return null;
  }
}

// Obsidian's `![alt|800](...)` width suffix: only the last `|` counts, and only when digits run to the end.
export function imageWidth(alt: string): { alt: string; width: number | null } {
  const match = /^(.*)\|(\d+)$/s.exec(alt);
  const width = match ? Number(match[2]) : 0;
  return match && width > 0 && Number.isSafeInteger(width)
    ? { alt: match[1], width }
    : { alt, width: null };
}

// Only a regular file in the stored tree that is not stored here yet and not over the size limit is ever fetched.
export function repositoryImageEntry(
  workspace: Workspace,
  path: string,
): TreeEntry | null {
  if (workspace.images?.some((image) => image.path === path)) return null;
  const entry = workspace.entries.find((e) => e.path === path);
  return entry &&
    entry.type === "blob" &&
    (entry.mode === "100644" || entry.mode === "100755") &&
    visiblePath(entry.path) &&
    (entry.size ?? 0) <= maxImageBytes
    ? entry
    : null;
}

// A repository image is already on GitHub, so it is stored as synced and never counts as a change.
export function storeRepositoryImage(
  workspace: Workspace,
  path: string,
  bytes: Uint8Array,
): Workspace {
  const images = workspace.images ?? [];
  if (images.some((image) => image.path === path)) return workspace;
  const detected = imageType(bytes);
  if (!detected) throw new Error("Only PNG, JPEG, GIF and WebP images load.");
  if (bytes.length > maxImageBytes)
    throw new Error("Images must be 5 MB or smaller.");
  return {
    ...workspace,
    images: [...images, { path, type: detected.type, bytes, synced: true }],
  };
}

export const pendingImages = (workspace: Workspace) =>
  (workspace.images ?? []).filter((image) => !image.synced);

export function describeImage(image: LocalImage) {
  const kilobytes = Math.max(1, Math.round(image.bytes.length / 1024));
  const size =
    kilobytes < 1024
      ? `${kilobytes} KB`
      : `${(image.bytes.length / 1024 / 1024).toFixed(1)} MB`;
  return `${image.type.slice(6).toUpperCase()} image · ${size}`;
}
