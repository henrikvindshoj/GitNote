import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  BookOpen,
  Plus,
  Folder,
  FileText,
  FileType,
  Search,
  GitBranch,
  RefreshCw,
  Settings,
  ArrowLeft,
  Check,
  CloudOff,
  X,
  Download,
  Trash2,
  ArrowUpRight,
  NotebookPen,
  PanelLeftClose,
  PanelLeftOpen,
  ChevronRight,
  ChevronDown,
} from "lucide-react";
import {
  addPath,
  AmbiguousRepositoryAddressError,
  applySyncResult,
  applyUpdate,
  changes,
  deleteNote,
  discardNote,
  fileName,
  fileTree,
  isEmptyDirectory,
  moveNote,
  notePreview,
  parentPath,
  pendingDeletions,
  removeDirectory,
  repositoryAddress,
  restoreNote,
  safePath,
  updateConflicts,
  updatedNoteCount,
  type RemoteSnapshot,
  type Repository,
  type RepositoryFullName,
  type UpdateChoice,
  type UpdateConflict,
  type Workspace,
} from "./model";
import {
  GitHubClient,
  GitHubRequestError,
  RemoteBranchChangedError,
  validEmail,
} from "./github";
import {
  addImage,
  describeImage,
  pendingImages,
  repositoryImageEntry,
  storeRepositoryImage,
} from "./images";
import { describePdf, viewablePdfs } from "./pdf";
import PdfViewer from "./PdfViewer";
import { loadWorkspaces, removeWorkspace, saveWorkspace } from "./storage";
import { readRepositoryToken, saveRepositoryToken } from "./tokens";
import {
  autoSyncIntervals,
  readAutoSync,
  saveAutoSync,
  type AutoSyncSetting,
} from "./autoSync";
import AppearanceSelect from "./AppearanceSelect";
import NoteEditor, { downloadText } from "./NoteEditor";

type Modal =
  | "add"
  | "repository"
  | "note"
  | "folder"
  | "sync"
  | "remove"
  | "delete"
  | "discard"
  | "move"
  | "update"
  | null;
const sidebarVisibilityKey = "git-note-sidebar-visibility";
const authorNameKey = "git-note-author-name";
const authorEmailKey = "git-note-author-email";
function readSetting(key: string) {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}
function saveSetting(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Keep the value for this page.
  }
}
const exportUnsavedEdits =
  "Download or export any unsaved edits before closing or reloading this tab.";
const pendingCount = (workspace: Workspace) =>
  changes(workspace).length +
  pendingImages(workspace).length +
  pendingDeletions(workspace).length;
type AutoSyncTarget = {
  copy: Workspace;
  token: string;
  push: boolean;
  author: string;
  email: string;
};
function syncedNotice(sent: Workspace, head: string) {
  const notes = changes(sent).length + pendingDeletions(sent).length;
  const images = pendingImages(sent).length;
  return `Synced ${notes} ${notes === 1 ? "note" : "notes"}${images ? ` and ${images} ${images === 1 ? "image" : "images"}` : ""} to GitHub. Commit ${head.slice(0, 8)}.`;
}
function updatedNotice(before: Workspace, after: Workspace) {
  const notes = updatedNoteCount(before, after);
  const kept = pendingCount(after);
  return `Updated ${notes} ${notes === 1 ? "note" : "notes"} from GitHub and kept ${kept} local ${kept === 1 ? "change" : "changes"}. Commit ${after.head.slice(0, 8)}.`;
}
// The update conflict view uses the Changes pane's before/after layout, with GitHub's version first.
function conflictVersions(conflict: UpdateConflict) {
  switch (conflict.kind) {
    case "edited":
      return [conflict.remote, conflict.local];
    case "deletedOnGitHub":
      return ["(Deleted)", conflict.local];
    case "deletedLocally":
      return [conflict.remote, "(Deleted)"];
    case "image":
      return ["File on GitHub", describeImage(conflict.image)];
  }
}

function BranchName({ name }: { name: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        className="header-name"
        aria-label={`Branch: ${name}`}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <GitBranch size={14} />
        <span>{name}</span>
      </button>
      {open && (
        <Dialog
          title="Branch"
          close={(dialog) => {
            dialog?.close();
            setOpen(false);
          }}
          busy={false}
        >
          <p className="header-name-value">{name}</p>
        </Dialog>
      )}
    </>
  );
}

function Dialog({
  title,
  children,
  close,
  busy,
  status,
}: {
  title: string;
  children: ReactNode;
  close: (dialog: HTMLDialogElement | null) => void;
  busy: boolean;
  status?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  function dismiss() {
    close(ref.current);
  }
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) dismiss();
      }}
    >
      <div className="dialog-header">
        <div className="dialog-heading">
          <h2 id={titleId}>{title}</h2>
          <button
            aria-label="Close dialog"
            className="icon-button"
            disabled={busy}
            onClick={dismiss}
          >
            <X size={20} />
          </button>
        </div>
        {status !== undefined && (
          <div role="status" className={status ? "busy" : undefined}>
            {status && (
              <>
                <RefreshCw aria-hidden="true" className="spin" size={15} />
                {status}
              </>
            )}
          </div>
        )}
      </div>
      <div className="dialog-body">{children}</div>
    </dialog>
  );
}

