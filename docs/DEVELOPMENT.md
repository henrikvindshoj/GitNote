# git-note development guide

git-note is a local-first client for Markdown repositories hosted on GitHub. The native iPhone and iPad MVP is an app that can discover multiple GitHub repositories, create real local Git working copies, browse and edit Markdown, show working-tree changes, and expose its Documents directory through the Files app.

## Repository layout

```text
apps/
  ios/                 Native SwiftUI MVP
  android/             Native Kotlin / Jetpack Compose MVP
  web/                 React / TypeScript browser client
services/
  api/                 Optional future backend services
packages/
  contracts/           Platform-neutral API contracts
docs/                  Product and architecture documentation
```

The platform folders are intentionally independent. UI and local Git behavior stay native, while shared network contracts live under `packages/` so Android, Web, and backend implementations can evolve alongside iOS without coupling their build systems.

## Run the iOS MVP

Requirements: Xcode 26 or newer and iOS 17 or newer.

1. Open `apps/ios/git-note.xcodeproj`.
2. Select the `git-note` scheme and an iPhone or iPad simulator.
3. Build and run.
4. Create a fine-grained token as described in the [authentication guide](GITHUB_OAUTH.md).
5. Open Account and choose **Connect selected repositories**. The optional OAuth route is for public repositories and requires a configured client ID.
6. Add a public or private repository directly as `owner/repository`, or browse repositories available to your account.

OAuth tokens are stored in Keychain. The MVP never writes a token into a clone URL or Git configuration.

## Run the web app

Requirements: Node.js 22.12+ and npm.

```sh
cd apps/web
npm ci
npm run dev
```

Use `npm test` for unit tests and `npm run build` for type checking and the production build. Run `npx playwright install chromium` followed by `npm run test:e2e` for browser tests. The web CI workflow runs these checks independently of iOS.

The web client uses React, Tiptap, IndexedDB, and the GitHub REST API. Its production build caches the application shell for offline reopening. It needs no backend or OAuth client ID; private repositories and sync use one optional token per repository, saved in the browser's local storage. See the [web README](../apps/web/README.md) for authentication, deployment, supported workflows, and browser limits.

## Run the Android MVP

Requirements: Android Studio 2026.1 or newer, Android SDK 37, and Android 8.0/API 26 or newer.

1. Open `apps/android` in Android Studio.
2. Select the `app` run configuration and a Pixel emulator or Android device.
3. Build and run.
4. Add a public repository directly, or connect GitHub using device login or a selected-repository fine-grained token.

Command-line checks are available from `apps/android`:

```sh
./gradlew test assembleDebug
./gradlew connectedDebugAndroidTest
```

Android uses Compose, JGit, app-private storage, Android Keystore, and a rich editor that imports and exports Markdown. The connected-device suite validates startup, Keystore storage, a real public clone, fetch, note creation, and dirty detection. See the [Android guide](../apps/android/README.md) for the external-editor boundary.

## Current iOS MVP boundary

Implemented:

- Multiple local working copies.
- Selected-repository personal tokens, optional public-repository OAuth device login, account validation, and repository discovery.
- Authenticated `libgit2` clones for public and authorized private HTTPS repositories.
- Markdown file creation and Word-like editing with hidden syntax, a persistent formatting toolbox, and secondary raw-source inspection.
- Git working-tree status.
- Dirty working-copy badges and sync that fetches first, fast-forwards clean copies, and commits/pushes compatible local changes. Clean downloads need no commit message or author details.
- Files app visibility via document sharing.
- Offline access to cloned notes.

Not yet implemented:

- Automatic merging/rebasing, branch management, and merge conflict resolution. Diverged history and dirty copies behind GitHub are preserved and require reconciliation in another Git client.
- Guaranteed direct vault adoption by Obsidian on every Apple platform.
- Backend runtime code.

See the [MVP acceptance criteria](MVP.md) and the [longer-term project plan](../PLAN.md).

## Security note

iOS recommends fine-grained tokens limited to selected repositories. Optional OAuth requests `public_repo`; previous broad grants must be revoked in GitHub settings. Credentials use unlocked-device-only Keychain storage, an exact GitHub repository destination check, normal certificate validation, and no authenticated redirects. Symlink components are rejected during file access. Notes are limited to 2 MB; clones are limited to 100 MB transferred and checked out, 20,000 objects, 10,000 files, and 20 MB per checked-out file. Images are bounded before thumbnail decoding. Clone cancellation and the 120-second deadline are checked at libgit2 progress boundaries.

Android applies the same exact-remote and safe-path boundaries. OAuth and personal tokens are encrypted with an AES-GCM key held in Android Keystore; repository data stays in app-private storage and authenticated redirects are disabled.

CI runs signed iOS simulator XCTest, Android unit/build checks, browser tests, and npm advisory checks. The security assessment and remediation status are in [the security report](security/ASSESSMENT-2026-09-06.md).

The web app uses one optional fine-grained token per repository with Contents access, saved in browser local storage where script on the git-note origin or anyone with access to the browser profile can read it. Downloaded notes, including private notes, stay in IndexedDB after the token is cleared. Pasted images are accepted only as PNG, JPEG, GIF, or WebP, identified by their file signature rather than the clipboard type or name, and are limited to 5 MB. Only relative paths inside the repository resolve to stored images, which render through `blob:` URLs. A repository image is fetched only when its path is a regular file in the stored tree, by that file's blob SHA through the repository-ID-bound API, and is checked by the same signature and 5 MB rules before it is stored; other image references are never fetched, and the content security policy is unchanged. Update from GitHub fetches the stored branch through the same repository-ID-bound API with the same limits and filters as the first download, and it never forces the branch. Relative note links resolve through the same path checks as images, against the note's folder, and open only a note in the working copy; anything else shows a not-found message. Clicks on relative and `/`-rooted links in the editor never navigate the browser, and the link dialog accepts only `https`, `http` and `mailto` addresses or relative paths to `.md` and `.markdown` notes inside the repository; a pasted percent-encoded path is kept as entered only when its decoded form passes the same path checks. See [web authentication](GITHUB_OAUTH.md#web-authentication).
