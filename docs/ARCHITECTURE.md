# Architecture

## Monorepo boundaries

git-note uses a product monorepo rather than a shared-runtime monolith. Each client owns its UI, local persistence, and Git integration:

- `apps/ios`: SwiftUI, Keychain, Files integration, and libgit2.
- `apps/android`: Kotlin/Compose client, JGit adapter, Android Keystore, and app-private working copies.
- `apps/web`: React/TypeScript, Tiptap, IndexedDB, and a GitHub REST adapter. Browser copies are note snapshots, not local Git working trees.
- `services/api`: optional future webhooks, notification relay, or account services. Token-authenticated requests, optional public-repository OAuth device flow, and repository contents travel directly between the client and GitHub.
- `packages/contracts`: OpenAPI and other platform-neutral schemas. Generated clients may be produced within each platform folder.

## iOS layers

```text
SwiftUI features
       |
    AppModel
   /    |     \
GitHub Git   Workspace files
 API  engine   + metadata
       |
 SwiftGitX / libgit2
```

- `Domain` contains serializable repository, workspace, Markdown-file, and change models.
- `Infrastructure` owns GitHub HTTP, Keychain, filesystem traversal, workspace persistence, and the Git adapter.
- `Application/AppModel` is the main-actor state coordinator consumed by SwiftUI.
- `Features` contains screens and reusable views.

The app stores workspace metadata as JSON in Application Support and real clones under `Documents/Repositories`. `UIFileSharingEnabled` and `LSSupportsOpeningDocumentsInPlace` make the Documents container visible through Files. Repository contents are canonical; the metadata store never duplicates note bodies.

## iOS sync

Sync explicitly fetches GitHub branch heads into remote-tracking references using the same repository-bound credentials, certificate checks, disabled redirects, and transfer limits as clone. It compares the current branch with its downloaded counterpart. Equal heads produce no network write; a clean branch behind GitHub is fast-forwarded after checkout-size validation. Local-only commits or compatible file edits are uploaded without forcing the remote branch.

Fast-forward checkout locks HEAD and the local branch, rechecks local status, and uses safe checkout with ignored-file overwrite protection. Dirty copies behind GitHub and diverged histories stop with an explanation; no merge, reset-to-remote, or automatic stash occurs. The sync result distinguishes downloaded changes, uploaded commits, and an already-current copy. The Changes tab reports file differences, so it can be empty even when the branch contains unpublished commits.

## Android layers

```text
Compose repository/account UI + rich Markdown editor
                         |
                    AppViewModel
                 /       |        \
          GitHub HTTP   JGit   workspace metadata
                                  + private files
```

The Android client keeps each repository as a real Git working copy in app-private storage. JGit handles clone, fetch, status, commit, and push. Credentials are encrypted with an AES-GCM key held by Android Keystore and are passed to JGit only in memory. GitHub device login uses the public native-app client ID without a client secret; a fine-grained selected-repository token remains available for narrower or private access.

Android sync mirrors the optimistic iOS policy: fetch first, fast-forward only a clean copy, commit and push compatible local edits, and refuse dirty-behind or diverged histories. Dirty state also includes unpublished local commits so a failed push cannot appear synchronized.

Android's Storage Access Framework exposes document URIs, while JGit needs a filesystem-backed working tree. The MVP therefore exports ZIP copies through the system picker and does not claim live Obsidian access to its private clone. A future document provider or coordinated external-workspace mode is required for safe shared editing.

## Web layers

```text
React repository UI + Tiptap editor
                     |
                App coordinator
                 /          \
           IndexedDB       GitHub REST
       notes + baselines   trees / commits / refs
```

The web client downloads visible Markdown blobs from the default branch and stores exact note bodies, original bodies, directory metadata, and the base tree/commit in IndexedDB. Downloads are committed locally only when complete. A serial write queue persists edits; storage failures remain visible and trigger a leave-page warning. Web Locks prevent simultaneous writers in multiple tabs where supported. Pasted images are stored in IndexedDB inside the same workspace record as the notes and count as pending changes until synced. Images already in the repository are fetched on demand, by the blob SHA from the stored tree, when a note that references them opens in Write. After the same signature and 5 MB checks they are stored in the same workspace record as synced images, so they are reused offline and never count as changes. Deleting a note that exists on GitHub stores a pending deletion with its original body in the same workspace record; it counts as a pending change and can be restored until synced. A note that was never synced is simply removed. An unsynced edit to a synced note can be discarded from Changes, which sets the stored note body back to its stored original body. Moving a synced note stores a pending deletion of the old path plus a note at the new path, so sync commits both in the same tree; moving a never-synced note only changes its path. When its folder changes, the moved note's relative links and image references are rewritten so they keep pointing at the same files.

