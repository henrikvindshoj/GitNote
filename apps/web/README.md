# GitNote Web

A React + TypeScript browser client that follows the iOS app’s repository → write → review → sync workflow. Vite builds a static app; no backend or environment secrets are required.

## Run locally

Use Node.js 22.12+ (Node 24 LTS recommended) and npm.

```sh
cd apps/web
npm ci
npm run dev
```

Open the URL printed by Vite. For the production build, including offline application loading:

```sh
npm run build
npm run preview
```

Deploy the contents of `dist/` to a dedicated static-host origin over HTTPS. The build generates `dist/_headers` with CSP, frame denial, MIME-sniffing protection, a no-referrer policy, restricted browser permissions, and HSTS. Use a host that supports this header-file format or translate it into that host’s response-header configuration; serving the file as an ordinary asset does not apply the policy. Vite preview enforces the same policy except HSTS. Before launch, inspect actual HTML and service-worker response headers and rerun the browser suite against the deployment. Do not serve the development server publicly. Service workers require HTTPS or localhost. The production service worker caches only application assets, never GitHub API responses. Development mode does not install a service worker.

See the [Simply.com deployment guide](../../docs/WEB_DEPLOYMENT.md) for the automated release, hosting setup, and live acceptance checks.

## Use the app

Use **Appearance** in the sidebar to choose **System**, **Light**, or **Dark**. System follows changes to your device appearance while GitNote is open. Your choice is saved in this browser and works offline.

