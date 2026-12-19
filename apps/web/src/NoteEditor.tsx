import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  EditorContent,
  useEditor,
  useEditorState,
  type Editor,
  type JSONContent,
  type UseEditorOptions,
} from "@tiptap/react";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import StarterKit from "@tiptap/starter-kit";
import { Markdown } from "@tiptap/markdown";
import Image from "@tiptap/extension-image";
import Paragraph from "@tiptap/extension-paragraph";
import LinkMark from "@tiptap/extension-link";
import {
  Bold,
  Italic,
  List,
  ListOrdered,
  Quote,
  Code,
  Link,
  FileSymlink,
  Undo2,
  Redo2,
  Minus,
  Download,
  FolderInput,
  Trash2,
} from "lucide-react";
import {
  fileName,
  requiresSource,
  writeAutolinkUrl,
  type LocalImage,
  type Note,
} from "./model";
import { imageWidth, resolveImagePath } from "./images";
import { isRelativeLink, noteLinkHref, resolveNoteLink } from "./links";

// Office apps put a rendered image beside the copied text; only take over pastes that carry no plain text.
function pastedFile(data: DataTransfer | null) {
  return data?.types.includes("text/plain") ? undefined : data?.files[0];
}

// A relative or root link would load a page on the app's own origin, so clicks on one never navigate; ProseMirror still places the caret.
function blockAppNavigation(event: MouseEvent) {
  const href =
    event.target instanceof Element
      ? event.target.closest("a")?.getAttribute("href")
      : null;
  if (href && (isRelativeLink(href) || href.startsWith("/")))
    event.preventDefault();
  return false;
}

// A relative target is shown as a plain path; one with a bad escape is shown raw.
function shownHref(href: string) {
  if (!isRelativeLink(href)) return href;
  try {
    return decodeURIComponent(href);
  } catch {
    return href;
  }
}

const linkError =
  "Enter an https, http or mailto address, or a relative path to a .md note in this repository.";

// Images are inline, so a paragraph holding only an image stays a paragraph; Tiptap unwraps it into the document, where edits merge neighbouring images.
const ImageParagraph = Paragraph.extend({
  parseMarkdown(token, helpers) {
    return token.tokens?.length === 1 && token.tokens[0].type === "image"
      ? helpers.createNode(
          "paragraph",
          undefined,
          helpers.parseInline(token.tokens),
        )
      : this.parent!(token, helpers);
  },
});

// A link read from <https://...> is written back in that form while its text is still its URL; every other link keeps Tiptap's [text](href).
const AutolinkLink = LinkMark.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      angleBrackets: {
        default: false,
        rendered: false,
        parseHTML: () => false,
      },
    };
  },
  parseMarkdown(token, helpers) {
    return helpers.applyMark("link", helpers.parseInline(token.tokens || []), {
      href: token.href,
      title: token.title || null,
      angleBrackets: token.raw === `<${token.href}>`,
    });
  },
  renderMarkdown(node, helpers, ctx) {
    const href = node.attrs?.href ?? "";
    return node.attrs?.angleBrackets &&
      !node.attrs.title &&
      ctx.meta?.markText === href &&
      writeAutolinkUrl.test(href)
      ? `<${helpers.renderChildren(node)}>`
      : this.parent!(node, helpers, ctx);
  },
});

// Formatting inside an autolink cannot sit between its angle brackets, so a link run that carries any other mark is written as [text](href).
function plainAutolinks(node: JSONContent): JSONContent {
  if (!node.content) return node;
  const content = node.content.map(plainAutolinks);
  const linked = (child?: JSONContent) =>
    child?.type === "text" && !!child.marks?.some((m) => m.type === "link");
  for (let start = 0; start < content.length; start++) {
    if (!linked(content[start])) continue;
    let end = start;
    while (linked(content[end + 1])) end++;
    if (content.slice(start, end + 1).some((child) => child.marks!.length > 1))
      for (let index = start; index <= end; index++)
        content[index] = {
          ...content[index],
          marks: content[index].marks!.map((mark) =>
            mark.type === "link"
              ? { ...mark, attrs: { ...mark.attrs, angleBrackets: false } }
              : mark,
          ),
        };
    start = end;
  }
  return { ...node, content };
}