export default function App() {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  // Editor callbacks read this so back-to-back updates (an image, then its reference) build on each other.
  const latestWorkspaces = useRef(workspaces);
  latestWorkspaces.current = workspaces;
  const [selected, setSelected] = useState("");
  const [notePath, setNotePath] = useState("");
  // Reload the editor's Markdown and image views after applying a remote snapshot.
  const [editorVersion, setEditorVersion] = useState(0);
  // The folders open in the file tree, and the folder that New note, New folder and Delete folder act on.
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [targetFolder, setTargetFolder] = useState("");
  const [query, setQuery] = useState("");
  const [pane, setPane] = useState<"notes" | "changes">("notes");
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      return localStorage.getItem(sidebarVisibilityKey) === "hidden";
    } catch {
      return false;
    }
  });
  const sidebarId = useId();
  const [modal, setModal] = useState<Modal>(null);
  const [discardPath, setDiscardPath] = useState("");
  // A fetched update waiting for conflict choices; nothing is applied until every conflict has one.
  const [update, setUpdate] = useState<{
    source: Workspace;
    remote: RemoteSnapshot;
    conflicts: UpdateConflict[];
  }>();
  const [updateChoices, setUpdateChoices] = useState(
    () => new Map<string, UpdateChoice>(),
  );
  const [repositoryTokens, setRepositoryTokens] = useState(
    () => new Map<string, string>(),
  );
  const repositoryTokenInput = useRef<HTMLInputElement>(null);
  const [repositoryTokenError, setRepositoryTokenError] = useState(false);
  const repositoryAddressInput = useRef<HTMLInputElement>(null);
  const dialogError = useRef<HTMLDivElement>(null);
  const movePathInput = useRef<HTMLInputElement>(null);
  const [address, setAddress] = useState("");
  const [addRepositories, setAddRepositories] = useState(
    () => new Map<string, { name: string; ids: number[] }>(),
  );
  const [addToken, setAddToken] = useState<{
    value: string;
    address: RepositoryFullName;
    repositoryId?: number;
  }>();
  const [newPath, setNewPath] = useState("");
  const [message, setMessage] = useState("Update notes");
  const [author, setAuthor] = useState(() => readSetting(authorNameKey));
  const [email, setEmail] = useState(() => readSetting(authorEmailKey));
  const [autoSync, setAutoSync] = useState(() => readAutoSync());
  const [autoSyncing, setAutoSyncing] = useState(false);
  const autoSyncInFlight = useRef(false);
  // The copy a failed auto sync sent; ticks skip until the copy changes.
  const autoSyncFailedCopy = useRef<Workspace>(undefined);
  const autoSyncError = useRef<string | Error>("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState<string | Error>("");
  const [notice, setNotice] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);
  const [saveStatus, setSaveStatus] = useState("Saved on this device");
  const writes = useRef(Promise.resolve());
  const revision = useRef(0);
  const unsaved = useRef(false);
  const failedSaves = useRef(new Set<string>());
  const [hasLock, setHasLock] = useState(false);
  useLayoutEffect(() => {
    const body = dialogError.current?.closest(".dialog-body");
    if (error && body) body.scrollTop = 0;
  }, [modal, error]);
  // autoFocus runs before the dialog opens, so focus the path once it is shown.
  useEffect(() => {
    if (modal === "move") movePathInput.current?.focus();
  }, [modal]);
  useEffect(() => {
    let active = true;
    let release: (() => void) | undefined;
    const initialize = async () => {
      try {
        const data = await loadWorkspaces();
        if (active) {
          setWorkspaces(data);
          setRepositoryTokens(
            new Map(
              data.flatMap((w) => {
                const saved = readRepositoryToken(w.id);
                return saved ? [[w.id, saved] as const] : [];
              }),
            ),
          );
          setSelected(data[0]?.id ?? "");
          setLoaded(true);
        }
      } catch {
        if (active)
          setError(
            "Browser storage is unavailable. Enable IndexedDB to use git-note.",
          );
      }
    };
    if (navigator.locks) {
      void navigator.locks.request(
        "git-note-workspace-writer",
        { ifAvailable: true },
        async (lock) => {
          if (!active) return;
          if (!lock) {
            setError(
              "git-note is open in another tab. Close that tab, then reload here to protect your local edits.",
            );
            return;
          }
          setHasLock(true);
          await initialize();
          if (active)
            await new Promise<void>((resolve) => {
              release = resolve;
            });
        },
      );
    } else {
      setHasLock(true);
      void initialize();
    }
    const connection = () => setOnline(navigator.onLine);
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (unsaved.current) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("online", connection);
    window.addEventListener("offline", connection);
    window.addEventListener("beforeunload", beforeUnload);
    return () => {
      active = false;
      release?.();
      window.removeEventListener("online", connection);
      window.removeEventListener("offline", connection);
      window.removeEventListener("beforeunload", beforeUnload);
    };
  }, []);
  const workspace = workspaces.find((w) => w.id === selected);
  const reusedAddress = (copy: Workspace) =>
    copy.githubAddressReused ||
    workspaces.some(
      (w) =>
        w.id !== copy.id &&
        w.fullName.toLowerCase() === copy.fullName.toLowerCase(),
    );
  const workspaceLabel =
    workspace && reusedAddress(workspace)
      ? `${workspace.fullName} (ID ${workspace.id})`
      : workspace?.fullName;
  const note = workspace?.notes.find((n) => n.path === notePath);
  // One open path: it is either a note or a PDF from the stored tree.
  const pdf = note
    ? undefined
    : workspace && viewablePdfs(workspace).find((e) => e.path === notePath);
  const discardTarget = workspace?.notes.find(
    (n) => n.path === discardPath && n.base !== null,
  );
  // The discard target can disappear while its dialog is open, for example when the note is moved or deleted.
  const discardGone = modal === "discard" && !discardTarget;
  useEffect(() => {
    if (discardGone) setModal(null);
  }, [discardGone]);
  const dirty = workspace ? changes(workspace) : [];
  const pending = workspace ? pendingImages(workspace) : [];
  const deleted = workspace ? pendingDeletions(workspace) : [];
  const pendingTotal = dirty.length + pending.length + deleted.length;
  const repositoryToken =
    (workspace && repositoryTokens.get(workspace.id)) ?? "";
  const errorMessage = error instanceof Error ? error.message : error;
  const disabled = !!busy || !loaded || !hasLock;
  const updateDisabled = disabled || autoSyncing || !online;
  // Rebuilt on every render so a timer tick checks the current state.
  const autoSyncTarget = useRef<() => AutoSyncTarget | undefined>(undefined);
  autoSyncTarget.current = () => {
    const copy = latestWorkspaces.current.find((w) => w.id === selected);
    const token = repositoryTokens.get(selected) ?? "";
    if (
      autoSync.enabled &&
      copy &&
      online &&
      hasLock &&
      !busy &&
      !modal &&
      !document.querySelector("dialog[open]") &&
      copy !== autoSyncFailedCopy.current
    ) {
      const push = pendingCount(copy) > 0;
      if (!push || (token && author.trim() && validEmail(email)))
        return { copy, token, push, author, email };
    }
  };
  const autoSyncTick = useRef<() => Promise<void>>(undefined);
  autoSyncTick.current = async () => {
    if (autoSyncInFlight.current || !autoSyncTarget.current?.()) return;
    autoSyncInFlight.current = true;
    try {
      await writes.current;
      const target = unsaved.current ? undefined : autoSyncTarget.current?.();
      if (!target) return;
      const sent = target.copy;
      setAutoSyncing(true);
      try {
        const client = new GitHubClient(target.token);
        const verifyRepository = async (repository: Repository) => {
          await persistVerifiedRepository(repository);
        };
        let message: string | undefined;
        if (target.push) {
          const synced = await client.sync(
            sent,
            "Update notes",
            target.author,
            target.email,
            verifyRepository,
          );
          // Keep edits made while the upload was in flight.
          const current = latestWorkspaces.current.find(
            (w) => w.id === sent.id,
          );
          if (!current) return;
          updateWorkspace(applySyncResult(sent, synced, current));
          message = syncedNotice(sent, synced.head);
        } else {
          const remote = await client.fetchUpdate(sent, verifyRepository);
          if (remote) {
            const current = autoSyncTarget.current?.();
            // The download was started on a clean copy. Defer applying it if
            // the user started editing or changed repositories in the meantime.
            if (
              unsaved.current ||
              !current ||
              current.push ||
              current.copy.id !== sent.id ||
              current.copy.head !== sent.head ||
              current.token !== target.token
            )
              return;
            const next = applyUpdate(current.copy, remote, new Map());
            updateWorkspace(next);
            setEditorVersion((version) => version + 1);
            message = updatedNotice(current.copy, next);
          }
        }
        const failure = autoSyncError.current;
        autoSyncError.current = "";
        if (failure) setError((shown) => (shown === failure ? "" : shown));
        if (message) {
          await writes.current;
          if (!failedSaves.current.has(sent.id)) setNotice(message);
        }
      } catch (cause) {
        autoSyncFailedCopy.current = sent;
        autoSyncError.current =
          cause instanceof Error
            ? cause
            : "Something went wrong. Please try again.";
        setError(autoSyncError.current);
      } finally {
        setAutoSyncing(false);
      }
    } finally {
      autoSyncInFlight.current = false;
    }
  };
  useEffect(() => {
    if (!autoSync.enabled) return;
    const timer = setInterval(
      () => void autoSyncTick.current?.(),
      autoSync.minutes * 60_000,
    );
    return () => clearInterval(timer);
  }, [autoSync.enabled, autoSync.minutes]);
  useEffect(() => {
    autoSyncFailedCopy.current = undefined;
  }, [selected, repositoryToken, autoSync.enabled, autoSync.minutes]);
  function changeAutoSync(next: AutoSyncSetting) {
    setAutoSync(next);
    saveAutoSync(next);
  }
  let fullName: RepositoryFullName | undefined;
  let addressError: unknown;
  try {
    fullName = repositoryAddress(
      address,
      ...Array.from(addRepositories.values(), ({ name }) => name),
    );
  } catch (cause) {
    addressError = cause;
  }
  const normalizedAddress = fullName?.toLowerCase() ?? "";
  const knownIds = addRepositories.get(normalizedAddress)?.ids ?? [];
  const ambiguityMessage =
    addressError instanceof AmbiguousRepositoryAddressError
      ? addressError.message
      : knownIds.length > 1
        ? "This address has identified different repositories. Enter the intended repository’s current owner/repository address."
        : "";
  const matchesTokenAddress =
    addToken?.address.toLowerCase() === normalizedAddress;
  const expectedRepositoryId = knownIds.length === 1 ? knownIds[0] : undefined;
  const matchesTokenRepository =
    addToken?.repositoryId !== undefined &&
    addToken.repositoryId === expectedRepositoryId;
  const tokenDestinationChanged =
    addToken &&
    !matchesTokenRepository &&
    (!matchesTokenAddress || addToken.repositoryId !== undefined);
  const repositoryTokenField = (
    <label>
      Repository personal access token
      <input
        ref={repositoryTokenInput}
        type="password"
        autoComplete="off"
        autoFocus={modal === "repository"}
        required={modal === "repository"}
        disabled={
          !!busy ||
          (modal === "add" &&
            (!normalizedAddress || !!ambiguityMessage) &&
            !addToken)
        }
        readOnly={
          modal === "add" && (!!ambiguityMessage || tokenDestinationChanged)
        }
        aria-describedby={
          modal === "add"
            ? "add-token-hint add-token-status"
            : repositoryTokenError
              ? "repository-token-error"
              : undefined
        }
        aria-invalid={
          (modal === "repository" && repositoryTokenError) || undefined
        }
        onChange={() => setRepositoryTokenError(false)}
        {...(modal === "add" && {
          value: addToken?.value ?? "",
          onChange: (event: ChangeEvent<HTMLInputElement>) => {
            const value = event.target.value;
            if (value && fullName && !addRepositories.has(normalizedAddress))
              rememberAddRepository(fullName);
            setAddToken(
              value && fullName
                ? {
                    value,
                    address: fullName,
                    repositoryId: expectedRepositoryId,
                  }
                : undefined,
            );
          },
        })}
      />
    </label>
  );
  function setRepositoryToken(id: string, value: string) {
    setRepositoryTokens((current) => {
      const next = new Map(current);
      if (value) next.set(id, value);
      else next.delete(id);
      return next;
    });
    if (saveRepositoryToken(id, value)) return;
    setError(
      value
        ? "The repository token could not be saved in this browser. It works until this page closes or reloads."
        : "The repository token could not be removed from this browser.",
    );
  }
  function selectWorkspace(id: string) {
    setSelected(id);
    setNotePath("");
    setExpanded(new Set());
    setTargetFolder("");
    setQuery("");
    setPane("notes");
  }
  async function persistVerifiedRepository(repository: Repository) {
    const id = String(repository.id);
    const existing = latestWorkspaces.current.find((w) => w.id === id);
    const matchingCopies = latestWorkspaces.current.filter(
      (w) =>
        w.id !== id &&
        w.fullName.toLowerCase() === repository.full_name.toLowerCase(),
    );
    const githubAddressReused =
      matchingCopies.length > 0 || existing?.githubAddressReused === true;
    const updates = matchingCopies
      .filter((w) => !w.githubAddressReused || failedSaves.current.has(w.id))
      .map((w) => ({ ...w, githubAddressReused: true }));
    if (
      existing &&
      (existing.fullName !== repository.full_name ||
        (existing.githubAddressReused === true) !== githubAddressReused ||
        failedSaves.current.has(id))
    )
      updates.unshift({
        ...existing,
        fullName: repository.full_name,
        githubAddressReused,
      });
    const [next, ...relatedCopies] = updates;
    if (next) {
      updateWorkspace(next, relatedCopies);
      await writes.current;
      if (failedSaves.current.has(next.id))
        throw new Error(
          `Could not save the verified repository address. ${exportUnsavedEdits}`,
        );
    }
    return githubAddressReused;
  }
  function updateWorkspace(next: Workspace, markedCopies: Workspace[] = []) {
    const replace = (current: Workspace[]) =>
      [
        ...current
          .filter((w) => w.id !== next.id)
          .map((w) => markedCopies.find((copy) => copy.id === w.id) ?? w),
        next,
      ].sort((a, b) => a.fullName.localeCompare(b.fullName));
    latestWorkspaces.current = replace(latestWorkspaces.current);
    setWorkspaces(replace);
    const version = ++revision.current;
    unsaved.current = true;
    setSaveStatus("Saving…");
    writes.current = writes.current.then(async () => {
      try {
        await saveWorkspace(next, markedCopies);
        failedSaves.current.delete(next.id);
        for (const copy of markedCopies) failedSaves.current.delete(copy.id);
        if (version === revision.current) {
          unsaved.current = failedSaves.current.size > 0;
          setSaveStatus(
            unsaved.current
              ? "Not saved — export your notes"
              : "Saved on this device",
          );
        }
      } catch {
        failedSaves.current.add(next.id);
        for (const copy of markedCopies) failedSaves.current.add(copy.id);
        setSaveStatus("Not saved — export your notes");
        setError(`Could not save to browser storage. ${exportUnsavedEdits}`);
      }
    });
  }
  // A failed fetch keeps the placeholder and stores nothing, so the next opening of the note tries again.
  async function loadRepositoryImage(id: string, path: string) {
    const copy = latestWorkspaces.current.find((w) => w.id === id);
    const entry = copy && repositoryImageEntry(copy, path);
    if (!entry) return false;
    try {
      const bytes = await new GitHubClient(
        repositoryTokens.get(id) ?? "",
      ).downloadBlob(id, entry.sha);
      const current = latestWorkspaces.current.find((w) => w.id === id);
      const currentEntry = current?.entries.find((item) => item.path === path);
      if (
        !current ||
        currentEntry?.sha !== entry.sha ||
        currentEntry.mode !== entry.mode
      )
        return false;
      const next = storeRepositoryImage(current, path, bytes);
      if (next !== current) updateWorkspace(next);
      return true;
    } catch {
      return false;
    }
  }
  async function run(label: string, action: () => Promise<void>) {
    setBusy(label);
    setError("");
    setNotice("");
    try {
      await action();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause
          : "Something went wrong. Please try again.",
      );
    } finally {
      setBusy("");
    }
  }
  function startUpdate() {
    if (!workspace || updateDisabled) return;
    const id = workspace.id;
    openModal("update");
    setUpdate(undefined);
    setUpdateChoices(new Map());
    void run("Checking GitHub for updates…", async () => {
      await writes.current;
      if (unsaved.current)
        throw new Error(
          "Save or export your local edits before updating from GitHub.",
        );
      const remote = await new GitHubClient(
        repositoryTokens.get(id) ?? "",
      ).fetchUpdate(
        latestWorkspaces.current.find((w) => w.id === id)!,
        async (repository) => {
          await persistVerifiedRepository(repository);
        },
      );
      if (!remote) {
        setModal(null);
        setNotice("Already up to date with GitHub. Nothing changed.");
        return;
      }
      const source = latestWorkspaces.current.find((w) => w.id === id)!;
      const conflicts = updateConflicts(source, remote);
      if (conflicts.length) setUpdate({ source, remote, conflicts });
      else await saveUpdate(source, remote, new Map());
    });
  }
  // Applies to the newest copy; if it changed since the plan, a new unresolved conflict keeps the dialog open.
  async function saveUpdate(
    source: Workspace,
    remote: RemoteSnapshot,
    choices: ReadonlyMap<string, UpdateChoice>,
  ) {
    const current = latestWorkspaces.current.find((w) => w.id === source.id)!;
    if (current !== source) {
      const conflicts = updateConflicts(current, remote);
      if (conflicts.some((c) => !choices.has(c.path))) {
        setUpdate({ source: current, remote, conflicts });
        return;
      }
    }
    const next = applyUpdate(current, remote, choices);
    updateWorkspace(next);
    setEditorVersion((version) => version + 1);
    await writes.current;
    if (unsaved.current) return;
    setModal(null);
    setUpdate(undefined);
    setNotice(updatedNotice(current, next));
  }
  function clearAddDraft() {
    setAddress("");
    setAddRepositories(new Map());
    setAddToken(undefined);
  }
  function rememberAddRepository(address: string, repository?: Repository) {
    setAddRepositories((current) => {
      const next = new Map(current);
      for (const name of [address, repository?.full_name]) {
        if (!name) continue;
        const key = name.toLowerCase();
        const ids = next.get(key)?.ids ?? [];
        next.set(key, {
          name,
          ids:
            repository && !ids.includes(repository.id)
              ? [...ids, repository.id]
              : ids,
        });
      }
      return next;
    });
  }
  function openModal(next: Modal) {
    setError("");
    setNewPath("");
    setRepositoryTokenError(false);
    if (modal === "add") clearAddDraft();
    setModal(next);
  }
  function closeModal(dialog: HTMLDialogElement | null) {
    dialog?.close();
    if (modal === "add") clearAddDraft();
    setModal(null);
    setUpdate(undefined);
    setError("");
  }
  async function addRepository() {
    if (disabled || !online || ambiguityMessage || tokenDestinationChanged)
      return;
    const override = addToken?.value.trim() ?? "";
    await run("Downloading repository…", async () => {
      if (!fullName) throw addressError;
      let githubAddressReused = false;
      const downloaded = await new GitHubClient(override).download(
        fullName,
        expectedRepositoryId,
        async (repository) => {
          rememberAddRepository(fullName, repository);
          if (addToken && addToken.repositoryId === undefined)
            setAddToken({ ...addToken, repositoryId: repository.id });
          githubAddressReused = await persistVerifiedRepository(repository);
          if (workspaces.some((w) => w.id === String(repository.id)))
            throw new Error("This repository is already on this device.");
        },
      );
      const next = { ...downloaded, githubAddressReused };
      await writes.current;
      await saveWorkspace(next);
      if (override) setRepositoryToken(next.id, override);
      setWorkspaces((current) => [...current, next]);
      selectWorkspace(next.id);
      setModal(null);
      clearAddDraft();
    });
  }
  function expandTo(path: string) {
    const parts = path.split("/");
    setExpanded(
      (current) =>
        new Set([
          ...current,
          ...parts.map((_, i) => parts.slice(0, i + 1).join("/")),
        ]),
    );
  }
  // Shows a note opened from outside the tree: its folders open, the search cleared and its folder the target.
  function revealNote(path: string) {
    const folder = parentPath(path);
    if (folder) expandTo(folder);
    setTargetFolder(folder);
    setQuery("");
  }
  function createPath(event: FormEvent) {
    event.preventDefault();
    if (!workspace) return;
    try {
      const next = addPath(
        workspace,
        [targetFolder, newPath].filter(Boolean).join("/"),
        modal === "folder",
      );
      updateWorkspace(next);
      if (modal === "note") {
        const created = next.notes.find(
          (n) => !workspace.notes.some((old) => old.path === n.path),
        )!;
        revealNote(created.path);
        setNotePath(created.path);
      } else
        expandTo(safePath([targetFolder, newPath].filter(Boolean).join("/")));
      setModal(null);
    } catch (cause) {
      setError((cause as Error).message);
    }
  }
  function moveOpenNote(event: FormEvent) {
    event.preventDefault();
    if (!workspace || !note) return;
    try {
      const next = moveNote(
        latestWorkspaces.current.find((w) => w.id === workspace.id)!,
        note.path,
        newPath,
      );
      updateWorkspace(next);
      const destination = safePath(newPath, true);
      if (parentPath(destination) !== parentPath(note.path))
        revealNote(destination);
      setNotePath(destination);
      setModal(null);
    } catch (cause) {
      setError((cause as Error).message);
    }
  }
  const treeRows = workspace
    ? fileTree(workspace, expanded, query, viewablePdfs(workspace))
    : [];
  const sidebarToggle = (
    <button
      type="button"
      className="icon-button sidebar-toggle"
      aria-controls={sidebarId}
      aria-expanded={!sidebarCollapsed}
      aria-label={sidebarCollapsed ? "Show sidebar" : "Hide sidebar"}
      title={sidebarCollapsed ? "Show sidebar" : "Hide sidebar"}
      onClick={() => {
        const collapsed = !sidebarCollapsed;
        setSidebarCollapsed(collapsed);
        try {
          localStorage.setItem(
            sidebarVisibilityKey,
            collapsed ? "hidden" : "shown",
          );
        } catch {
          // Keep the selected visibility for this page.
        }
      }}
    >
      {sidebarCollapsed ? (
        <PanelLeftOpen size={20} aria-hidden="true" />
      ) : (
        <PanelLeftClose size={20} aria-hidden="true" />
      )}
    </button>
  );
  return (
    <div className={`app-shell${sidebarCollapsed ? " sidebar-collapsed" : ""}`}>
      <aside id={sidebarId} className="sidebar">
        <a className="brand" href="/" aria-label="git-note home">
          <span className="brand-icon">
            <BookOpen size={23} />
          </span>
          git-note<span className="web-tag">WEB</span>
        </a>
        <div className="sidebar-label">
          WORKING COPIES
          <button
            className="icon-button"
            aria-label="Add repository"
            disabled={disabled}
            onClick={() => openModal("add")}
          >
            <Plus size={17} />
          </button>
        </div>
        <nav className="workspace-list" aria-label="Repositories">
          {workspaces.map((w) => (
            <button
              key={w.id}
              className={`workspace ${w.id === selected ? "active" : ""}`}
              disabled={!!busy}
              onClick={() => selectWorkspace(w.id)}
            >
              <BookOpen size={19} />
              <span>
                <strong>{w.fullName.split("/")[1]}</strong>
                <small>{w.fullName.split("/")[0]}</small>
                {reusedAddress(w) && (
                  <small className="workspace-id">ID {w.id}</small>
                )}
              </span>
              {pendingCount(w) > 0 && (
                <span className="badge">{pendingCount(w)}</span>
              )}
            </button>
          ))}
        </nav>
        {!workspaces.length && (
          <p className="sidebar-hint">
            Your repositories will feel
            <br />
            right at home here.
          </p>
        )}
        <button
          className="add-repository"
          disabled={disabled}
          onClick={() => openModal("add")}
        >
          <Plus size={17} /> Add repository
        </button>
        <div className="sidebar-bottom">
          <div className="local-first">
            {online ? <Check size={15} /> : <CloudOff size={15} />}{" "}
            {online ? "Local first. Yours, always." : "Offline · keep writing"}
          </div>
          <AppearanceSelect />
        </div>
      </aside>
      <main>
        {workspace ? (
          <header className="repository-bar">
            {sidebarToggle}
            <h1 className="repository-name">
              {workspace.fullName.split("/")[1]}
            </h1>
            <button
              className="icon-button"
              title="Repository settings"
              aria-label="Repository settings"
              aria-haspopup="dialog"
              disabled={disabled}
              onClick={() => openModal("repository")}
            >
              <Settings size={17} aria-hidden="true" />
            </button>
            <div className="tabs">
              <button
                className={pane === "notes" ? "selected" : ""}
                aria-pressed={pane === "notes"}
                onClick={() => setPane("notes")}
              >
                <FileText size={16} />
                Notes <span>{workspace.notes.length}</span>
              </button>
              <button
                className={pane === "changes" ? "selected" : ""}
                aria-pressed={pane === "changes"}
                onClick={() => setPane("changes")}
              >
                <GitBranch size={16} />
                Changes <span>{pendingTotal}</span>
              </button>
            </div>
            <div className="branch">
              <BranchName name={workspace.branch} />
            </div>
            <button
              className="primary sync-button"
              aria-label="Sync changes"
              title="Sync changes"
              disabled={disabled}
              onClick={() => openModal("sync")}
            >
              <RefreshCw size={16} />
              <span className="sync-label">Sync changes</span>
              {pendingTotal > 0 && (
                <span className="button-count">{pendingTotal}</span>
              )}
            </button>
            <button
              className="icon-button"
              title="Export local notes as JSON"
              aria-label="Export local notes"
              onClick={() =>
                downloadText(
                  `${workspace.fullName.replace("/", "-")}-notes.json`,
                  JSON.stringify(
                    {
                      repository: workspace.fullName,
                      branch: workspace.branch,
                      notes: workspace.notes.map(({ path, content }) => ({
                        path,
                        content,
                      })),
                      directories: workspace.directories,
                    },
                    null,
                    2,
                  ),
                  "application/json",
                )
              }
            >
              <Download size={17} />
            </button>
            <button
              className="icon-button danger"
              title="Remove local copy"
              aria-label="Remove local copy"
              disabled={disabled}
              onClick={() => openModal("remove")}
            >
              <Trash2 size={16} />
            </button>
          </header>
        ) : (
          <header className="main-header">
            {sidebarToggle}
            <h1>A little space for big ideas.</h1>
          </header>
        )}
        {!modal && errorMessage && (
          <div className="alert error" role="alert">
            {errorMessage}
            {error instanceof RemoteBranchChangedError && workspace && (
              <button
                className="text-button"
                disabled={updateDisabled}
                onClick={startUpdate}
              >
                Update from GitHub
              </button>
            )}
            <button aria-label="Dismiss error" onClick={() => setError("")}>
              <X size={16} />
            </button>
          </div>
        )}
        {notice && (
          <div className="alert success" role="status">
            {notice}
            <button
              aria-label="Dismiss notification"
              onClick={() => setNotice("")}
            >
              <X size={16} />
            </button>
          </div>
        )}
        {!workspace ? (
          <div className="welcome">
            <div className="welcome-icon">
              <NotebookPen size={40} strokeWidth={1.5} />
            </div>
            <span className="eyebrow">NOTES THAT BELONG TO YOU</span>
            <h2>
              Your words.
              <br />
              Your repositories.
            </h2>
            <p>
              Bring your Markdown notes from GitHub.
              <br />
              Write freely, organize your thoughts, and sync
              <br className="desktop-break" /> when you’re ready.
            </p>
            <button
              className="primary"
              disabled={disabled || !online}
              onClick={() => openModal("add")}
            >
              <Plus size={17} /> Add your first repository
            </button>
            <div className="welcome-features">
              <span>
                <FileText size={16} />
                Plain Markdown
              </span>
              <span>
                <CloudOff size={16} />
                Offline ready
              </span>
              <span>
                <GitBranch size={16} />
                Backed by GitHub
              </span>
            </div>
          </div>
        ) : (
          <>
            {pane === "notes" ? (
              <div className={`notes-layout ${note || pdf ? "has-note" : ""}`}>
                <section className="file-panel" aria-label="Files">
                  <div className="file-controls">
                    <label className="search">
                      <Search size={16} />
                      <input
                        aria-label="Search notes"
                        placeholder="Search notes…"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                      />
                    </label>
                    <div className="file-actions">
                      {targetFolder &&
                        isEmptyDirectory(workspace, targetFolder) && (
                          <button
                            aria-label="Delete folder"
                            title="Delete folder"
                            disabled={disabled}
                            onClick={() => {
                              try {
                                updateWorkspace(
                                  removeDirectory(
                                    latestWorkspaces.current.find(
                                      (w) => w.id === workspace.id,
                                    )!,
                                    targetFolder,
                                  ),
                                );
                              } catch (cause) {
                                setError((cause as Error).message);
                                return;
                              }
                              setTargetFolder(parentPath(targetFolder));
                            }}
                          >
                            <Trash2 size={16} />
                          </button>
                        )}
                      <button
                        aria-label="New folder"
                        title="New folder"
                        disabled={disabled}
                        onClick={() => openModal("folder")}
                      >
                        <Folder size={16} />
                      </button>
                      <button
                        aria-label="New note"
                        title="New note"
                        disabled={disabled}
                        onClick={() => openModal("note")}
                      >
                        <Plus size={18} />
                      </button>
                    </div>
                  </div>
                  <div className="file-list">
                    {treeRows.map((row) =>
                      row.kind === "folder" ? (
                        <button
                          className="file-row folder-row"
                          key={row.path}
                          style={{ "--depth": row.depth } as CSSProperties}
                          title={row.path}
                          aria-expanded={row.expanded}
                          aria-current={
                            row.path === targetFolder ? "true" : undefined
                          }
                          onClick={() => {
                            setTargetFolder(row.path);
                            if (!query)
                              setExpanded((current) => {
                                const next = new Set(current);
                                if (!next.delete(row.path)) next.add(row.path);
                                return next;
                              });
                          }}
                        >
                          {row.expanded ? (
                            <ChevronDown size={15} className="chevron" />
                          ) : (
                            <ChevronRight size={15} className="chevron" />
                          )}
                          <Folder size={17} />
                          <span>{fileName(row.path)}</span>
                        </button>
                      ) : row.kind === "pdf" ? (
                        <button
                          key={row.entry.path}
                          className={`file-row ${row.entry.path === notePath ? "active" : ""}`}
                          style={{ "--depth": row.depth } as CSSProperties}
                          disabled={!!busy}
                          onClick={() => setNotePath(row.entry.path)}
                        >
                          <FileType size={17} />
                          <span>
                            {fileName(row.entry.path)}
                            <small>{describePdf(row.entry)}</small>
                          </span>
                        </button>
                      ) : (
                        <button
                          key={row.note.path}
                          className={`file-row ${row.note.path === notePath ? "active" : ""}`}
                          style={{ "--depth": row.depth } as CSSProperties}
                          disabled={!!busy}
                          onClick={() => setNotePath(row.note.path)}
                        >
                          <FileText size={17} />
                          <span>
                            {fileName(row.note.path)}
                            <small>{notePreview(row.note, query)}</small>
                          </span>
                          {row.note.content !== row.note.base && (
                            <span
                              className="dirty-dot"
                              aria-label="Uncommitted changes"
                            />
                          )}
                        </button>
                      ),
                    )}
                    {!treeRows.length && (
                      <div className="file-empty">
                        <FileText size={25} />
                        <p>
                          {query
                            ? "No matching notes, PDFs or folders."
                            : "A fresh start."}
                        </p>
                        {!query && (
                          <button
                            className="text-button"
                            disabled={disabled}
                            onClick={() => openModal("note")}
                          >
                            Create a note
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  <footer className="file-footer">
                    {workspace.notes.length}{" "}
                    {workspace.notes.length === 1 ? "note" : "notes"} in this
                    repository
                  </footer>
                </section>
                <div className="writing-area">
                  {note ? (
                    <>
                      <button
                        className="mobile-back text-button"
                        onClick={() => setNotePath("")}
                      >
                        <ArrowLeft size={16} />
                        Back to notes
                      </button>
                      <NoteEditor
                        key={`${workspace.id}:${note.path}`}
                        note={note}
                        snapshotVersion={editorVersion}
                        disabled={disabled}
                        onChange={(content) => {
                          const current = latestWorkspaces.current.find(
                            (w) => w.id === workspace.id,
                          )!;
                          updateWorkspace({
                            ...current,
                            notes: current.notes.map((n) =>
                              n.path === note.path ? { ...n, content } : n,
                            ),
                          });
                        }}
                        findImage={(path) =>
                          latestWorkspaces.current
                            .find((w) => w.id === workspace.id)
                            ?.images?.find((image) => image.path === path)
                        }
                        onPasteImage={(bytes) => {
                          try {
                            const added = addImage(
                              latestWorkspaces.current.find(
                                (w) => w.id === workspace.id,
                              )!,
                              note.path,
                              bytes,
                              new Date(),
                            );
                            updateWorkspace(added.workspace);
                            return added.reference;
                          } catch (cause) {
                            setError((cause as Error).message);
                            return null;
                          }
                        }}
                        loadImage={(path) =>
                          loadRepositoryImage(workspace.id, path)
                        }
                        onMove={() => {
                          openModal("move");
                          setNewPath(note.path);
                        }}
                        onDelete={() => openModal("delete")}
                        onOpenLink={(path) => {
                          if (
                            path &&
                            workspace.notes.some((n) => n.path === path)
                          ) {
                            revealNote(path);
                            setNotePath(path);
                            setError("");
                          } else
                            setError(
                              "That note could not be found in this working copy.",
                            );
                        }}
                        hasNote={(path) =>
                          !!latestWorkspaces.current
                            .find((w) => w.id === workspace.id)
                            ?.notes.some((n) => n.path === path)
                        }
                      />
                    </>
                  ) : pdf ? (
                    <>
                      <button
                        className="mobile-back text-button"
                        onClick={() => setNotePath("")}
                      >
                        <ArrowLeft size={16} />
                        Back to notes
                      </button>
                      <PdfViewer
                        key={`${workspace.id}:${pdf.path}`}
                        entry={pdf}
                        online={online}
                        download={(sha) =>
                          new GitHubClient(
                            repositoryTokens.get(workspace.id) ?? "",
                          ).downloadBlob(workspace.id, sha)
                        }
                      />
                    </>
                  ) : (
                    <div className="no-note">
                      <NotebookPen size={37} strokeWidth={1.4} />
                      <p>Open a note, or start something new.</p>
                      <button
                        className="text-button"
                        disabled={disabled}
                        onClick={() => openModal("note")}
                      >
                        <Plus size={16} />
                        New note
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <section className="changes-pane">
                <div className="changes-heading">
                  <h2>
                    {pendingTotal ? "Ready when you are." : "No local changes."}
                  </h2>
                  <p>
                    {pendingTotal
                      ? `${pendingTotal} changed ${pendingTotal === 1 ? "file" : "files"} waiting to be committed to ${workspace.branch}.`
                      : autoSync.enabled
                        ? `Your working copy has no uncommitted changes. Auto sync checks GitHub for newer commits on ${workspace.branch}.`
                        : `Your working copy has no uncommitted changes. git-note has not checked GitHub for newer commits on ${workspace.branch}.`}
                  </p>
                </div>
                {dirty.map((n) => (
                  <details key={n.path}>
                    <summary>
                      <span
                        className={`change-kind ${n.base === null ? "added" : ""}`}
                      >
                        {n.base === null ? "A" : "M"}
                      </span>
                      <strong>{n.path}</strong>
                      <span className="muted">
                        {n.base === null ? "Added" : "Modified"}
                      </span>
                      <ChevronRight
                        className="change-chevron"
                        size={16}
                        aria-hidden="true"
                      />
                    </summary>
                    <div className="diff">
                      <div>
                        <h3>Before</h3>
                        <pre>{n.base ?? "(New file)"}</pre>
                      </div>
                      <div>
                        <h3>After</h3>
                        <pre>{n.content || "(Empty file)"}</pre>
                      </div>
                    </div>
                    {n.base !== null && (
                      <div className="change-actions">
                        <button
                          className="secondary"
                          aria-label={`Discard changes to ${n.path}`}
                          disabled={disabled}
                          onClick={() => {
                            setDiscardPath(n.path);
                            openModal("discard");
                          }}
                        >
                          Discard
                        </button>
                      </div>
                    )}
                  </details>
                ))}
                {deleted.map((d) => (
                  <details key={d.path}>
                    <summary>
                      <span className="change-kind deleted">D</span>
                      <strong>{d.path}</strong>
                      <span className="muted">Deleted</span>
                      <ChevronRight
                        className="change-chevron"
                        size={16}
                        aria-hidden="true"
                      />
                    </summary>
                    <div className="diff deleted">
                      <div>
                        <h3>Before</h3>
                        <pre>{d.base || "(Empty file)"}</pre>
                      </div>
                      <div>
                        <h3>After</h3>
                        <pre>(Deleted)</pre>
                      </div>
                    </div>
                    <div className="change-actions">
                      <button
                        className="secondary"
                        aria-label={`Restore ${d.path}`}
                        disabled={disabled}
                        onClick={() =>
                          updateWorkspace(
                            restoreNote(
                              latestWorkspaces.current.find(
                                (w) => w.id === workspace.id,
                              )!,
                              d.path,
                            ),
                          )
                        }
                      >
                        Restore
                      </button>
                    </div>
                  </details>
                ))}
                {pending.map((image) => (
                  <details key={image.path}>
                    <summary>
                      <span className="change-kind added">A</span>
                      <strong>{image.path}</strong>
                      <span className="muted">Added</span>
                      <ChevronRight
                        className="change-chevron"
                        size={16}
                        aria-hidden="true"
                      />
                    </summary>
                    <p className="image-change">{describeImage(image)}</p>
                  </details>
                ))}
                <p className="changes-note">
                  Sync commits all changed{" "}
                  {pending.length ? "notes and images" : "notes"}. It does not
                  pull remote changes: use Update from GitHub in Sync changes to
                  get newer commits. Auto sync also checks GitHub when the
                  working copy is clean. Empty folders stay local until they
                  contain a committed note.
                </p>
              </section>
            )}
            <footer className="status-bar">
              <span>
                <span
                  className={
                    saveStatus.startsWith("Saved") ? "status-dot" : "dirty-dot"
                  }
                />
                {saveStatus}
              </span>
              {!reusedAddress(workspace) && (
                <a
                  href={`https://github.com/${workspace.fullName}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  View on GitHub <ArrowUpRight size={13} />
                </a>
              )}
            </footer>
          </>
        )}
      </main>
      {modal && !discardGone && (
        <Dialog
          title={
            {
              add: "Add a repository",
              repository: "Repository settings",
              note: "New Markdown note",
              folder: "New folder",
              sync: "Sync changes",
              remove: "Remove local copy?",
              delete: "Delete note?",
              discard: "Discard changes?",
              move: "Rename or move note",
              update: "Update from GitHub",
            }[modal]
          }
          busy={!!busy}
          status={busy}
          close={closeModal}
        >
          {errorMessage && (
            <div
              className="alert error"
              ref={
                modal === "add" || modal === "sync" || modal === "update"
                  ? dialogError
                  : null
              }
            >
              <span role="alert">{errorMessage}</span>
              {modal === "sync" &&
                error instanceof GitHubRequestError &&
                [401, 403, 404].includes(error.status) && (
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => openModal("repository")}
                  >
                    Repository settings
                  </button>
                )}
              {modal === "sync" &&
                error instanceof RemoteBranchChangedError && (
                  <button
                    type="button"
                    className="text-button"
                    disabled={updateDisabled}
                    onClick={startUpdate}
                  >
                    Update from GitHub
                  </button>
                )}
            </div>
          )}
          {modal === "add" && (
            <>
              <p>
                Download a Markdown repository for offline writing. Public
                repositories download without a token.
              </p>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void addRepository();
                }}
              >
                <label>
                  Repository address
                  <input
                    ref={repositoryAddressInput}
                    autoFocus
                    required
                    placeholder="owner/repository or GitHub URL"
                    value={address}
                    disabled={!!busy}
                    aria-invalid={ambiguityMessage ? true : undefined}
                    aria-describedby="add-address-status"
                    onChange={(e) => setAddress(e.target.value)}
                  />
                </label>
                <div id="add-address-status" role="status">
                  {ambiguityMessage}
                </div>
                {repositoryTokenField}
                <p className="muted" id="add-token-hint">
                  After entering an address, you can add a token for this
                  repository’s download and sync. It is saved in this browser.
                </p>
                <div id="add-token-status" role="status">
                  {!ambiguityMessage &&
                    tokenDestinationChanged &&
                    (normalizedAddress
                      ? `This token belongs to your previous repository choice. ${matchesTokenAddress ? "The selected repository has a different identity." : `Restore ${addToken.address} to use it.`} Discard the token to enter another one or download anonymously.`
                      : "Restore the repository address to use the token you entered.")}
                </div>
                <div className="dialog-actions">
                  {tokenDestinationChanged && (
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => {
                        setAddToken(undefined);
                        if (ambiguityMessage || !normalizedAddress)
                          repositoryAddressInput.current?.focus();
                        else repositoryTokenInput.current?.focus();
                      }}
                    >
                      Discard token
                    </button>
                  )}
                  <button
                    className="primary"
                    disabled={
                      !!busy ||
                      !online ||
                      !!ambiguityMessage ||
                      tokenDestinationChanged
                    }
                  >
                    Add repository
                  </button>
                </div>
              </form>
            </>
          )}
          {modal === "repository" && workspace && (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                const override = repositoryTokenInput.current?.value.trim();
                if (!override) {
                  setRepositoryTokenError(true);
                  repositoryTokenInput.current?.focus();
                  return;
                }
                closeModal(event.currentTarget.closest("dialog"));
                setRepositoryToken(workspace.id, override);
              }}
            >
              <p className="header-name-value">{workspaceLabel}</p>
              <p>
                {repositoryToken
                  ? "A repository token is saved for this repository in this browser."
                  : "No repository token is set. Sync needs one."}
              </p>
              {repositoryTokenField}
              {repositoryTokenError && (
                <p
                  id="repository-token-error"
                  className="alert error"
                  role="alert"
                >
                  Enter a repository token.
                </p>
              )}
              <p className="muted">
                Changes apply to the next sync. The token stays saved in this
                browser until you clear it or remove the local copy. Anything
                that can run script on this site, or anyone who can open this
                browser profile, can read it.
              </p>
              <div className="dialog-actions">
                {repositoryToken && (
                  <button
                    type="button"
                    className="secondary"
                    onClick={(event) => {
                      closeModal(event.currentTarget.closest("dialog"));
                      setRepositoryToken(workspace.id, "");
                    }}
                  >
                    Clear token
                  </button>
                )}
                <button className="primary">
                  {repositoryToken ? "Replace token" : "Set token"}
                </button>
              </div>
            </form>
          )}
          {(modal === "note" || modal === "folder") && (
            <form onSubmit={createPath}>
              <p>
                Create in{" "}
                <strong>{targetFolder || "the repository root"}</strong>. Nested
                paths are supported.
              </p>
              <label>
                {modal === "note" ? "Note path" : "Folder path"}
                <input
                  autoFocus
                  required
                  placeholder={
                    modal === "note" ? "ideas/a-new-thought.md" : "ideas"
                  }
                  value={newPath}
                  onChange={(e) => setNewPath(e.target.value)}
                />
              </label>
              <p className="muted">
                {modal === "note"
                  ? "A missing extension becomes .md. Notes save automatically on this device."
                  : "Empty folders stay on this device until they contain a committed file."}
              </p>
              <div className="dialog-actions">
                <button
                  className="primary"
                  disabled={disabled || !newPath.trim()}
                >
                  Create {modal === "note" ? "note" : "folder"}
                </button>
              </div>
            </form>
          )}
          {modal === "move" && workspace && note && (
            <form onSubmit={moveOpenNote}>
              <label>
                Note path
                <input
                  ref={movePathInput}
                  required
                  value={newPath}
                  onChange={(e) => setNewPath(e.target.value)}
                />
              </label>
              <p className="muted">A missing extension becomes .md.</p>
              {parentPath(newPath.trim()) !== parentPath(note.path) && (
                <p className="alert">
                  Links from other notes to this note are not updated and may
                  stop working.
                </p>
              )}
              <div className="dialog-actions">
                <button
                  className="primary"
                  disabled={disabled || !newPath.trim()}
                >
                  Move note
                </button>
              </div>
            </form>
          )}
          {modal === "sync" && workspace && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (
                  disabled ||
                  autoSyncing ||
                  !online ||
                  !repositoryToken ||
                  !pendingTotal
                )
                  return;
                void run("Committing and syncing…", async () => {
                  await writes.current;
                  if (unsaved.current)
                    throw new Error(
                      "Save or export your local edits before syncing.",
                    );
                  let githubAddressReused =
                    workspace.githubAddressReused === true;
                  const next = await new GitHubClient(repositoryToken).sync(
                    workspace,
                    message,
                    author,
                    email,
                    async (repository) => {
                      githubAddressReused =
                        await persistVerifiedRepository(repository);
                    },
                  );
                  updateWorkspace({ ...next, githubAddressReused });
                  await writes.current;
                  if (unsaved.current) return;
                  setModal(null);
                  setNotice(syncedNotice(workspace, next.head));
                });
              }}
            >
              {pendingTotal ? (
                <p>
                  Create one commit with all{" "}
                  <strong>
                    {pendingTotal} changed {pending.length ? "files" : "notes"}
                  </strong>{" "}
                  and update <strong>{workspace.branch}</strong>
                  {reusedAddress(workspace) && (
                    <>
                      {" "}
                      in <strong>{workspaceLabel}</strong>
                    </>
                  )}
                  . Remote changes will never be overwritten.
                </p>
              ) : (
                <p>No local changes. There is nothing to commit.</p>
              )}
              <div role="status">
                {!online && (
                  <p className="alert" id="sync-offline-notice">
                    You’re offline. Your changes are saved on this device and
                    can be synced when the connection returns.
                  </p>
                )}
              </div>
              {!repositoryToken && (
                <p className="alert">
                  Set a repository token in Repository settings before syncing.{" "}
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => openModal("repository")}
                  >
                    Repository settings
                  </button>
                </p>
              )}
              <label>
                Commit message
                <input
                  required
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                />
              </label>
              <label>
                Author name
                <input
                  required
                  value={author}
                  onChange={(e) => {
                    setAuthor(e.target.value);
                    saveSetting(authorNameKey, e.target.value);
                  }}
                />
              </label>
              <label>
                Author email
                <input
                  required
                  type="email"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    saveSetting(authorEmailKey, e.target.value);
                  }}
                />
              </label>
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={autoSync.enabled}
                  aria-describedby="auto-sync-hint"
                  onChange={(e) =>
                    changeAutoSync({ ...autoSync, enabled: e.target.checked })
                  }
                />
                Auto sync
              </label>
              <label>
                Interval
                <select
                  value={autoSync.minutes}
                  disabled={!autoSync.enabled}
                  onChange={(e) =>
                    changeAutoSync({
                      ...autoSync,
                      minutes: autoSyncIntervals.find(
                        (minutes) => String(minutes) === e.target.value,
                      )!,
                    })
                  }
                >
                  {autoSyncIntervals.map((minutes) => (
                    <option key={minutes} value={minutes}>
                      {minutes === 1
                        ? "Every minute"
                        : `Every ${minutes} minutes`}
                    </option>
                  ))}
                </select>
              </label>
              <p className="muted" id="auto-sync-hint">
                While git-note is open, auto sync downloads newer commits from{" "}
                {workspace.branch} when the working copy is clean. With local
                changes, it commits and pushes with the message “Update notes”
                and the author above.
              </p>
              <div className="dialog-actions sync-actions">
                <button
                  type="button"
                  className="secondary"
                  disabled={updateDisabled}
                  aria-describedby={online ? undefined : "sync-offline-notice"}
                  onClick={startUpdate}
                >
                  Update from GitHub
                </button>
                <button
                  className="primary"
                  disabled={
                    disabled ||
                    autoSyncing ||
                    !online ||
                    !repositoryToken ||
                    !pendingTotal
                  }
                  aria-describedby={online ? undefined : "sync-offline-notice"}
                >
                  <RefreshCw size={16} />
                  Commit and sync
                </button>
              </div>
            </form>
          )}
          {modal === "update" && workspace && !update && (
            <p>
              git-note fetches the newest commit on{" "}
              <strong>{workspace.branch}</strong> and keeps your local changes.
              Nothing is saved until the update is complete.
            </p>
          )}
          {modal === "update" && update && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (
                  disabled ||
                  update.conflicts.some((c) => !updateChoices.has(c.path))
                )
                  return;
                void run("Applying the update…", () =>
                  saveUpdate(update.source, update.remote, updateChoices),
                );
              }}
            >
              <p>
                {update.conflicts.length === 1
                  ? "1 file changed"
                  : `${update.conflicts.length} files changed`}{" "}
                both here and on GitHub. Choose which version to keep for each.
                Nothing changes until you apply the update.
              </p>
              {update.conflicts.map((conflict) => {
                const [theirs, mine] = conflictVersions(conflict);
                return (
                  <fieldset key={conflict.path} className="update-conflict">
                    <legend>{conflict.path}</legend>
                    <div className="diff">
                      <div>
                        <h3>GitHub’s version</h3>
                        <pre>{theirs || "(Empty file)"}</pre>
                      </div>
                      <div>
                        <h3>Your version</h3>
                        <pre>{mine || "(Empty file)"}</pre>
                      </div>
                    </div>
                    {(
                      [
                        ["mine", "Keep my version"],
                        ["github", "Use GitHub’s version"],
                      ] as const
                    ).map(([choice, label]) => (
                      <label key={choice} className="checkbox">
                        <input
                          type="radio"
                          name={`update-${conflict.path}`}
                          checked={updateChoices.get(conflict.path) === choice}
                          disabled={disabled}
                          onChange={() =>
                            setUpdateChoices((current) =>
                              new Map(current).set(conflict.path, choice),
                            )
                          }
                        />
                        {label}
                      </label>
                    ))}
                  </fieldset>
                );
              })}
              <div className="dialog-actions">
                <button
                  type="button"
                  className="secondary"
                  disabled={!!busy}
                  onClick={() => {
                    setModal(null);
                    setUpdate(undefined);
                  }}
                >
                  Cancel
                </button>
                <button
                  className="primary"
                  disabled={
                    disabled ||
                    update.conflicts.some((c) => !updateChoices.has(c.path))
                  }
                >
                  Apply update
                </button>
              </div>
            </form>
          )}
          {modal === "remove" && workspace && (
            <>
              <p>
                This removes <strong>{workspaceLabel}</strong> from this
                browser. The GitHub repository stays as it is.
              </p>
              {pendingTotal > 0 && (
                <p className="alert error">
                  {pendingTotal} uncommitted {pending.length ? "file" : "note"}
                  {pendingTotal === 1 ? " will" : "s will"} be lost. Export your
                  notes before removing this copy.
                </p>
              )}
              <div className="dialog-actions">
                <button
                  className="secondary"
                  disabled={!!busy}
                  onClick={() => setModal(null)}
                >
                  Keep local copy
                </button>
                <button
                  className="destructive"
                  disabled={!!busy || autoSyncing}
                  onClick={() =>
                    void run("Removing local copy…", async () => {
                      await writes.current;
                      await removeWorkspace(workspace.id);
                      setRepositoryToken(workspace.id, "");
                      failedSaves.current.delete(workspace.id);
                      unsaved.current = failedSaves.current.size > 0;
                      setSaveStatus(
                        unsaved.current
                          ? "Not saved — export your notes"
                          : "Saved on this device",
                      );
                      setWorkspaces((current) =>
                        current.filter((w) => w.id !== workspace.id),
                      );
                      selectWorkspace(
                        workspaces.find((w) => w.id !== workspace.id)?.id ?? "",
                      );
                      setModal(null);
                    })
                  }
                >
                  Remove local copy
                </button>
              </div>
            </>
          )}
          {modal === "delete" && workspace && note && (
            <>
              {note.base === null ? (
                <p>
                  <strong>{note.path}</strong> was never synced, so deleting it
                  removes it for good. It cannot be restored.
                </p>
              ) : (
                <p>
                  This deletes <strong>{note.path}</strong> from this device and
                  removes it from the repository on GitHub on the next sync.
                  Until then, you can restore it from Changes.
                </p>
              )}
              {note.base !== null && note.content !== note.base && (
                <p className="alert error">
                  Its uncommitted edits will be discarded.
                </p>
              )}
              <div className="dialog-actions">
                <button
                  className="secondary"
                  disabled={!!busy}
                  onClick={() => setModal(null)}
                >
                  Keep note
                </button>
                <button
                  className="destructive"
                  disabled={disabled}
                  onClick={() => {
                    updateWorkspace(
                      deleteNote(
                        latestWorkspaces.current.find(
                          (w) => w.id === workspace.id,
                        )!,
                        note.path,
                      ),
                    );
                    setNotePath("");
                    setModal(null);
                  }}
                >
                  Delete note
                </button>
              </div>
            </>
          )}
          {modal === "discard" && workspace && discardTarget && (
            <>
              <p>
                This replaces the unsynced edits to{" "}
                <strong>{discardTarget.path}</strong> with the last synced
                version. It cannot be undone.
              </p>
              <div className="dialog-actions">
                <button
                  className="secondary"
                  disabled={!!busy}
                  onClick={() => setModal(null)}
                >
                  Keep edits
                </button>
                <button
                  className="destructive"
                  disabled={disabled}
                  onClick={() => {
                    updateWorkspace(
                      discardNote(
                        latestWorkspaces.current.find(
                          (w) => w.id === workspace.id,
                        )!,
                        discardTarget.path,
                      ),
                    );
                    setModal(null);
                  }}
                >
                  Discard changes
                </button>
              </div>
            </>
          )}
        </Dialog>
      )}
    </div>
  );
}