1. Choose **Add repository** and enter `owner/repository` or its GitHub HTTPS URL. Public repositories can be downloaded anonymously.
2. Provide an optional repository token for download and sync. Use a [fine-grained personal access token](https://github.com/settings/personal-access-tokens/new) with access to the repository and **Contents: Read and write** permission. Read-only permission is enough for downloads. Sync requires a token.
3. Optionally connect in **GitHub account** to load and select repositories in **Add repository**. GitNote uses the account token for discovery and for repositories without an override.
4. Browse folders, search the current folder, and create Markdown notes or nested folders. Existing `.md` and `.markdown` files are downloaded completely before a working copy is added.
5. Write with the formatting toolbar or switch to **Source**. Edits save automatically in IndexedDB. **Changes** shows added/modified notes and their before/after text.
6. Choose **Delete note** (the trash icon in the open note's header) and confirm to delete a note. A note that exists on GitHub becomes a pending deletion: it disappears from the file list and **Changes** lists it as deleted with a **Restore** button until the next sync removes it from the repository. Any unsynced edits to it are discarded. A note that was never synced is removed for good. Creating a note at the path of a pending deletion turns it into an ordinary edit of that file.
7. Paste a PNG, JPEG, GIF, or WebP image (up to 5 MB) in **Write** or **Source**. GitNote saves it as `images/Pasted image YYYYMMDDHHmmss.png` in the note's folder and inserts a relative reference such as `![](images/Pasted%20image%2020231119174824.png)`. Clipboard content that also carries plain text, such as cells copied from a spreadsheet, pastes as text. Pasting works offline, and **Changes** lists the image as an added file.
8. **Sync changes** creates one GitHub commit with all changed and deleted notes and pasted images, the commit message, and author details you supply. Sync does not pull or merge.
9. Download an individual Markdown file or export all local note paths, bodies, and folders as JSON. Removing a local copy requires confirmation and never deletes the GitHub repository.

Use **Repository settings** (the gear in the header) to set, replace, or clear its token, even offline. Clearing a repository token restores account fallback. A rejected token fails the operation with the credential you selected.

Tokens are kept only in memory and must be entered again after a reload. Disconnecting clears the account token. Removing a local copy clears its repository token. Downloaded private notes remain locally until the copy or site data is removed.

## GitHub token permissions

When creating a [fine-grained personal access token](https://github.com/settings/personal-access-tokens/new):

1. Under **Repository access**, choose **Only select repositories** and select the repositories you want to use with GitNote.
2. Under **Permissions → Repositories**, click **Add permissions**, search for **Contents**, and add it. Set its access to **Read and write** to download and sync notes.
3. Leave **Metadata** at **Read-only**. GitHub includes this permission automatically.
4. No **Account** permissions are needed.
5. Click **Generate token**. For a single repository, paste it into the repository token field in **Add repository** or **Repository settings**. For discovery and account fallback, use **GitHub account** and click **Connect account**.

If you only want to download and read repositories, **Contents: Read-only** is sufficient. Sync requires **Read and write**.

## Browser-specific behavior

- Each copy is a snapshot of the default branch, stored with original note bodies and the base commit/tree in IndexedDB. It is **not** a filesystem Git clone and has no local commit history or Apple Files/Obsidian integration.
- Once the production app has loaded and its service worker is ready, it can reopen and edit downloaded notes offline. Network access is required to connect, download, discover repositories, or sync.
- Browser site data can be cleared or evicted. Use exports and GitHub sync for durable backups. Storage failures are reported; do not close the tab before downloading affected edits.
- One tab per origin may edit at a time using the Web Locks API. A second tab asks you to close the first and reload. Browsers without Web Locks should be used with one GitNote tab.
- Merely opening a note does not rewrite its Markdown. Rich editing can normalize whitespace and Markdown syntax. Front matter, HTML, tables, reference definitions, task lists, and image forms that could change on a round trip (titles, reference-style or linked images, escaped alt text, non-ASCII paths) open in source mode to avoid a lossy rich-text conversion. These constructs remain editable as text.
- Simple images such as `![alt](images/photo.png)` open in **Write** and keep their reference text unchanged. They render when the image was pasted on this device and is stored in IndexedDB. Repository images that were not pasted on this device, missing files, absolute URLs, and paths outside the repository show a placeholder with the alt text or path and are never fetched. An Obsidian-style width suffix such as `![|800](images/photo.png)` or `![Diagram|300](images/photo.png)` displays the image that many pixels wide, capped to the editor width with its aspect ratio kept; the Markdown is not changed.
- The JSON export and single-note Markdown download do not include images.
- All non-Markdown files remain in the remote base tree. Hidden paths, symlinks, and submodules are not presented as editable notes. Empty folders remain local until they contain a committed note.
- Sync checks the branch head and updates it without force. A changed remote branch or rejected update leaves local edits intact. Export and reconcile externally, then remove and re-add the copy to obtain a fresh snapshot. There is no pull, branch switching, conflict resolution, selective staging, or note renaming yet.
- If a network response is lost after GitHub accepts a commit, check GitHub before retrying. The app may still show local changes; it will refuse to overwrite the now-advanced remote branch.
- Empty GitHub repositories must first be initialized with a commit. Truncated Git trees, more than 1,000 Markdown files, or more than 20 MB of Markdown are rejected rather than partially downloaded. GitHub API rate limits apply; connecting an account is useful for repositories with many notes.

## Validation

```sh
npm test
npm run format:check
npm run build
npx playwright install chromium
npm run test:e2e
```

Unit tests cover path validation, collisions, dirty state, IndexedDB persistence, UTF-8 downloads, API pagination, commit construction, image type detection, naming, path resolution and width parsing, image blob uploads, note deletion and restore, deletion commits, and rejected writes. Playwright tests use a mocked GitHub API and a real production build to cover rich/source editing, pasting and rendering images, persistence, folders, discovery, sync, mobile navigation, removal, note deletion and restore, offline reloads, rejected syncs, storage failures, and protection against competing tabs. They never write to a real repository.

## Code layout

- `src/App.tsx`: repository/account UI and local state coordination.
- `src/NoteEditor.tsx`: Tiptap rich Markdown editor, source editing, and file downloads.
- `src/model.ts`: platform-specific models, path validation, change detection, and pending note deletions.
- `src/images.ts`: pasted image type checks, naming, storage in the workspace, relative path resolution, and Obsidian-style width suffixes.
- `src/storage.ts`: transactional IndexedDB persistence.
- `src/github.ts`: GitHub REST download and optimistic commit/update adapter.
- `vite.config.ts`: React build and offline application shell.

The editor uses [Tiptap’s Markdown API](https://tiptap.dev/docs/editor/markdown/getting-started/basic-usage). Sync uses GitHub’s [Git tree API](https://docs.github.com/en/rest/git/trees) and [reference API](https://docs.github.com/en/rest/git/refs). Dependencies are pinned by `package-lock.json`; use `npm ci` for reproducible installs.
