# GitHub authentication setup

## Recommended: selected-repository tokens on iOS and Android

In Account, create a fine-grained personal access token, select only the required repositories, grant Contents read/write (or read-only for downloads), and set an expiration date. Paste it into the secure field and choose **Connect selected repositories**. No OAuth client ID is needed for this option. git-note validates the token with GitHub. iOS stores it using `WhenUnlockedThisDeviceOnly` Keychain accessibility; Android encrypts it with an AES-GCM key held by Android Keystore. This is the recommended path for public and private notebooks.

Disconnect removes the local credential; it does not revoke it on GitHub or delete downloaded notes. Account contains links to token and OAuth settings for revocation. Existing broad OAuth grants must be revoked there before reauthorizing if you want to remove their old permissions.

## Optional: OAuth for public repositories

The iOS and Android apps use GitHub's OAuth device flow. The app opens GitHub in the browser, displays a one-time code, polls at GitHub's required interval, validates the resulting user, and stores the access token in platform-protected credential storage. No client secret is embedded in either app.

## Register git-note

1. Sign in to GitHub as the account that should own the OAuth App.
2. Open [GitHub → Settings → Developer settings → OAuth Apps](https://github.com/settings/developers) and choose **New OAuth App**.
3. Use `git-note` as the application name.
4. Use `https://github.com/henrikvindshoj/git-note` for both the homepage and authorization callback URL. Device flow does not use the callback URL, but GitHub requires one when registering the app.
5. Register the app, then enable **Device Flow** in its settings. Leave expiring user tokens disabled for this MVP; refresh-token rotation is not implemented yet.
6. Copy the OAuth App's client ID. The client ID is public; do not create or embed a client secret for this flow.

## Configure Xcode

1. Open `apps/ios/git-note.xcodeproj`.
2. Select the git-note project, then the git-note target.
3. Open **Build Settings** and search for `GITHUB_OAUTH_CLIENT_ID`.
4. Set it to the copied client ID for both Debug and Release.
5. Build and run, open **Account**, and choose **Sign in with GitHub**.

The optional OAuth flow requests `public_repo`, allowing public-repository access only for a new grant. It is broader than selected-repository tokens and is not recommended when narrower access is sufficient. Access tokens are stored in Keychain and passed to libgit2 through in-memory credential callbacks; they are never written into clone URLs or Git configuration. Users with an older `repo` grant must revoke it in GitHub’s Authorized OAuth Apps settings; requesting a smaller scope does not revoke previously granted access. Use a fine-grained token for private notebooks.

## Configure Android

The Android client ID is a public `BuildConfig` value in `apps/android/app/build.gradle.kts`. Replace `GITHUB_OAUTH_CLIENT_ID` there if the project moves to another OAuth App. Do not add a client secret. Build the app, open **GitHub account**, and choose **Connect public repositories with GitHub**.

Android requests the same `public_repo` scope, stores the resulting token using Android Keystore, and supplies it to JGit only through an in-memory credentials provider.

## Simulator signing

Run git-note from Xcode with normal code signing enabled. A simulator build created with
`CODE_SIGNING_ALLOWED=NO` can launch, but iOS will reject Keychain access with status
`-34018`. The git-note test suite includes a signed Keychain round-trip test to catch this.

## Web authentication

The React client connects directly to GitHub’s REST API. Each local copy has at most one optional personal access token, used for that copy’s download and sync, and to load images from the repository that its notes show. There is no account connection or repository discovery on web.

1. Create a [fine-grained personal access token](https://github.com/settings/personal-access-tokens/new).
2. Select only the one repository the token is for.
3. Grant **Contents: Read and write** for sync, or read-only access for downloading notes and loading their images. Required metadata access is included by GitHub.
4. Paste the token in **Add repository**, or later in **Repository settings** using the gear in the header.

Public repositories download anonymously. Sync needs the repository’s token. Branch protection and organization policies still apply to sync.

Repository tokens are saved in this browser’s local storage until you clear the token in **Repository settings** or remove the local copy, so they survive reloads. A saved token is readable by any script that runs on the git-note origin and by anyone with access to the browser profile. Use a fine-grained token limited to that one repository. Clearing a token in git-note does not revoke it on GitHub; revoke it in GitHub’s token settings. If the browser blocks local storage, the token works until the page closes or reloads and git-note reports that it could not be saved. Tokens are never stored with notes in IndexedDB or included in exports.