PDFs (`.pdf`, any case) in the stored tree that are visible regular files are listed next to notes and fetched on demand, by blob SHA, only when opened. Nothing is fetched for a PDF whose stored tree size is over 25 MB or while the browser is offline, and downloaded bytes that do not begin with `%PDF-` are refused. PDF bytes are kept in memory only, for as long as the viewer shows them: never in IndexedDB, local storage, the workspace record or the service-worker cache, and viewing one creates no pending change. They render with a bundled pdf.js, loaded on first use through a dynamic import, whose worker is a same-origin `.js` asset. Pages are drawn on canvas only, with no annotation, form or text layer, no scripting, no eval and no WebAssembly, so the unchanged Content-Security-Policy applies and links, forms and JavaScript inside a PDF stay inert.

Dirty state compares each note against its original body. Sync uploads each pending image as a base64 blob, creates a tree over the remote base tree with the changed notes, image blobs, and a `sha: null` entry for each pending deletion, preserving all other files, then creates one commit and updates the branch with `force: false`. The adapter rejects a changed remote head before creating a commit; GitHub rejects any subsequent non-fast-forward race. Local baselines advance only after the update succeeds.

Sync never pulls. When the branch has moved, the adapter's typed changed-branch error leads to **Update from GitHub**, which brings the snapshot to the new head. It verifies the repository by ID, reads the stored branch's ref through the repository-ID-bound API and stops there when the head is unchanged. Otherwise it reads the new commit and tree through the same reader as the first download, with the same truncation refusal, Markdown filter, 1,000-note and 20 MB limits and strict UTF-8 decoding. Each Markdown path is then compared three ways by content (original body, local body, GitHub's body), never by stored entry SHAs, which can be stale after a sync. One-sided changes apply automatically; a note changed on both sides, an edit against a deletion, or a pending image at a path GitHub now uses becomes a conflict that the user resolves with one whole version per note. The result is all-or-nothing: nothing is applied until every conflict has a choice, a kept local file that collides with a file or folder GitHub added refuses the whole update, and the new head, tree, notes and pending changes are saved in one IndexedDB transaction. Cached repository images are kept only if their blob is unchanged. There is no merging inside a note.

Tiptap handles common rich Markdown, including simple inline images that render from stored bytes through `blob:` URLs. A placeholder for a repository image is swapped for the image in place once its bytes are stored, without changing the document or its undo history; source mode handles unsupported structures without rendering arbitrary HTML. Opening a note does not serialize it. The production service worker precaches application assets only; API traffic, including PDF downloads, is never put into the service-worker cache. Its offline copy follows the latest release loaded online: each release is stored in its own cache and replaces the previous copy only once complete, so a failed refresh leaves the previous copy usable. Individual notes can be downloaded as Markdown, and all local notes can be exported as JSON.

## Dependency decision

The MVP pins SwiftGitX 0.4.x, which wraps libgit2 and supports Apple platforms through Swift Package Manager. Its adapter is isolated in `GitEngine.swift`. This deliberately limits replacement cost if git-note later adopts direct swift-libgit2 bindings for authenticated credential callbacks, more precise pull behavior, or Git LFS.

## Security boundaries

- iOS GitHub OAuth tokens live only in Keychain. Android credentials are encrypted under Android Keystore. Web repository tokens (one optional fine-grained token per local copy) are saved in browser local storage, separate from notes in IndexedDB, until the token is cleared or the copy is removed. A saved token is readable by script running on the git-note origin and by anyone with access to the browser profile. Clearing a token or removing a copy does not revoke the token on GitHub.
- Push tokens are passed to libgit2 through an in-memory credential callback and are never persisted in Git configuration.
- HTTP uses GitHub's HTTPS API and standard URLSession trust handling.
- Git URLs and resolved origin/push URLs must match the expected HTTPS GitHub repository, with no credentials, query, or fragment. Authenticated redirects are disabled.
- File enumeration skips hidden files and never presents `.git` internals for editing.
- Note reads and writes walk directories using no-follow file descriptors. Hidden paths, symlinks, and non-regular or hard-linked files are rejected; writes publish atomically within the opened directory. Notes have a 2 MB limit.

Web HTTP goes directly to `https://api.github.com`; credentials are attached only in an Authorization header. Private browser copies remain in IndexedDB after their token is cleared. Browser storage is subject to eviction and is not a filesystem vault. See the [web guide](../apps/web/README.md) for limits and export behavior.

Production web builds generate a `_headers` file from `apps/web/security-headers.ts`; Vite preview uses the same security policy without HSTS. A deployment must use a host that honors this file or configure equivalent response headers. Private local copies and saved repository tokens still require device/browser access controls; clearing a token is not local-data deletion or remote token revocation.