// A transaction with this meta redraws every image node view, so a placeholder becomes an image once its bytes are stored, without touching the document or its history.
const imageRefresh = new PluginKey<boolean>("imageRefresh");
const ImageRefresh = new Plugin<boolean>({
  key: imageRefresh,
  state: {
    init: () => false,
    apply: (tr) => tr.getMeta(imageRefresh) === true,
  },
  props: {
    decorations(state) {
      if (!imageRefresh.getState(state)) return null;
      const images: Decoration[] = [];
      state.doc.descendants((node, pos) => {
        if (node.type.name === "image")
          images.push(Decoration.node(pos, pos + node.nodeSize, {}));
      });
      return DecorationSet.create(state.doc, images);
    },
  },
});

export function downloadText(
  name: string,
  content: string,
  type = "text/markdown;charset=utf-8",
) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function NoteEditor({
  note,
  snapshotVersion,
  onChange,
  disabled,
  findImage,
  onPasteImage,
  loadImage,
  onMove,
  onDelete,
  onOpenLink,
  hasNote,
}: {
  note: Note;
  snapshotVersion: number;
  onChange: (content: string) => void;
  disabled: boolean;
  findImage: (path: string) => LocalImage | undefined;
  onPasteImage: (bytes: Uint8Array) => string | null;
  loadImage: (path: string) => Promise<boolean>;
  onMove: () => void;
  onDelete: () => void;
  onOpenLink: (path: string | null) => void;
  hasNote: (path: string) => boolean;
}) {
  const latest = useRef({ note, findImage, onPasteImage, loadImage });
  latest.current = { note, findImage, onPasteImage, loadImage };
  const imageUrls = useMemo(() => new Map<string, string>(), [snapshotVersion]);
  const requestedImages = useMemo(() => new Set<string>(), [snapshotVersion]);
  const editorRef = useRef<Editor | null>(null);
  useEffect(() => {
    return () => {
      for (const url of imageUrls.values()) URL.revokeObjectURL(url);
      imageUrls.clear();
    };
  }, [imageUrls]);
  function requestImage(path: string) {
    if (requestedImages.has(path)) return;
    requestedImages.add(path);
    void latest.current.loadImage(path).then((stored) => {
      const editor = editorRef.current;
      if (stored && editor && !editor.isDestroyed)
        editor.view.dispatch(editor.state.tr.setMeta(imageRefresh, true));
    });
  }
  // Only images stored in this workspace render, through blob: URLs; anything else is a placeholder until its repository file is stored.
  function imageView(src: string, text: string) {
    const { alt, width } = imageWidth(text);
    const path = resolveImagePath(latest.current.note.path, src);
    const image = path ? latest.current.findImage(path) : undefined;
    if (image) {
      let url = imageUrls.get(image.path);
      if (!url) {
        url = URL.createObjectURL(
          new Blob([image.bytes as Uint8Array<ArrayBuffer>], {
            type: image.type,
          }),
        );
        imageUrls.set(image.path, url);
      }
      const img = document.createElement("img");
      img.src = url;
      img.alt = alt;
      if (width !== null) img.width = width;
      return img;
    }
    if (path) requestImage(path);
    const placeholder = document.createElement("span");
    placeholder.className = "image-placeholder";
    placeholder.setAttribute("role", "img");
    placeholder.setAttribute("aria-label", alt || src);
    placeholder.title = "This image is not stored on this device.";
    placeholder.textContent = alt || src;
    return placeholder;
  }
  const sourceRequired = requiresSource(note.content);
  const [source, setSource] = useState(sourceRequired);
  useEffect(() => {
    if (sourceRequired) setSource(true);
  }, [sourceRequired]);
  const [linkOpen, setLinkOpen] = useState(false);
  const [url, setUrl] = useState("");
  // An existing relative target is shown decoded; submitting it unchanged keeps the original href.
  const [shownLink, setShownLink] = useState({ href: "", value: "" });
  const [urlInvalid, setUrlInvalid] = useState(false);
  const linkErrorId = useId();
  const editorOptions: UseEditorOptions = {
    extensions: [
      StarterKit.configure({
        paragraph: false,
        link: false,
      }),
      Markdown,
      ImageParagraph,
      AutolinkLink.configure({
        openOnClick: false,
        protocols: ["https", "http", "mailto"],
      }),
      Image.extend({
        addNodeView: () => (props) => {
          const src = String(props.node.attrs.src ?? "");
          const dom = imageView(src, String(props.node.attrs.alt ?? ""));
          const path = resolveImagePath(latest.current.note.path, src);
          return {
            dom,
            // Returning false makes ProseMirror build a new view, which replaces a placeholder whose image is now stored.
            update: (node) =>
              node.sameMarkup(props.node) &&
              (dom instanceof HTMLImageElement ||
                !path ||
                !latest.current.findImage(path)),
          };
        },
        addProseMirrorPlugins: () => [ImageRefresh],
      }).configure({ inline: true, allowBase64: false }),
    ],
    content: sourceRequired ? "" : note.content,
    contentType: "markdown",
    editable: !disabled,
    editorProps: {
      attributes: {
        "aria-label": "Note content",
        role: "textbox",
        "aria-multiline": "true",
        spellcheck: "true",
      },
      handleDOMEvents: {
        click: (_view, event) => blockAppNavigation(event),
        auxclick: (_view, event) => blockAppNavigation(event),
      },
      handlePaste: (view, event) => {
        const file = pastedFile(event.clipboardData);
        if (!file) return false;
        void file.arrayBuffer().then((buffer) => {
          const reference = latest.current.onPasteImage(new Uint8Array(buffer));
          if (reference && !view.isDestroyed)
            view.dispatch(
              view.state.tr
                .replaceSelectionWith(
                  view.state.schema.nodes.image.create({
                    src: reference,
                    alt: "",
                  }),
                )
                .scrollIntoView(),
            );
        });
        return true;
      },
    },
    onUpdate: ({ editor }) =>
      onChange(editor.markdown!.serialize(plainAutolinks(editor.getJSON()))),
  };
  const editor = useEditor(editorOptions, [snapshotVersion]);
  editorRef.current = editor;
  const linkHref = useEditorState({
    editor,
    selector: ({ editor }) => String(editor?.getAttributes("link").href ?? ""),
  });
  useEffect(() => {
    editor?.setEditable(!disabled, false);
  }, [editor, disabled]);
  const showSource = source || sourceRequired;
  function switchMode(next: boolean) {
    if (!next && !sourceRequired)
      editor?.commands.setContent(note.content, {
        contentType: "markdown",
        emitUpdate: false,
      });
    setSource(next);
  }
  const tools = [
    {
      label: "Bold",
      icon: Bold,
      run: () => editor?.chain().focus().toggleBold().run(),
    },
    {
      label: "Italic",
      icon: Italic,
      run: () => editor?.chain().focus().toggleItalic().run(),
    },
    {
      label: "Bullet list",
      icon: List,
      run: () => editor?.chain().focus().toggleBulletList().run(),
    },
    {
      label: "Numbered list",
      icon: ListOrdered,
      run: () => editor?.chain().focus().toggleOrderedList().run(),
    },
    {
      label: "Quote",
      icon: Quote,
      run: () => editor?.chain().focus().toggleBlockquote().run(),
    },
    {
      label: "Code block",
      icon: Code,
      run: () => editor?.chain().focus().toggleCodeBlock().run(),
    },
    {
      label: "Divider",
      icon: Minus,
      run: () => editor?.chain().focus().setHorizontalRule().run(),
    },
    {
      label: "Undo",
      icon: Undo2,
      run: () => editor?.chain().focus().undo().run(),
    },
    {
      label: "Redo",
      icon: Redo2,
      run: () => editor?.chain().focus().redo().run(),
    },
  ];
  return (
    <section className="editor-pane" aria-label="Markdown editor">
      <div className="editor-heading">
        <span className="muted">{note.path}</span>
        <div className="editor-actions">
          <div className="segmented">
            <button
              aria-pressed={!showSource}
              disabled={sourceRequired || disabled}
              onClick={() => switchMode(false)}
            >
              Write
            </button>
            <button
              aria-pressed={showSource}
              disabled={disabled}
              onClick={() => switchMode(true)}
            >
              Source
            </button>
          </div>
          <button
            className="icon-button"
            title="Download Markdown"
            aria-label="Download Markdown"
            onClick={() => downloadText(fileName(note.path), note.content)}
          >
            <Download size={17} />
          </button>
          <button
            className="icon-button"
            title="Rename or move"
            aria-label="Rename or move"
            disabled={disabled}
            onClick={onMove}
          >
            <FolderInput size={17} />
          </button>
          <button
            className="icon-button danger"
            title="Delete note"
            aria-label="Delete note"
            disabled={disabled}
            onClick={onDelete}
          >
            <Trash2 size={16} />
          </button>
        </div>
      </div>
      {!showSource && (
        <div className="formatting" role="toolbar" aria-label="Formatting">
          <select
            aria-label="Text style"
            disabled={disabled}
            defaultValue="paragraph"
            onChange={(event) => {
              const level = Number(event.target.value);
              if (level)
                editor
                  ?.chain()
                  .focus()
                  .toggleHeading({ level: level as 1 | 2 | 3 })
                  .run();
              else editor?.chain().focus().setParagraph().run();
            }}
          >
            <option value="paragraph">Paragraph</option>
            <option value="1">Heading 1</option>
            <option value="2">Heading 2</option>
            <option value="3">Heading 3</option>
          </select>
          {tools.map(({ label, icon: Icon, run }) => (
            <button
              key={label}
              aria-label={label}
              title={label}
              disabled={disabled}
              onClick={run}
            >
              <Icon size={17} />
            </button>
          ))}
          <button
            aria-label="Insert link"
            title="Insert link"
            disabled={disabled}
            onClick={() => {
              const href = String(editor?.getAttributes("link").href ?? "");
              const value = shownHref(href);
              setShownLink({ href, value });
              setUrl(value);
              setUrlInvalid(false);
              setLinkOpen(!linkOpen);
            }}
          >
            <Link size={17} />
          </button>
          {linkHref && isRelativeLink(linkHref) && (
            <button
              aria-label="Open linked note"
              title="Open linked note"
              disabled={disabled}
              onClick={() => onOpenLink(resolveNoteLink(note.path, linkHref))}
            >
              <FileSymlink size={17} />
            </button>
          )}
        </div>
      )}
      {linkOpen && !showSource && (
        <form
          className="link-form"
          onSubmit={(event) => {
            event.preventDefault();
            const value = url.trim();
            const href =
              isRelativeLink(shownLink.href) && value === shownLink.value
                ? shownLink.href
                : /^(https?:\/\/|mailto:)/i.test(value)
                  ? value
                  : noteLinkHref(note.path, value, hasNote);
            if (!href) {
              setUrlInvalid(true);
              return;
            }
            editor
              ?.chain()
              .focus()
              .extendMarkRange("link")
              .setLink({ href })
              .run();
            setLinkOpen(false);
          }}
        >
          <input
            aria-label="Link URL"
            type="text"
            required
            placeholder="https://example.com or Other note.md"
            value={url}
            aria-invalid={urlInvalid || undefined}
            aria-describedby={urlInvalid ? linkErrorId : undefined}
            onChange={(e) => {
              setUrl(e.target.value);
              setUrlInvalid(false);
            }}
          />
          <button className="primary">Apply link</button>
          <button
            type="button"
            onClick={() => {
              editor?.chain().focus().unsetLink().run();
              setLinkOpen(false);
            }}
          >
            Remove link
          </button>
          {urlInvalid && (
            <p id={linkErrorId} className="alert error" role="alert">
              {linkError}
            </p>
          )}
        </form>
      )}
      {sourceRequired && (
        <p className="source-notice">
          This note uses advanced Markdown. Source editing preserves its front
          matter, HTML, tables, task lists, reference links, or complex images.
        </p>
      )}
      <div className="document-scroll">
        {showSource ? (
          <textarea
            className="source-editor"
            aria-label="Markdown source"
            spellCheck={false}
            value={note.content}
            disabled={disabled}
            onChange={(e) => onChange(e.target.value)}
            onPaste={(event) => {
              const file = pastedFile(event.clipboardData);
              if (!file || disabled) return;
              event.preventDefault();
              const textarea = event.currentTarget;
              void file.arrayBuffer().then((buffer) => {
                const reference = onPasteImage(new Uint8Array(buffer));
                if (!reference) return;
                textarea.setRangeText(
                  `![](${reference})`,
                  textarea.selectionStart,
                  textarea.selectionEnd,
                  "end",
                );
                onChange(textarea.value);
              });
            }}
          />
        ) : (
          <EditorContent editor={editor} />
        )}
      </div>
      <footer className="editor-footer">
        <span>
          {note.content.trim() ? note.content.trim().split(/\s+/).length : 0}{" "}
          words <span className="separator">·</span> Markdown
        </span>
        <span>
          {note.base === note.content
            ? "No uncommitted changes"
            : "Uncommitted changes"}
        </span>
      </footer>
    </section>
  );
}
