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
2. Provide an optional repository token for download and sync. Use a [fine-grained personal access token](https://github.com/settings/personal-access-tokens/new) limited to that one repository, with **Contents: Read and write** permission. Read-only permission is enough for downloads. Sync requires the repository's token.
3. Browse folders, search the current folder by note name and note text (including unsynced edits), and create Markdown notes or nested folders. Choose **Delete folder** (the trash icon in the folder header) to delete the open folder; the button appears only when nothing is inside the folder, so only empty folders can be deleted. It removes only the local folder and needs no confirmation. Existing `.md` and `.markdown` files are downloaded completely before a working copy is added.
4. Write with the formatting toolbar or switch to **Source**. Edits save automatically in IndexedDB. **Changes** shows added/modified notes and their before/after text. When nothing is pending, **Changes** shows "No local changes" and says that GitNote has not checked GitHub for newer commits on the branch; use **Update from GitHub** (step 8) to get them.
   **Insert link** takes an `https`, `http` or `mailto` address, or a relative path to a `.md` or `.markdown` note such as `Other note.md` or `../ideas/Plan.md`; a note path is saved percent-encoded, for example `[Plan](Other%20note.md)`, and shown as a plain path when you edit the link again. A path pasted already percent-encoded (for example copied from **Source**) is kept as entered, unless a note with exactly that literal name exists. With the cursor in a link to a relative path, choose **Open linked note** (next to **Insert link**) to open that note from the same folder as the current note; a `#heading` part is ignored. If the target is not a note in this working copy, GitNote shows "That note could not be found in this working copy." and the current note stays open. Clicking a relative link only places the cursor; it never opens a browser page.
5. Choose **Delete note** (the trash icon in the open note's header) and confirm to delete a note. A note that exists on GitHub becomes a pending deletion: it disappears from the file list and **Changes** lists it as deleted with a **Restore** button until the next sync removes it from the repository. Any unsynced edits to it are discarded. A note that was never synced is removed for good. Creating a note at the path of a pending deletion turns it into an ordinary edit of that file.
6. Choose **Rename or move** (the folder icon in the open note's header) and enter the note's new path from the repository root. The same path rules apply as for a new note, and a missing extension becomes `.md`. A path that is already a note, file, image, or folder, or that sits under a file, is refused and nothing changes. The note stays open with its body and unsynced edits. After a move to another folder, the file list opens the destination folder with the note selected, and the folder search is cleared. A note that exists on GitHub is staged as a pending deletion of the old path plus an added note at the new path until the next sync; a note that was never synced just changes path. Moving a note back to its original path before syncing cancels the move. Moving a note to another folder rewrites the note's own relative links and image references so they keep pointing at the same files; images are not moved. Links from other notes to the moved note are not updated.
7. Paste a PNG, JPEG, GIF, or WebP image (up to 5 MB) in **Write** or **Source**. GitNote saves it as `images/Pasted image YYYYMMDDHHmmss.png` in the note's folder and inserts a relative reference such as `![](images/Pasted%20image%2020231119174824.png)`. Clipboard content that also carries plain text, such as cells copied from a spreadsheet, pastes as text. Pasting works offline, and **Changes** lists the image as an added file.
8. **Sync changes** creates one GitHub commit with all changed, deleted, and moved notes and pasted images, the commit message, and author details you supply. The author name and email are remembered in this browser. Sync itself does not pull: if the branch on GitHub has moved since your copy was downloaded or last updated, sync is refused with "The remote branch has changed." and nothing is overwritten. Choose **Update from GitHub**, in the **Sync changes** dialog or next to that error (also in the page banner after a failed auto sync), to bring your copy to GitHub's newest commit on the branch while keeping your local edits. It works without a token for public repositories and needs no local changes. Each note is compared three ways: its last synced version, your version and GitHub's. A note changed on only one side takes that side's version automatically. A note changed on both sides, or edited on one side and deleted on the other, or a pasted image whose path GitHub now uses, is listed with GitHub's version and yours side by side; choose **Keep my version** or **Use GitHub's version** for each, then **Apply update**. **Cancel** or closing the dialog leaves your copy exactly as it was, and so does a failed request. Kept local changes stay under **Changes**, and **Commit and sync** then commits them on top of GitHub's newest commit. The **Sync changes** button opens the dialog even when there is nothing to commit or the browser is offline; **Commit and sync** stays disabled until a sync is possible. Offline, the dialog explains that your changes stay saved on this device and can be synced when the connection returns.
9. Turn on **Auto sync** in the **Sync changes** dialog to commit and push on a timer. It is off by default. Choose every minute, every 5 minutes (the default), or every 10 minutes; the first run comes one full interval after you turn it on or open the page. The setting applies to every repository and is saved in this browser. Auto sync runs only while GitNote is open in this tab and the tab holds the writer lock. Each run syncs the open repository exactly as **Commit and sync** would, with the message "Update notes" and the saved author. A run is skipped silently when nothing is pending, the browser is offline, the repository has no token, the saved author name is blank or the email is invalid, another operation is running, a dialog is open, or local edits are not yet saved. It never blocks the editor: edits, pastes, deletions, and restores made while it runs are kept and stay pending. A failure, such as a changed remote branch, is shown once; auto sync then waits until the local copy, the open repository, its token, or the auto sync setting changes before trying again. While it runs, **Commit and sync** and **Remove local copy** are disabled.
10. Open a PDF that is already in the repository: PDFs appear in the file list after the notes in their folder, with their size, and folder search matches their file names. Choosing one shows every page in a read-only viewer that fits the page to the pane width. The PDF is fetched from GitHub each time it opens, using the copy's saved token for private repositories, so it needs a connection, and it is never stored on this device or listed under **Changes**. PDFs over 25 MB and files that do not start with a PDF signature are refused with a message in the viewer.
11. Download an individual Markdown file or export all local note paths, bodies, and folders as JSON. Removing a local copy requires confirmation and never deletes the GitHub repository.

Each local copy has at most one token. Use **Repository settings** (the gear in the header) to set, replace, or clear it, even offline. Without a token, sync is blocked. A rejected token fails the operation with the token you entered. There is no account connection or repository discovery on web.

The token is saved in this browser's local storage until you clear it or remove the local copy, so it survives reloads. Anything that can run script on the GitNote origin, and anyone with access to this browser profile, can read a saved token. Use a fine-grained token limited to that one repository. Clearing a token in GitNote does not revoke it on GitHub; revoke it in GitHub's token settings. If the browser blocks local storage, the token works until the page closes or reloads and GitNote says it could not be saved. Downloaded private notes remain locally until the copy or site data is removed.

## GitHub token permissions

When creating a [fine-grained personal access token](https://github.com/settings/personal-access-tokens/new):

1. Under **Repository access**, choose **Only select repositories** and select the one repository the token is for.
2. Under **Permissions → Repositories**, click **Add permissions**, search for **Contents**, and add it. Set its access to **Read and write** to download and sync notes.
3. Leave **Metadata** at **Read-only**. GitHub includes this permission automatically.
4. No **Account** permissions are needed.
5. Click **Generate token** and paste it into the repository token field in **Add repository** or **Repository settings**. Each local copy uses its own token.

If you only want to download and read repositories, **Contents: Read-only** is sufficient. Sync requires **Read and write**.

## Browser-specific behavior

- Each copy is a snapshot of the default branch, stored with original note bodies and the base commit/tree in IndexedDB. It is **not** a filesystem Git clone and has no local commit history or Apple Files/Obsidian integration.
- Once the production app has loaded and its service worker is ready, it can reopen and edit downloaded notes offline. Network access is required to download or sync. The offline copy of the app follows the latest release loaded online; a new release replaces it only once all of its files are stored, so if that refresh fails the previous copy keeps working offline.
- Browser site data can be cleared or evicted. Use exports and GitHub sync for durable backups. Storage failures are reported; do not close the tab before downloading affected edits.
- One tab per origin may edit at a time using the Web Locks API. A second tab asks you to close the first and reload. Browsers without Web Locks should be used with one GitNote tab.
- Merely opening a note does not rewrite its Markdown. Rich editing can normalize whitespace and Markdown syntax. Front matter (a block with opening and closing delimiters; a note that merely starts with a horizontal rule stays in **Write**), HTML, tables, reference definitions, task lists, and image forms that could change on a round trip (titles, reference-style or linked images, escaped alt text, non-ASCII paths) open in source mode to avoid a lossy rich-text conversion. These constructs remain editable as text. An `http` or `https` angle-bracket autolink such as `<https://example.com>` is not treated as HTML: it opens in **Write** and keeps its form when the note is edited there. Autolinks with other schemes, email addresses, or URL characters that could change on a round trip (`_`, `&`, `~`, `*`, backslash, backtick, brackets) still open in source mode.
- Simple images such as `![alt](images/photo.png)` open in **Write** and keep their reference text unchanged. They render when the image was pasted on this device or is a PNG, JPEG, GIF, or WebP file of up to 5 MB in the repository. A repository image referenced by a relative path is fetched once from GitHub when a note that shows it opens, using the copy's saved token for private repositories, and is then stored in IndexedDB, so it renders offline and after reloads. It is not a change: **Changes** does not list it and sync never uploads it. If it cannot be fetched, the placeholder stays and GitNote tries again the next time the note opens. Missing files, absolute URLs, and paths outside the repository show a placeholder with the alt text or path and are never fetched. An Obsidian-style width suffix such as `![|800](images/photo.png)` or `![Diagram|300](images/photo.png)` displays the image that many pixels wide, capped to the editor width with its aspect ratio kept; the Markdown is not changed.
- The JSON export and single-note Markdown download do not include images.
- PDFs cannot be viewed offline. The viewer has no text selection or search, links inside a PDF are not clickable, forms and scripts inside it do nothing, and password-protected PDFs are not shown. PDFs cannot be added, moved, renamed or deleted, and pages render without CJK font data or WebAssembly image decoders, so some files may display imperfectly.
- All non-Markdown files remain in the remote base tree. Hidden paths, symlinks, and submodules are not presented as editable notes. Empty folders remain local until they contain a committed note.
- Sync checks the branch head and updates it without force. A changed remote branch or rejected update leaves local edits intact. Use **Update from GitHub** to bring the copy to the newest commit on its branch, choose a version for each conflicting note, then sync again. The update applies everything or nothing; if a kept local note or image would collide with a file or folder GitHub added, it is refused and names the path to move or delete first. Merging inside a note, branch switching, following a changed default branch, and selective staging are not supported. Repository images stored on this device are fetched again the next time their note opens if GitHub changed them.
- If a network response is lost after GitHub accepts a commit, check GitHub before retrying. The app may still show local changes; it will refuse to overwrite the now-advanced remote branch.
- Empty GitHub repositories must first be initialized with a commit. Truncated Git trees, more than 1,000 Markdown files, or more than 20 MB of Markdown are rejected rather than partially downloaded. GitHub API rate limits apply; adding a repository token is useful for repositories with many notes, because anonymous downloads have a lower limit.

## Validation

```sh
npm test
npm run format:check
npm run build
npx playwright install chromium
npm run test:e2e
```

Unit tests cover path validation, collisions, dirty state, IndexedDB persistence, saved repository tokens, UTF-8 downloads, commit construction, image type detection, naming, path resolution and width parsing, which repository images may be fetched, storing them as synced, fetching blobs by SHA, image blob uploads, note deletion and restore, deleting empty folders, deletion commits, moving notes and their commits, rewriting a moved note's relative links and image references, rejected writes, the changed-branch error, fetching an update from the stored branch by repository ID with the download's limits, every case of the three-way update comparison and its conflict choices, folders and cached images after an update, refusing colliding paths, and never mutating the input copy, the saved auto sync setting and its fallbacks, merging an auto sync result with edits made while it ran, folder search matching and previews over note names and note text, and which tree entries are listed as PDFs, the 25 MB PDF limit and the `%PDF-` signature check. Playwright tests use a mocked GitHub API and a real production build to cover rich/source editing, pasting and rendering images, loading repository images once and keeping them offline, keeping the placeholder when one cannot load, persistence, folders, folder search over note names and unsynced note text, saved repository tokens, sync, mobile navigation, removal, note deletion and restore, deleting empty folders, renaming and moving notes and keeping a moved note's links and images working, offline reloads, rejected syncs, recovering with **Update from GitHub** (keeping my version and syncing on the new head, using GitHub's version, applying a non-conflicting change, cancelling, already up to date, a failed request, the button offline and without a token, and the page banner after a refused auto sync), auto sync (off by default, interval changes, skip conditions, edits during a sync, a failure shown once, and the setting after a reload), storage failures, protection against competing tabs, and PDFs (listing and searching them, rendering every page under the production CSP, returning to a note, no change or stored bytes after viewing, the 25 MB limit without a request, non-PDF content, a failed request, offline, phone layout, and links and scripts inside a PDF staying inert). They never write to a real repository.

## Code layout

- `src/App.tsx`: repository UI and local state coordination.
- `src/tokens.ts`: saved repository tokens in browser local storage.
- `src/autoSync.ts`: the saved auto sync on/off setting and interval in browser local storage.
- `src/NoteEditor.tsx`: Tiptap rich Markdown editor, source editing, and file downloads.
- `src/model.ts`: platform-specific models, path validation, change detection, pending note deletions, note moves, checking and removing empty folders, merging a sync result into a copy edited while it ran, and planning and applying Update from GitHub (conflicts and whole-note choices).
- `src/links.ts`: relative note link resolution, link dialog destinations, and rewriting a moved note's links.
- `src/images.ts`: pasted image type checks, naming, storage in the workspace, which repository images may be fetched and storing them as synced, relative path resolution, and Obsidian-style width suffixes.
- `src/pdf.ts`: which tree entries are listed as PDFs, the 25 MB limit, the `%PDF-` signature check, and the file-list size line.
- `src/PdfViewer.tsx`: read-only PDF viewer that fetches by blob SHA, keeps the bytes in memory and draws each page on a canvas with a lazily loaded pdf.js.
- `src/storage.ts`: transactional IndexedDB persistence.
- `src/github.ts`: GitHub REST download, fetching a newer branch head for Update from GitHub through the same tree and blob reader, and optimistic commit/update adapter.
- `vite.config.ts`: React build and offline application shell.

The editor uses [Tiptap’s Markdown API](https://tiptap.dev/docs/editor/markdown/getting-started/basic-usage). Sync uses GitHub’s [Git tree API](https://docs.github.com/en/rest/git/trees) and [reference API](https://docs.github.com/en/rest/git/refs). Dependencies are pinned by `package-lock.json`; use `npm ci` for reproducible installs.
