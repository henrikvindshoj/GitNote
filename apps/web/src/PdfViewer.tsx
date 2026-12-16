import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import { fileName, type TreeEntry } from "./model";
import { hasPdfSignature, pdfWithinLimit } from "./pdf";

const tooLarge = "This PDF is too large to show here (over 25 MB).";
const offline =
  "You're offline. PDFs are fetched from GitHub when opened; reconnect to view this one.";
const invalid = "This file is not a valid PDF.";
const passwordProtected = "This PDF is password-protected and can't be shown.";
const unreadable = "This PDF could not be displayed.";
const maxPixelRatio = 2;

let pdfjs: Promise<typeof import("pdfjs-dist")> | undefined;
// pdf.js and its same-origin worker load only when the first PDF opens.
function loadPdfjs() {
  pdfjs ??= import("pdfjs-dist").then(
    (lib) => {
      lib.GlobalWorkerOptions.workerPort = new Worker(
        new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url),
        { type: "module" },
      );
      return lib;
    },
    (cause) => {
      pdfjs = undefined;
      throw cause;
    },
  );
  return pdfjs;
}

// The bytes stay in this component's memory; nothing here writes to storage or caches.
export default function PdfViewer({
  entry,
  online,
  download,
}: {
  entry: TreeEntry;
  online: boolean;
  download: (sha: string) => Promise<Uint8Array>;
}) {
  const [document, setDocument] = useState<PDFDocumentProxy | null>(null);
  const [error, setError] = useState("");
  const [rendered, setRendered] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [width, setWidth] = useState(0);
  const scroller = useRef<HTMLDivElement>(null);
  const name = fileName(entry.path);

  useEffect(() => {
    if (online && error === offline) setAttempt((n) => n + 1);
  }, [online, error]);

  useEffect(() => {
    setDocument(null);
    setError("");
    setRendered(false);
    if (!pdfWithinLimit(entry)) return setError(tooLarge);
    if (!online) return setError(offline);
    let cancelled = false;
    let task: ReturnType<(typeof import("pdfjs-dist"))["getDocument"]>;
    let locked = false;
    void (async () => {
      let bytes: Uint8Array;
      try {
        bytes = await download(entry.sha);
      } catch (cause) {
        if (!cancelled)
          setError(
            cause instanceof Error
              ? cause.message
              : "Could not complete the GitHub request.",
          );
        return;
      }
      if (cancelled) return;
      if (!hasPdfSignature(bytes)) return setError(invalid);
      try {
        const lib = await loadPdfjs();
        if (cancelled) return;
        // pdf.js 6 has no eval code path left, so it no longer takes `isEvalSupported`.
        task = lib.getDocument({
          data: bytes,
          enableXfa: false,
          useWasm: false,
        });
        // Never ask for a password; give up on encrypted files instead.
        task.onPassword = () => {
          locked = true;
          void task.destroy();
        };
        const loaded = await task.promise;
        if (!cancelled) setDocument(loaded);
      } catch (cause) {
        if (cancelled) return;
        setError(
          locked || (cause as Error)?.name === "PasswordException"
            ? passwordProtected
            : unreadable,
        );
      }
    })();
    return () => {
      cancelled = true;
      // Destroying the loading task also destroys its document.
      void task?.destroy();
    };
    // `online` and `download` are read when the file opens, not watched.
  }, [entry.path, entry.sha, entry.size, attempt]);

  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const observer = new ResizeObserver(() =>
      setWidth(Math.floor(element.clientWidth)),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const pageWidth = Math.max(0, width - 32);
  return (
    <section className="pdf-pane" aria-label={`PDF viewer: ${name}`}>
      <div className="editor-heading">
        <span className="muted">{entry.path}</span>
      </div>
      <div className="pdf-scroll" ref={scroller}>
        {error ? (
          <p className="alert error pdf-message" role="alert">
            {error}
          </p>
        ) : (
          !rendered && (
            <p className="pdf-message muted" role="status">
              Loading PDF…
            </p>
          )
        )}
        {document &&
          !error &&
          pageWidth > 0 &&
          Array.from({ length: document.numPages }, (_, i) => (
            <PdfPage
              key={i}
              document={document}
              number={i + 1}
              width={pageWidth}
              onRendered={() => setRendered(true)}
              onError={() => setError(unreadable)}
            />
          ))}
      </div>
    </section>
  );
}

// A page draws to its canvas only once it scrolls near view; only the canvas layer is ever rendered.
function PdfPage({
  document,
  number,
  width,
  onRendered,
  onError,
}: {
  document: PDFDocumentProxy;
  number: number;
  width: number;
  onRendered: () => void;
  onError: () => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [page, setPage] = useState<PDFPageProxy | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    let cancelled = false;
    document.getPage(number).then(
      (loaded) => !cancelled && setPage(loaded),
      () => !cancelled && onError(),
    );
    return () => {
      cancelled = true;
    };
  }, [document, number]);

  useEffect(() => {
    const element = canvas.current;
    if (!element || visible) return;
    const observer = new IntersectionObserver(
      (entries) => entries.some((e) => e.isIntersecting) && setVisible(true),
      { rootMargin: "800px 0px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [visible]);

  const base = page?.getViewport({ scale: 1 });
  const scale = base ? width / base.width : 1;
  const height = base ? Math.floor(base.height * scale) : width * 1.414;

  useEffect(() => {
    const element = canvas.current;
    if (!page || !visible || !element) return;
    const ratio = Math.min(window.devicePixelRatio || 1, maxPixelRatio);
    const viewport = page.getViewport({ scale: scale * ratio });
    element.width = Math.floor(viewport.width);
    element.height = Math.floor(viewport.height);
    const task = page.render({ canvas: element, viewport });
    task.promise.then(onRendered, (cause: Error) => {
      if (cause?.name !== "RenderingCancelledException") onError();
    });
    return () => task.cancel();
  }, [page, visible, scale]);

  return (
    <canvas
      ref={canvas}
      className="pdf-page"
      role="img"
      aria-label={`Page ${number} of ${document.numPages}`}
      style={{ width, height }}
    />
  );
}
