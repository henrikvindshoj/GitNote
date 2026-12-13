import { resolveImagePath } from "./images";
import { isMarkdown, parentPath, resolveRelativePath } from "./model";

const scheme = /^[a-z][a-z0-9+.-]*:/i;

export const isRelativeLink = (href: string) =>
  !!href &&
  !scheme.test(href) &&
  !href.startsWith("/") &&
  !href.startsWith("#");

// A relative link names a note through the same checks as images; the fragment is ignored and anything else resolves to nothing.
export function resolveNoteLink(notePath: string, href: string) {
  if (!isRelativeLink(href) || href.includes("?")) return null;
  const path = href.split("#")[0];
  return path ? resolveRelativePath(notePath, path) : null;
}

const encodeName = (text: string) =>
  encodeURIComponent(text).replace(/\(/g, "%28").replace(/\)/g, "%29");

const encodeSegments = (value: string, encode: (segment: string) => string) =>
  value
    .split("/")
    .map((segment) =>
      segment === "." || segment === ".." ? segment : encode(segment),
    )
    .join("/");

// The dialog saves a typed path percent-encoded; a typed `#` is part of the file name. A value with `%` links a note of exactly that
// literal name if one exists, is read literally if an escape is malformed, and is otherwise kept as already encoded and checked decoded.
export function noteLinkHref(
  notePath: string,
  input: string,
  hasNote: (path: string) => boolean,
) {
  const value = input.trim();
  if (
    !value ||
    scheme.test(value) ||
    value.startsWith("/") ||
    value.includes("\\")
  )
    return null;
  const markdownPath = (href: string) => {
    const path = resolveNoteLink(notePath, href);
    return path && isMarkdown(path) ? path : null;
  };
  const literal = encodeSegments(value, encodeName);
  const literalPath = markdownPath(literal);
  if (!value.includes("%") || /%(?![0-9a-f]{2})/i.test(value))
    return literalPath ? literal : null;
  if (literalPath && hasNote(literalPath)) return literal;
  const encoded = encodeSegments(value, (segment) =>
    segment
      .split(/(%[0-9a-f]{2})/i)
      .map((part, i) => (i % 2 ? part : encodeName(part)))
      .join(""),
  );
  return markdownPath(encoded) ? encoded : null;
}

// A moved note keeps pointing at the same files: each relative inline link or image destination outside code that resolved from the
// old path but would not from the new folder is replaced by the encoded path from the new folder. A self-link follows the note.
export function rewriteMovedLinks(markdown: string, from: string, to: string) {
  const rewrite = (dest: string, image: boolean) => {
    const resolve = image ? resolveImagePath : resolveNoteLink;
    const path = resolve(from, dest);
    if (!path) return null;
    const target = path === from ? to : path;
    if (resolve(to, dest) === target) return null;
    const folder = parentPath(to).split("/").filter(Boolean);
    const parts = target.split("/");
    let common = 0;
    while (
      common < folder.length &&
      common < parts.length - 1 &&
      folder[common] === parts[common]
    )
      common++;
    const relative = [
      ...folder.slice(common).map(() => ".."),
      ...parts.slice(common),
    ].join("/");
    const hash = dest.indexOf("#");
    return (
      encodeSegments(relative, encodeName) +
      (hash === -1 ? "" : dest.slice(hash))
    );
  };
  const edits: { start: number; end: number; text: string }[] = [];
  for (const [start, end] of proseBlocks(markdown))
    scanInline(markdown, start, end, rewrite, edits);
  let result = "";
  let index = 0;
  for (const edit of edits.sort((a, b) => a.start - b.start)) {
    result += markdown.slice(index, edit.start) + edit.text;
    index = edit.end;
  }
  return result + markdown.slice(index);
}

