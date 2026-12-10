import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  BookOpen,
  Plus,
  Folder,
  FileText,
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
} from "lucide-react";
import {
  addPath,
  AmbiguousRepositoryAddressError,
  changes,
  deleteNote,
  fileName,
  parentPath,
  pendingDeletions,
  repositoryAddress,
  restoreNote,
  type GitHubUser,
  type Repository,
  type RepositoryFullName,
  type Workspace,
} from "./model";
import { GitHubClient, GitHubRequestError } from "./github";
import { addImage, describeImage, pendingImages } from "./images";
import { loadWorkspaces, removeWorkspace, saveWorkspace } from "./storage";
import AppearanceSelect from "./AppearanceSelect";
import NoteEditor, { downloadText } from "./NoteEditor";

type Modal =
  | "account"
  | "add"
  | "repository"
  | "note"
  | "folder"
  | "sync"
  | "remove"
  | "delete"
  | null;
const sidebarVisibilityKey = "gitnote-sidebar-visibility";
const exportUnsavedEdits =
  "Download or export any unsaved edits before closing or reloading this tab.";
const pendingCount = (workspace: Workspace) =>
  changes(workspace).length +
  pendingImages(workspace).length +
  pendingDeletions(workspace).length;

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
  const [directory, setDirectory] = useState("");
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
  const [token, setToken] = useState("");
  const [tokenInput, setTokenInput] = useState("");
  const [repositoryTokens, setRepositoryTokens] = useState(
    () => new Map<string, string>(),
  );
  const repositoryTokenInput = useRef<HTMLInputElement>(null);
  const [repositoryTokenError, setRepositoryTokenError] = useState(false);
  const repositoryAddressInput = useRef<HTMLInputElement>(null);
  const dialogError = useRef<HTMLDivElement>(null);
  const [user, setUser] = useState<GitHubUser | null>(null);
  const [repos, setRepos] = useState<Repository[]>();
  const [repoQuery, setRepoQuery] = useState("");
  const [address, setAddress] = useState("");
  const [addRepositories, setAddRepositories] = useState(
    () => new Map<string, { name: string; ids: number[] }>(),
  );
  const [discoverySelection, setDiscoverySelection] = useState<number>();
  const [addToken, setAddToken] = useState<{
    value: string;
    address: RepositoryFullName;
    repositoryId?: number;
  }>();
  const [newPath, setNewPath] = useState("");
  const [message, setMessage] = useState("Update notes");
  const [author, setAuthor] = useState("");
  const [email, setEmail] = useState("");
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
  const filteredRepos = repos?.filter((repository) =>
    repository.full_name.toLowerCase().includes(repoQuery.toLowerCase()),
  );
  useLayoutEffect(() => {
    const body = dialogError.current?.closest(".dialog-body");
    if (error && body) body.scrollTop = 0;
  }, [modal, error]);
  useEffect(() => {
    let active = true;
    let release: (() => void) | undefined;
    const initialize = async () => {
      try {
        const data = await loadWorkspaces();
        if (active) {
          setWorkspaces(data);
          setSelected(data[0]?.id ?? "");
          setLoaded(true);
        }
      } catch {
        if (active)
          setError(
            "Browser storage is unavailable. Enable IndexedDB to use GitNote.",
          );
      }
    };
    if (navigator.locks) {
      void navigator.locks.request(
        "gitnote-workspace-writer",
        { ifAvailable: true },
        async (lock) => {
          if (!active) return;
          if (!lock) {
            setError(
              "GitNote is open in another tab. Close that tab, then reload here to protect your local edits.",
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
  const dirty = workspace ? changes(workspace) : [];
  const pending = workspace ? pendingImages(workspace) : [];
  const deleted = workspace ? pendingDeletions(workspace) : [];
  const pendingTotal = dirty.length + pending.length + deleted.length;
  const repositoryToken = workspace && repositoryTokens.get(workspace.id);
  const syncToken = repositoryToken || token;
  const errorMessage = error instanceof Error ? error.message : error;
  const disabled = !!busy || !loaded || !hasLock;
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
      : discoverySelection === undefined && knownIds.length > 1
        ? "This address has identified different repositories. Reselect the intended repository from the list or enter another address for it."
        : "";
  const matchesTokenAddress =
    addToken?.address.toLowerCase() === normalizedAddress;
  const expectedRepositoryId =
    discoverySelection ?? (knownIds.length === 1 ? knownIds[0] : undefined);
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
  }
  function selectWorkspace(id: string) {
    setSelected(id);
    setNotePath("");
    setDirectory("");
    setQuery("");
    setPane("notes");
  }
  async function persistVerifiedRepository(repository: Repository) {
    const id = String(repository.id);
    const existing = workspaces.find((w) => w.id === id);
    const matchingCopies = workspaces.filter(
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
  function clearAddDraft() {
    setAddress("");
    setAddRepositories(new Map());
    setDiscoverySelection(undefined);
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
    setError("");
  }
  async function addRepository() {
    if (disabled || !online || ambiguityMessage || tokenDestinationChanged)
      return;
    const override = addToken?.value.trim() ?? "";
    await run("Downloading repository…", async () => {
      if (!fullName) throw addressError;
      let githubAddressReused = false;
      const downloaded = await new GitHubClient(override || token).download(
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
  function createPath(event: FormEvent) {
    event.preventDefault();
    if (!workspace) return;
    try {
      const next = addPath(
        workspace,
        [directory, newPath].filter(Boolean).join("/"),
        modal === "folder",
      );
      updateWorkspace(next);
      if (modal === "note") {
        const created = next.notes.find(
          (n) => !workspace.notes.some((old) => old.path === n.path),
        )!;
        setNotePath(created.path);
      }
      setModal(null);
    } catch (cause) {
      setError((cause as Error).message);
    }
  }
  const localFiles =
    workspace?.notes.filter(
      (n) =>
        parentPath(n.path) === directory &&
        fileName(n.path).toLowerCase().includes(query.toLowerCase()),
    ) ?? [];
  const localDirectories =
    workspace?.directories.filter(
      (p) =>
        parentPath(p) === directory &&
        fileName(p).toLowerCase().includes(query.toLowerCase()),
    ) ?? [];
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
        <a className="brand" href="/" aria-label="GitNote home">
          <span className="brand-icon">
            <BookOpen size={23} />
          </span>
          GitNote<span className="web-tag">WEB</span>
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
          <button
            aria-label={
              user ? `GitHub account: ${user.login}` : "GitHub account"
            }
            className="account-button"
            disabled={disabled}
            onClick={() => openModal("account")}
          >
            <span className="avatar">
              {user ? (
                user.login.slice(0, 1).toUpperCase()
              ) : (
                <Settings size={18} />
              )}
            </span>
            <span>
              <strong>{user?.login ?? "GitHub account"}</strong>
              <small>
                {user
                  ? "Connected for this session"
                  : "Connect to browse repositories"}
              </small>
            </span>
          </button>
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
              disabled={disabled || !online || !pendingTotal}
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
              <div className={`notes-layout ${note ? "has-note" : ""}`}>
                <section className="file-panel" aria-label="Files">
                  <div className="file-controls">
                    <label className="search">
                      <Search size={16} />
                      <input
                        aria-label="Search this folder"
                        placeholder="Search this folder…"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                      />
                    </label>
                    <div className="folder-heading">
                      <button
                        disabled={!directory}
                        onClick={() => {
                          setDirectory(parentPath(directory));
                          setQuery("");
                        }}
                        aria-label="Parent folder"
                      >
                        <ArrowLeft size={15} />
                      </button>
                      <span title={directory}>
                        {directory ? fileName(directory) : "All notes"}
                      </span>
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
                    {localDirectories.map((path) => (
                      <button
                        className="file-row folder-row"
                        key={path}
                        onClick={() => {
                          setDirectory(path);
                          setQuery("");
                        }}
                      >
                        <Folder size={18} />
                        <span>{fileName(path)}</span>
                        <span className="chevron">›</span>
                      </button>
                    ))}
                    {localFiles.map((file) => (
                      <button
                        key={file.path}
                        className={`file-row ${file.path === notePath ? "active" : ""}`}
                        disabled={!!busy}
                        onClick={() => setNotePath(file.path)}
                      >
                        <FileText size={17} />
                        <span>
                          {fileName(file.path)}
                          <small>
                            {file.content
                              .replace(/[#*_`>]/g, "")
                              .trim()
                              .slice(0, 60) || "A fresh page, ready for you."}
                          </small>
                        </span>
                        {file.content !== file.base && (
                          <span
                            className="dirty-dot"
                            aria-label="Uncommitted changes"
                          />
                        )}
                      </button>
                    ))}
                    {!localDirectories.length && !localFiles.length && (
                      <div className="file-empty">
                        <FileText size={25} />
                        <p>
                          {query
                            ? "No matching notes or folders."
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
                    {localFiles.length} notes in this folder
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
                        onDelete={() => openModal("delete")}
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
                    {pendingTotal
                      ? "Ready when you are."
                      : "Everything is up to date."}
                  </h2>
                  <p>
                    {pendingTotal
                      ? `${pendingTotal} changed ${pendingTotal === 1 ? "file" : "files"} waiting to be committed to ${workspace.branch}.`
                      : "Your working copy has no uncommitted changes."}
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
                  pull or merge remote changes. Empty folders stay local until
                  they contain a committed note.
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
      {modal && (
        <Dialog
          title={
            {
              account: "GitHub account",
              add: "Add a repository",
              repository: "Repository settings",
              note: "New Markdown note",
              folder: "New folder",
              sync: "Sync changes",
              remove: "Remove local copy?",
              delete: "Delete note?",
            }[modal]
          }
          busy={!!busy}
          status={busy}
          close={closeModal}
        >
          {errorMessage && (
            <div
              className="alert error"
              ref={modal === "add" || modal === "sync" ? dialogError : null}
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
            </div>
          )}
          {modal === "account" && (
            <>
              {user ? (
                <>
                  <p>
                    Connected as <strong>{user.login}</strong>. Your token is
                    held in memory and cleared when this page closes or reloads.
                  </p>
                  <button
                    className="secondary"
                    disabled={!!busy}
                    onClick={() => {
                      setToken("");
                      setUser(null);
                      setRepos(undefined);
                      setRepoQuery("");
                      clearAddDraft();
                      setModal(null);
                    }}
                  >
                    Disconnect GitHub
                  </button>
                  <p className="muted">
                    Downloaded repositories remain on this browser after
                    disconnecting.
                  </p>
                </>
              ) : (
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    void run("Connecting to GitHub…", async () => {
                      const nextToken = tokenInput.trim();
                      const api = new GitHubClient(nextToken);
                      const account = await api.user();
                      setToken(nextToken);
                      setTokenInput("");
                      setUser(account);
                      setAuthor(account.login);
                      setEmail(
                        `${account.id}+${account.login}@users.noreply.github.com`,
                      );
                      setModal(null);
                      setNotice(`Connected as ${account.login}.`);
                    });
                  }}
                >
                  <p>
                    Connect with a fine-grained personal access token. Give
                    selected repositories{" "}
                    <strong>Contents: Read and write</strong> access to sync, or
                    read access to browse.
                  </p>
                  <label>
                    Personal access token
                    <input
                      type="password"
                      autoComplete="off"
                      required
                      value={tokenInput}
                      onChange={(e) => setTokenInput(e.target.value)}
                      placeholder="github_pat_…"
                    />
                  </label>
                  <p className="muted">
                    Your token stays in memory for this session. It is never
                    saved in browser storage.
                  </p>
                  <a
                    className="text-button"
                    href="https://github.com/settings/personal-access-tokens/new"
                    target="_blank"
                    rel="noreferrer"
                  >
                    Create a token on GitHub <ArrowUpRight size={14} />
                  </a>
                  <div className="dialog-actions">
                    <button
                      className="primary"
                      disabled={!!busy || !online || !tokenInput.trim()}
                    >
                      Connect account
                    </button>
                  </div>
                </form>
              )}
            </>
          )}
          {modal === "add" && (
            <>
              <p>
                Download a Markdown repository for offline writing. Public
                repositories work without connecting an account.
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
                    onChange={(e) => {
                      setAddress(e.target.value);
                      setDiscoverySelection(undefined);
                    }}
                  />
                </label>
                <div id="add-address-status" role="status">
                  {ambiguityMessage}
                </div>
                {repositoryTokenField}
                <p className="muted" id="add-token-hint">
                  After entering an address, you can add a token for its
                  download and sync until the page closes or reloads.
                </p>
                <div id="add-token-status" role="status">
                  {!ambiguityMessage &&
                    tokenDestinationChanged &&
                    (normalizedAddress
                      ? `This token belongs to your previous repository choice. ${matchesTokenAddress ? "The selected repository has a different identity." : `Restore ${addToken.address} to use it.`} Discard the token to enter another one or download ${token ? "with your account token" : "anonymously"}.`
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
              <div className="discovery">
                <h3>Your GitHub repositories</h3>
                {user ? (
                  <>
                    <button
                      className="text-button"
                      disabled={!!busy || !online}
                      onClick={() =>
                        void run("Loading repositories…", async () =>
                          setRepos(
                            await new GitHubClient(token).repositories(),
                          ),
                        )
                      }
                    >
                      <RefreshCw size={14} />
                      Load repositories
                    </button>
                    <input
                      aria-label="Filter GitHub repositories"
                      placeholder="Filter repositories…"
                      value={repoQuery}
                      onChange={(e) => setRepoQuery(e.target.value)}
                    />
                    <div role="status" className="muted">
                      {repos?.length === 0
                        ? "No repositories are available to this account token."
                        : filteredRepos?.length === 0
                          ? "No repositories match your filter."
                          : undefined}
                    </div>
                    <div className="remote-list">
                      {filteredRepos?.map((r) => (
                        <button
                          key={r.id}
                          aria-pressed={expectedRepositoryId === r.id}
                          disabled={
                            !!busy ||
                            !online ||
                            workspaces.some((w) => w.id === String(r.id))
                          }
                          onClick={() => {
                            setAddress(r.full_name);
                            setDiscoverySelection(r.id);
                            rememberAddRepository(r.full_name, r);
                            if (
                              addToken?.address.toLowerCase() ===
                                r.full_name.toLowerCase() &&
                              addToken.repositoryId === undefined
                            ) {
                              setAddToken({
                                ...addToken,
                                repositoryId: r.id,
                              });
                            }
                            repositoryAddressInput.current?.focus();
                          }}
                        >
                          <BookOpen size={17} />
                          <span>
                            {r.full_name}
                            <small>
                              {r.private ? "Private" : "Public"}
                              {(addRepositories.get(r.full_name.toLowerCase())
                                ?.ids.length ?? 0) > 1 && ` · ID ${r.id}`}
                            </small>
                          </span>
                          {expectedRepositoryId === r.id ? (
                            <Check size={16} aria-hidden="true" />
                          ) : (
                            <Plus size={16} aria-hidden="true" />
                          )}
                        </button>
                      ))}
                    </div>
                  </>
                ) : (
                  <button
                    className="text-button"
                    disabled={!!busy}
                    onClick={() => openModal("account")}
                  >
                    Connect an account to find private repositories{" "}
                    <ArrowUpRight size={14} />
                  </button>
                )}
              </div>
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
                setRepositoryToken(workspace.id, override);
                closeModal(event.currentTarget.closest("dialog"));
              }}
            >
              <p className="header-name-value">{workspaceLabel}</p>
              <p>
                {repositoryToken
                  ? "A repository token is set for this session."
                  : "This repository uses the account token when one is connected."}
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
                Changes apply to the next sync. The token is cleared when the
                page closes or reloads.
              </p>
              <div className="dialog-actions">
                {repositoryToken && (
                  <button
                    type="button"
                    className="secondary"
                    onClick={(event) => {
                      setRepositoryToken(workspace.id, "");
                      closeModal(event.currentTarget.closest("dialog"));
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
                Create in <strong>{directory || "the repository root"}</strong>.
                Nested paths are supported.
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
          {modal === "sync" && workspace && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (disabled || !online || !syncToken || !pendingTotal) return;
                void run("Committing and syncing…", async () => {
                  await writes.current;
                  if (unsaved.current)
                    throw new Error(
                      "Save or export your local edits before syncing.",
                    );
                  let githubAddressReused =
                    workspace.githubAddressReused === true;
                  const next = await new GitHubClient(syncToken).sync(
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
                  const syncedNotes = dirty.length + deleted.length;
                  setNotice(
                    `Synced ${syncedNotes} ${syncedNotes === 1 ? "note" : "notes"}${pending.length ? ` and ${pending.length} ${pending.length === 1 ? "image" : "images"}` : ""} to GitHub. Commit ${next.head.slice(0, 8)}.`,
                  );
                });
              }}
            >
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
              {!syncToken && (
                <p className="alert">
                  Set a repository token or connect your GitHub account before
                  syncing.{" "}
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => openModal("repository")}
                  >
                    Repository settings
                  </button>{" "}
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => openModal("account")}
                  >
                    Open account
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
                  onChange={(e) => setAuthor(e.target.value)}
                />
              </label>
              <label>
                Author email
                <input
                  required
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </label>
              <div className="dialog-actions">
                <button
                  className="primary"
                  disabled={disabled || !online || !syncToken || !pendingTotal}
                >
                  <RefreshCw size={16} />
                  Commit and sync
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
                  disabled={!!busy}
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
        </Dialog>
      )}
    </div>
  );
}
