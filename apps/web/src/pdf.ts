import { visiblePath, type TreeEntry, type Workspace } from "./model";

export const maxPdfBytes = 25 * 1024 * 1024;

export const isPdf = (path: string) => /\.pdf$/i.test(path);

// Only regular files in the stored tree are listed; symlinks, submodules and hidden paths never are.
export const viewablePdfs = (workspace: Workspace): TreeEntry[] =>
  workspace.entries.filter(
    (entry) =>
      entry.type === "blob" &&
      (entry.mode === "100644" || entry.mode === "100755") &&
      visiblePath(entry.path) &&
      isPdf(entry.path),
  );

export const pdfWithinLimit = (entry: TreeEntry) =>
  (entry.size ?? 0) <= maxPdfBytes;

// The bytes decide; a .pdf name alone is not trusted.
export const hasPdfSignature = (bytes: Uint8Array) =>
  Array.from("%PDF-").every((char, i) => bytes[i] === char.charCodeAt(0));

export function describePdf(entry: TreeEntry) {
  if (entry.size === undefined) return "PDF";
  const kilobytes = Math.max(1, Math.round(entry.size / 1024));
  const size =
    kilobytes < 1024
      ? `${kilobytes} KB`
      : `${(entry.size / 1024 / 1024).toFixed(1)} MB`;
  return `PDF · ${size}`;
}