// Splits the note into runs of prose lines; blank lines, headings and fenced or indented code end a run, and code is never returned.
function proseBlocks(markdown: string) {
  const blocks: [number, number][] = [];
  let fence: { char: string; length: number } | null = null;
  // At the start, after a blank line, a heading or code, an indented line is code.
  let codeMayStart = true;
  let start = -1;
  const close = (end: number) => {
    if (start !== -1) blocks.push([start, end]);
    start = -1;
  };
  for (let offset = 0; offset < markdown.length;) {
    const newline = markdown.indexOf("\n", offset);
    const next = newline === -1 ? markdown.length : newline + 1;
    const line = markdown.slice(offset, next).replace(/\r?\n$/, "");
    const opener = /^ {0,3}(?:`{3,}(?!.*`)|~{3,})/.exec(line);
    if (fence) {
      const closer = /^ {0,3}(`+|~+)[ \t]*$/.exec(line);
      if (
        closer &&
        closer[1][0] === fence.char &&
        closer[1].length >= fence.length
      )
        fence = null;
      codeMayStart = true;
    } else if (/^[ \t]*$/.test(line)) {
      close(offset);
      codeMayStart = true;
    } else if (codeMayStart && /^(?: {0,3}\t| {4})/.test(line)) {
      close(offset);
    } else if (opener) {
      close(offset);
      const run = opener[0].trimStart();
      fence = { char: run[0], length: run.length };
      codeMayStart = true;
    } else if (/^ {0,3}#{1,6}(?:[ \t]|$)/.test(line)) {
      close(offset);
      blocks.push([offset, offset + line.length]);
      codeMayStart = true;
    } else {
      if (start === -1) start = offset;
      codeMayStart = false;
    }
    offset = next;
  }
  close(markdown.length);
  return blocks;
}

const punctuation = /[!-/:-@[-`{-~]/;
const autolinkOrTag = new RegExp(
  [
    /<[a-zA-Z][a-zA-Z0-9+.-]{1,31}:[^\s<>]*>/,
    /<[a-zA-Z][a-zA-Z0-9-]*(?:\s+[a-zA-Z_:][\w.:-]*(?:\s*=\s*(?:[^\s"'=<>`]+|'[^']*'|"[^"]*"))?)*\s*\/?>/,
    /<\/[a-zA-Z][a-zA-Z0-9-]*\s*>/,
    /<!--[\s\S]*?-->/,
  ]
    .map((part) => part.source)
    .join("|"),
  "y",
);

// Returns the index after an escape, code span, autolink or HTML tag at `i`, or `i` itself; none of them can hold a link.
function skipLiteral(text: string, i: number, end: number) {
  const char = text[i];
  if (char === "\\")
    return i + 1 < end && punctuation.test(text[i + 1]) ? i + 2 : i;
  if (char === "`") {
    let run = i;
    while (run < end && text[run] === "`") run++;
    const length = run - i;
    for (let j = run; j < end;) {
      if (text[j] !== "`") {
        j++;
        continue;
      }
      let k = j;
      while (k < end && text[k] === "`") k++;
      if (k - j === length) return k;
      j = k;
    }
    return run;
  }
  if (char === "<") {
    autolinkOrTag.lastIndex = i;
    const match = autolinkOrTag.exec(text);
    if (match && i + match[0].length <= end) return i + match[0].length;
  }
  return i;
}

// Collects rewrites for the inline links and images in text[start, end) and reports whether it holds a link, which a link may not contain.
function scanInline(
  text: string,
  start: number,
  end: number,
  rewrite: (dest: string, image: boolean) => string | null,
  edits: { start: number; end: number; text: string }[],
): boolean {
  let hasLink = false;
  for (let i = start; i < end;) {
    const skipped = skipLiteral(text, i, end);
    if (skipped !== i) {
      i = skipped;
      continue;
    }
    const image = text[i] === "!" && text[i + 1] === "[";
    if (text[i] !== "[" && !image) {
      i++;
      continue;
    }
    const open = image ? i + 1 : i;
    const close = closingBracket(text, open, end);
    const target = close === -1 ? null : inlineTarget(text, close + 1, end);
    if (!target) {
      i = open + 1;
      continue;
    }
    const nested = scanInline(text, open + 1, close, rewrite, edits);
    if (nested && !image) {
      hasLink = true;
      i = close + 1;
      continue;
    }
    const dest = text.slice(target.destStart, target.destEnd);
    const replacement = rewrite(dest, image);
    if (replacement !== null)
      edits.push({
        start: target.destStart,
        end: target.destEnd,
        text: replacement,
      });
    hasLink ||= nested || !image;
    i = target.end;
  }
  return hasLink;
}

function closingBracket(text: string, open: number, end: number) {
  let depth = 1;
  for (let i = open + 1; i < end;) {
    const skipped = skipLiteral(text, i, end);
    if (skipped !== i) {
      i = skipped;
      continue;
    }
    if (text[i] === "[") depth++;
    else if (text[i] === "]" && --depth === 0) return i;
    i++;
  }
  return -1;
}

// Parses `(destination "title")` at `i`; the destination is bare with balanced parentheses or wrapped in <…>.
function inlineTarget(text: string, i: number, end: number) {
  if (text[i] !== "(") return null;
  const space = (j: number) => {
    while (j < end && /[ \t\r\n]/.test(text[j])) j++;
    return j;
  };
  let j = space(i + 1);
  let destStart: number;
  let destEnd: number;
  if (text[j] === "<") {
    let k = j + 1;
    while (k < end && !/[<>\r\n]/.test(text[k]))
      k += text[k] === "\\" && punctuation.test(text[k + 1] ?? "") ? 2 : 1;
    if (text[k] !== ">" || k >= end) return null;
    destStart = j + 1;
    destEnd = k;
    j = k + 1;
  } else {
    let depth = 0;
    let k = j;
    while (k < end && text[k] > " " && text[k] !== "\x7f") {
      if (text[k] === "\\" && punctuation.test(text[k + 1] ?? "")) {
        k += 2;
        continue;
      }
      if (text[k] === "(") depth++;
      else if (text[k] === ")" && depth-- === 0) break;
      k++;
    }
    if (depth > 0) return null;
    destStart = j;
    destEnd = k;
    j = k;
  }
  const afterSpace = space(j);
  const quote = text[afterSpace];
  if (afterSpace > j && (quote === '"' || quote === "'" || quote === "(")) {
    const closer = quote === "(" ? ")" : quote;
    let k = afterSpace + 1;
    while (k < end && text[k] !== closer) {
      if (quote === "(" && text[k] === "(") return null;
      k += text[k] === "\\" ? 2 : 1;
    }
    if (k >= end) return null;
    j = space(k + 1);
  } else j = afterSpace;
  return text[j] === ")" && j < end ? { destStart, destEnd, end: j + 1 } : null;
}
